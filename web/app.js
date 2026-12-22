// Captures the microphone via an AudioWorklet, streams it to the server over
// Captures the microphone via an AudioWorklet, streams it to the server over
// a WebSocket, and renders the voice orb visualizer and fact-check results as
// they come back.

const CHUNK_MS = 200; // how much audio we buffer client-side before sending

const startButton = document.getElementById("start-button");
const startButtonLabel = startButton.querySelector(".btn-label");
const voiceToggle = document.getElementById("voice-toggle");
const voiceStatusEl = document.getElementById("voice-status");
const transcriptEmptyEl = document.getElementById("transcript-empty");
const voiceOrbContainer = document.getElementById("voice-orb-container");
const voiceOrb = document.getElementById("voice-orb");
const voiceOrbCore = voiceOrb.querySelector(".voice-orb-core");
const voiceOrbSpeaker = document.getElementById("voice-orb-speaker");
const underwaterContainer = document.getElementById("underwater-text-container");
const resultsEl = document.getElementById("results");
const resultsEmptyEl = document.getElementById("results-empty");
const liveDot = document.getElementById("live-dot");
const recordingBadge = document.getElementById("recording-badge");
const counterBadge = document.getElementById("counter-badge");
const mobileCounter = document.getElementById("mobile-counter");
const statusIndicator = document.getElementById("status-indicator");
const statusText = document.getElementById("status-text");
const statusTime = document.getElementById("status-time");
const statusClaims = document.getElementById("status-claims");
const audioBars = document.getElementById("audio-bars");
const mobileTabs = document.querySelectorAll(".mobile-tab");
const settingsButton = document.getElementById("settings-button");
const settingsModal = document.getElementById("settings-modal");
const settingsCloseButton = document.getElementById("settings-close");
const settingsCancelButton = document.getElementById("settings-cancel");
const factsForm = document.getElementById("facts-form");
const factsEditor = document.getElementById("facts-editor");
const factsCount = document.getElementById("facts-count");
const addFactButton = document.getElementById("add-fact");
const saveFactsButton = document.getElementById("save-facts");
const settingsStatus = document.getElementById("settings-status");

let audioContext = null;
let analyser = null;
let ws = null; // the current session, or null when stopped
let voiceQueue = [];
let currentVoice = null;
let voiceGeneration = 0;
let claimCount = 0;
let recordingStartTime = null;
let timerInterval = null;
let visualizerFrame = null;
let factsLoaded = false;
let factsSaving = false;
let settingsGeneration = 0;
let settingsReturnFocus = null;
let currentSpeaker = null; // "user" | "agent" | null
let underwaterTimeouts = new Map(); // element -> timeout id for exit animation

const VERDICT_ICONS = {
  true: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 6l3 3 5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  likely_true: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 6l3 3 5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  false: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 2l8 8M10 2l-8 8" stroke-linecap="round"/></svg>',
  likely_false: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 2l8 8M10 2l-8 8" stroke-linecap="round"/></svg>',
  unknown: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="5"/><path d="M6 3v3l2 2" stroke-linecap="round"/></svg>',
  "no-data": '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01" stroke-linecap="round"/></svg>',
};

const VERDICT_LABELS = {
  true: "True",
  likely_true: "Likely True",
  false: "False",
  likely_false: "Likely False",
  unknown: "Unknown",
  "no-data": "No Data",
};

const SOURCE_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 016.5 17H20M4 19.5A2.5 2.5 0 006.5 22H20V2H6.5A2.5 2.5 0 004 4.5v15z" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NO_MATCH_ICON = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01" stroke-linecap="round"/></svg>';

startButton.addEventListener("click", toggleRecording);
settingsButton.addEventListener("click", openSettings);
settingsCloseButton.addEventListener("click", closeSettings);
settingsCancelButton.addEventListener("click", closeSettings);
addFactButton.addEventListener("click", () => {
  const textarea = addFactRow();
  textarea.focus();
});
factsForm.addEventListener("submit", saveFacts);
settingsModal.addEventListener("click", (event) => {
  if (event.target === settingsModal) closeSettings();
});
document.addEventListener("keydown", handleSettingsKeydown);

// Mobile tab switching
mobileTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    mobileTabs.forEach((t) => t.classList.remove("mobile-tab-active"));
    tab.classList.add("mobile-tab-active");
    const target = tab.dataset.panel;
    document.querySelectorAll(".panel").forEach((panel) => {
      if (panel.dataset.panel === target) {
        panel.classList.add("panel-visible");
        panel.classList.remove("panel-hidden");
      } else {
        panel.classList.add("panel-hidden");
        panel.classList.remove("panel-visible");
      }
    });
  });
});

async function toggleRecording() {
  if (ws) {
    stopRecording();
  } else {
    await startRecording();
  }
}

async function startRecording() {
  startButton.disabled = true;
  clearVoicePlayback();
  resetSession();

  if (!audioContext) {
    audioContext = new AudioContext();
    await audioContext.audioWorklet.addModule("audio-processor.js");
  }
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const source = audioContext.createMediaStreamSource(stream);
  const captureNode = new AudioWorkletNode(audioContext, "pcm-capture-processor");
  source.connect(captureNode);

  // Set up an analyser for the audio level visualizer.
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
  startVisualizer();

  const samplesPerChunk = Math.floor((audioContext.sampleRate * CHUNK_MS) / 1000);
  let buffered = [];
  let bufferedLength = 0;

  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.binaryType = "arraybuffer";
  ws = socket;

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ sample_rate: audioContext.sampleRate, voice_enabled: voiceToggle.checked }));
    voiceToggle.disabled = true;
    startButton.classList.add("btn-record-recording");
    startButtonLabel.textContent = "Stop";
    startButton.disabled = false;
    setRecordingUI(true);
    startTimer();
  });

  socket.addEventListener("message", (event) => {
    if (ws === socket) renderMessage(JSON.parse(event.data));
  });

  socket.addEventListener("close", () => {
    stream.getTracks().forEach((t) => t.stop());
    captureNode.disconnect();
    source.disconnect();
    stopVisualizer();
    if (ws === socket) {
      ws = null;
      clearVoicePlayback();
      voiceToggle.disabled = false;
    }
    startButton.classList.remove("btn-record-recording");
    startButtonLabel.textContent = "Start Recording";
    startButton.disabled = false;
    setRecordingUI(false);
    stopTimer();
    setOrbSpeaker(null);
    voiceOrbContainer.hidden = true;
    transcriptEmptyEl.hidden = false;
    clearUnderwaterText();
    lastTranscriptText = "";
    transcriptInterimEl = null;
  });

  captureNode.port.onmessage = (event) => {
    if (currentVoice) {
      buffered = [];
      bufferedLength = 0;
      return;
    }
    buffered.push(event.data);
    bufferedLength += event.data.length;
    if (bufferedLength >= samplesPerChunk) {
      const chunk = mergeFloat32(buffered, bufferedLength);
      buffered = [];
      bufferedLength = 0;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(floatTo16BitPCM(chunk).buffer);
      }
    }
  };
}

function stopRecording() {
  if (!ws) return;
  ws.close();
}

function resetSession() {
  claimCount = 0;
  updateClaimCount();
  transcriptEmptyEl.hidden = false;
  voiceOrbContainer.hidden = true;
  underwaterContainer.replaceChildren();
  underwaterTimeouts.forEach((id) => clearTimeout(id));
  underwaterTimeouts.clear();
  setOrbSpeaker(null);
  resultsEl.innerHTML = "";
  resultsEmptyEl.hidden = false;
  voiceStatusEl.textContent = "";
}

function setRecordingUI(recording) {
  liveDot.classList.toggle("live-dot-active", recording);
  recordingBadge.hidden = !recording;
  statusIndicator.classList.toggle("status-ready", !recording);
  statusIndicator.classList.toggle("status-recording", recording);
  statusText.textContent = recording ? "Recording" : (claimCount > 0 ? "Session complete" : "Ready");
  statusTime.hidden = !recording;
  audioBars.hidden = !recording;
  if (recording) {
    transcriptEmptyEl.hidden = true;
    voiceOrbContainer.hidden = false;
    setOrbSpeaker(null);
  }
}

function startTimer() {
  recordingStartTime = Date.now();
  statusTime.hidden = false;
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - recordingStartTime) / 1000);
    statusTime.textContent = formatTime(elapsed);
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  if (recordingStartTime) {
    const elapsed = Math.floor((Date.now() - recordingStartTime) / 1000);
    statusTime.textContent = formatTime(elapsed);
    statusText.textContent = claimCount > 0
      ? `${claimCount} claim${claimCount === 1 ? "" : "s"} checked in ${formatTime(elapsed)}`
      : "Session complete";
  }
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = (seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function startVisualizer() {
  const bars = audioBars.querySelectorAll(".audio-bar");
  const dataArray = new Uint8Array(analyser.frequencyBinCount);
  const orbDataArray = new Uint8Array(analyser.frequencyBinCount);

  function update() {
    analyser.getByteFrequencyData(dataArray);
    const step = Math.floor(dataArray.length / bars.length);
    bars.forEach((bar, i) => {
      let sum = 0;
      for (let j = 0; j < step; j++) {
        sum += dataArray[i * step + j];
      }
      const avg = sum / step / 255;
      const height = Math.max(4, avg * 24);
      bar.style.height = `${height}px`;
    });

    // Drive the orb with overall audio level
    analyser.getByteFrequencyData(orbDataArray);
    let total = 0;
    for (let i = 0; i < orbDataArray.length; i++) {
      total += orbDataArray[i];
    }
    const level = total / orbDataArray.length / 255;
    const scale = 1 + level * 0.6;
    const glowIntensity = 0.3 + level * 0.7;

    if (currentSpeaker) {
      voiceOrbCore.style.transform = `scale(${scale})`;
      voiceOrbCore.style.filter = `brightness(${1 + level * 0.5})`;
    }

    visualizerFrame = requestAnimationFrame(update);
  }
  update();
}

function stopVisualizer() {
  if (visualizerFrame) {
    cancelAnimationFrame(visualizerFrame);
    visualizerFrame = null;
  }
  analyser = null;
  voiceOrbCore.style.transform = "";
  voiceOrbCore.style.filter = "";
}

function setOrbSpeaker(speaker) {
  currentSpeaker = speaker;
  voiceOrb.classList.remove("voice-orb-idle", "voice-orb-user", "voice-orb-agent");
  if (speaker === "user") {
    voiceOrb.classList.add("voice-orb-user");
    voiceOrbSpeaker.textContent = "You";
  } else if (speaker === "agent") {
    voiceOrb.classList.add("voice-orb-agent");
    voiceOrbSpeaker.textContent = "FactCheck";
  } else {
    voiceOrb.classList.add("voice-orb-idle");
    voiceOrbSpeaker.textContent = "";
  }
}

function showUnderwaterText(text, speaker, { interim = false, duration = 0 } = {}) {
  const el = document.createElement("div");
  el.className = `underwater-text underwater-text-${speaker} underwater-enter`;
  if (interim) {
    el.classList.add("underwater-interim");
  }
  el.textContent = text;
  underwaterContainer.append(el);

  // Limit to last 3 messages
  while (underwaterContainer.children.length > 3) {
    underwaterContainer.firstChild.remove();
  }

  if (duration > 0) {
    const timeoutId = setTimeout(() => {
      el.classList.remove("underwater-enter");
      el.classList.add("underwater-exit");
      el.addEventListener("animationend", () => el.remove(), { once: true });
      underwaterTimeouts.delete(el);
    }, duration);
    underwaterTimeouts.set(el, timeoutId);
  }

  // Scroll to bottom
  underwaterContainer.scrollTop = underwaterContainer.scrollHeight;
  return el;
}

function clearUnderwaterText() {
  underwaterTimeouts.forEach((id) => clearTimeout(id));
  underwaterTimeouts.clear();
  underwaterContainer.replaceChildren();
}

function updateClaimCount() {
  counterBadge.textContent = claimCount;
  counterBadge.hidden = claimCount === 0;
  mobileCounter.textContent = claimCount;
  mobileCounter.hidden = claimCount === 0;
  statusClaims.textContent = `${claimCount} claim${claimCount === 1 ? "" : "s"} checked`;
}

function renderMessage(message) {
  if (message.type === "transcript") {
    renderTranscript(message.text);
    return;
  }
  if (message.type === "voice") {
    queueVoice(message);
    return;
  }
  if (message.type === "voice_error") {
    voiceStatusEl.textContent = "Voice response unavailable; showing the text result.";
    return;
  }

  // Verdict message
  claimCount++;
  updateClaimCount();
  resultsEmptyEl.hidden = true;
  renderResultCard(message);
}

let lastTranscriptText = "";
let transcriptInterimEl = null;

function renderTranscript(text) {
  transcriptEmptyEl.hidden = true;
  voiceOrbContainer.hidden = false;

  // Only react if there's new content
  if (text === lastTranscriptText) return;

  // Determine if user is actively speaking (new interim text appearing)
  const match = text.match(/^(.*[.!?])\s*([^.!?]*)$/s);
  const interim = match ? match[2] : text;
  const hasInterim = interim.trim().length > 0;

  if (hasInterim && !currentVoice) {
    setOrbSpeaker("user");
  }

  // Remove previous interim element
  if (transcriptInterimEl) {
    transcriptInterimEl.remove();
    transcriptInterimEl = null;
  }

  // Show finalized sentences as permanent underwater text
  if (match) {
    const finalized = match[1].trim();
    const prevFinalized = lastTranscriptText.match(/^(.*[.!?])\s*([^.!?]*)$/s);
    const prevFinalizedText = prevFinalized ? prevFinalized[1].trim() : "";

    if (finalized && finalized !== prevFinalizedText) {
      // New finalized content — show the latest sentence
      const sentences = finalized.split(/(?<=[.!?])\s+/);
      const latestSentence = sentences[sentences.length - 1];
      if (latestSentence && !underwaterContainer.textContent.includes(latestSentence)) {
        showUnderwaterText(latestSentence, "user", { duration: 8000 });
      }
    }
  }

  // Show interim text as a transient element
  if (hasInterim) {
    transcriptInterimEl = showUnderwaterText(interim, "user", { interim: true });
  }

  lastTranscriptText = text;
  underwaterContainer.scrollTop = underwaterContainer.scrollHeight;
}

function renderResultCard(message) {
  const card = document.createElement("div");
  card.className = "result-card";

  const elapsed = recordingStartTime
    ? formatTime(Math.floor((Date.now() - recordingStartTime) / 1000))
    : "00:00";

  const hasData = message.database_status === "data";
  const verdict = message.matched ? message.verdict : "no-data";
  const badgeClass = message.matched ? `verdict-${message.verdict}` : "verdict-no-data";
  const badgeLabel = message.matched ? VERDICT_LABELS[message.verdict] || message.verdict : "No Data";
  const badgeIcon = VERDICT_ICONS[verdict] || "";

  const sourceHtml = hasData
    ? `<div class="result-source">${SOURCE_ICON} Matched in knowledge base</div>`
    : `<div class="result-source result-source-no-match">${NO_MATCH_ICON} No match in database</div>`;

  const reasoningHtml = message.matched && message.reasoning
    ? `<div class="result-reasoning">${escapeHtml(message.reasoning)}</div>`
    : "";

  card.innerHTML = `
    <div class="result-card-header">
      <span class="verdict-badge ${badgeClass}">${badgeIcon}${badgeLabel}</span>
      <span class="result-timestamp">${elapsed}</span>
    </div>
    <p class="result-claim">"${escapeHtml(message.text)}"</p>
    ${sourceHtml}
    ${reasoningHtml}
  `;

  resultsEl.prepend(card);
}

function queueVoice(message) {
  if (!voiceToggle.checked) return;
  voiceStatusEl.textContent = message.text;
  voiceQueue.push({
    text: message.text,
    language: message.language,
    audio: message.audio_data ? new Audio(`data:audio/mpeg;base64,${message.audio_data}`) : null,
  });
  playNextVoice();
}

function playNextVoice() {
  if (currentVoice || voiceQueue.length === 0) return;
  const item = voiceQueue.shift();
  const generation = voiceGeneration;
  let finished = false;
  let fallbackStarted = false;
  currentVoice = item;

  // Agent is speaking — switch orb to red and show underwater text
  setOrbSpeaker("agent");
  const textEl = showUnderwaterText(item.text, "agent");

  const finish = () => {
    if (finished) return;
    finished = true;
    if (generation !== voiceGeneration || currentVoice !== item) return;
    currentVoice = null;
    // Fade out the agent text
    if (textEl && textEl.parentNode) {
      textEl.classList.remove("underwater-enter");
      textEl.classList.add("underwater-exit");
      textEl.addEventListener("animationend", () => textEl.remove(), { once: true });
    }
    // Revert orb to user/idle if user is still speaking, else idle
    if (!currentVoice) {
      setOrbSpeaker(null);
    }
    playNextVoice();
  };

  const fallback = () => {
    if (finished || fallbackStarted || generation !== voiceGeneration) return;
    fallbackStarted = true;
    if (!item.text || !window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
      finish();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(item.text);
    utterance.lang = item.language || "en";
    utterance.onend = finish;
    utterance.onerror = finish;
    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  };

  if (!item.audio) {
    fallback();
    return;
  }
  item.audio.addEventListener("ended", () => {
    if (!fallbackStarted) finish();
  }, { once: true });
  item.audio.addEventListener("error", fallback, { once: true });
  item.audio.play().catch(fallback);
}

function clearVoicePlayback() {
  voiceGeneration += 1;
  voiceQueue = [];
  if (currentVoice && currentVoice.audio) currentVoice.audio.pause();
  currentVoice = null;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  voiceStatusEl.textContent = "";
  setOrbSpeaker(null);
}

async function openSettings() {
  settingsReturnFocus = document.activeElement;
  const generation = ++settingsGeneration;
  factsLoaded = false;
  factsSaving = false;
  settingsModal.hidden = false;
  document.body.classList.add("modal-open");
  factsEditor.replaceChildren();
  factsCount.textContent = "Loading…";
  addFactButton.disabled = true;
  saveFactsButton.disabled = true;
  saveFactsButton.textContent = "Save & update embeddings";
  settingsCloseButton.disabled = false;
  settingsCancelButton.disabled = false;
  setSettingsStatus("Loading facts…");
  settingsCloseButton.focus();

  try {
    const response = await fetch("/api/facts");
    const payload = await parseApiResponse(response);
    if (generation !== settingsGeneration) return;
    if (!Array.isArray(payload.facts)) throw new Error("Invalid server response");
    factsLoaded = true;
    renderFactInputs(payload.facts);
    addFactButton.disabled = false;
    setSettingsStatus("");
  } catch (error) {
    if (generation !== settingsGeneration) return;
    factsLoaded = false;
    factsCount.textContent = "0 facts";
    setSettingsStatus(`Could not load facts: ${error.message}`, "error");
  }
}

function closeSettings() {
  if (factsSaving || settingsModal.hidden) return;
  settingsGeneration += 1;
  factsLoaded = false;
  settingsModal.hidden = true;
  document.body.classList.remove("modal-open");
  factsEditor.replaceChildren();
  setSettingsStatus("");
  if (settingsReturnFocus) settingsReturnFocus.focus();
}

function handleSettingsKeydown(event) {
  if (settingsModal.hidden) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeSettings();
    return;
  }
  if (event.key !== "Tab") return;

  const focusable = [...settingsModal.querySelectorAll("button:not(:disabled), textarea:not(:disabled)")]
    .filter((element) => element.offsetParent !== null);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!settingsModal.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

async function parseApiResponse(response) {
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return payload;
  const detail = Array.isArray(payload.detail)
    ? payload.detail.map((item) => item.msg || "Invalid value").join("; ")
    : payload.detail;
  throw new Error(typeof detail === "string" ? detail : `Request failed (${response.status})`);
}

function setSettingsStatus(message, type = "") {
  settingsStatus.textContent = message;
  settingsStatus.className = "settings-status";
  if (type) settingsStatus.classList.add(`settings-status-${type}`);
}

function renderFactInputs(facts) {
  factsEditor.replaceChildren();
  facts.forEach((fact) => addFactRow(fact, false));
  renumberFactRows();
}

function addFactRow(value = "", renumber = true) {
  const row = document.createElement("div");
  row.className = "fact-row";

  const label = document.createElement("label");
  label.className = "fact-field";
  const labelText = document.createElement("span");
  labelText.className = "fact-label";
  const textarea = document.createElement("textarea");
  textarea.className = "fact-input";
  textarea.rows = 2;
  textarea.value = value;
  label.append(labelText, textarea);

  const removeButton = document.createElement("button");
  removeButton.type = "button";
  removeButton.className = "icon-button remove-fact";
  removeButton.innerHTML = '<svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 5h12M7 5V3h4v2M5 5l1 10h6l1-10M8 8v4M10 8v4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  removeButton.addEventListener("click", () => {
    row.remove();
    renumberFactRows();
  });

  row.append(label, removeButton);
  factsEditor.append(row);
  if (renumber) renumberFactRows();
  return textarea;
}

function renumberFactRows() {
  const rows = [...factsEditor.querySelectorAll(".fact-row")];
  rows.forEach((row, index) => {
    row.querySelector(".fact-label").textContent = `Fact ${index + 1}`;
    row.querySelector(".remove-fact").setAttribute("aria-label", `Remove fact ${index + 1}`);
  });
  factsCount.textContent = `${rows.length} fact${rows.length === 1 ? "" : "s"}`;
  saveFactsButton.disabled = factsSaving || !factsLoaded || rows.length === 0;
}

function setFactsSaving(saving) {
  factsSaving = saving;
  settingsCloseButton.disabled = saving;
  settingsCancelButton.disabled = saving;
  addFactButton.disabled = saving || !factsLoaded;
  factsEditor.querySelectorAll("textarea, button").forEach((field) => {
    field.disabled = saving;
  });
  saveFactsButton.textContent = saving ? "Updating embeddings…" : "Save & update embeddings";
  renumberFactRows();
}

async function saveFacts(event) {
  event.preventDefault();
  if (factsSaving || !factsLoaded) return;

  const inputs = [...factsEditor.querySelectorAll(".fact-input")];
  const facts = inputs.map((input) => input.value.trim());
  if (facts.length === 0) {
    setSettingsStatus("Add at least one fact before saving.", "error");
    return;
  }
  const emptyIndex = facts.findIndex((fact) => !fact);
  if (emptyIndex !== -1) {
    setSettingsStatus("Fill in or remove empty facts before saving.", "error");
    inputs[emptyIndex].focus();
    return;
  }

  setFactsSaving(true);
  setSettingsStatus("Saving facts and regenerating embeddings…");
  try {
    const response = await fetch("/api/facts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ facts }),
    });
    const payload = await parseApiResponse(response);
    if (!Array.isArray(payload.facts)) throw new Error("Invalid server response");
    renderFactInputs(payload.facts);
    setSettingsStatus(`Saved ${payload.facts.length} facts and updated embeddings.`, "success");
  } catch (error) {
    setSettingsStatus(`Could not update facts: ${error.message}`, "error");
  } finally {
    setFactsSaving(false);
  }
}

// Web Audio delivers audio in small fixed-size pieces as the microphone
// captures it, not as one continuous stream. This stitches a batch of
// those pieces back together into a single contiguous array right before
// we send it over the network.
function mergeFloat32(chunks, totalLength) {
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

// Web Audio represents each audio sample internally as a 32-bit float
// between -1 and 1, but Mistral's transcription API expects raw 16-bit
// integer PCM samples. This rescales and converts each sample.
function floatTo16BitPCM(float32) {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return int16;
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}
