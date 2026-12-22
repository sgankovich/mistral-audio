# Audio fact-checking agent

A demo which checks an audio stream for factual assertions, checking
each against a source of truth. Click Start, talk, and enjoy!

Based on Mistral's [real-time audio fact-checker cookbook](https://docs.mistral.ai/resources/cookbooks/mistral-audio-realtime-fact-checker).
We use Mistral's real-time transcription API, plus its chat and embeddings APIs.
We capture microphone audio continuously via an `AudioWorklet`, streaming it to
our little server in 200ms chunks over a `WebSocket`.

## Setup

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/). Dependencies install automatically
on first run, or install them up front with:

```sh
uv sync
```

To complete this cookbook, you'll need a Mistral API key. In [Studio](https://console.mistral.ai), navigate to the [API keys section](https://console.mistral.ai/home?profile_dialog=api-keys) and create a new API key.

Create a `.env` at the root of your project and add your Mistral API key:

```sh
MISTRAL_API_KEY=your-mistral-api-key
```

## Run
This command starts both your Python server and your web server:

```sh
uv run server.py
```

Then open http://127.0.0.1:8000, click Start, and allow microphone access
when your browser asks.

### Edit facts

Open **Settings** in the header to add, edit, or remove facts. Choose **Save & update embeddings** to validate and save `facts.json`, regenerate all fact embeddings, and apply them without restarting the server. If embedding generation or saving fails, the previous facts and vectors remain active.

## How it works

1. **Embed the source of truth.** On startup, the server loads `facts.json`, generates an embedding for every entry, and stores the resulting vectors.
2. **Capture and stream audio.** The web app uses an `AudioWorklet` to read microphone audio, converts it to 16-bit PCM, and streams it to the server in 200ms chunks over a WebSocket.
3. **Transcribe in real time.** The server forwards the audio to Mistral's real-time transcription model and watches the growing transcript for complete sentences.
4. **Detect and match claims.** Each complete sentence is checked for a factual assertion. If one is found, the claim is embedded and compared with the fact embeddings using cosine similarity.
5. **Judge and render the verdict.** If the closest fact exceeds `MATCH_THRESHOLD`, an LLM judges the assertion against that fact. The server sends the verdict and reasoning to the browser, which renders them as a result card. Claims without a close-enough match are labeled "No data."
6. **Speak the response when enabled.** With **Voice responses** selected, the server writes a short response in the claim's language, including the claim, verdict, and whether the database contains relevant data. Mistral TTS returns an MP3 that the browser plays in order; browser speech synthesis is a fallback if audio generation or playback is unavailable. Microphone chunks are suppressed during playback so the agent does not fact-check its own voice. Claims without a match, and claims judged `unknown`, are explicitly described as impossible to confirm because the database has no relevant data.

This demo uses a minimalist RAG process to keep the focus on the audio techniques. `facts.json` is a small, predefined source of truth; larger document collections would also need ingestion, chunking, and retrieval. Use **Settings** to update facts and embeddings without a restart, or edit this file directly and restart the server to reload it. Chat-based assertion detection, judging, and voice wording use `mistral-5-0-nano`. Voice responses use the `voxtral-mini-tts-3-0` model with a preset voice matching the response language when one is available; other languages use the browser fallback.

### Project structure

- `web/audio-processor.js` runs on the browser's own audio thread,
  capturing raw microphone samples as they arrive.
- `web/app.js` buffers those into 200ms chunks and streams them to the
  server over a WebSocket, then renders the JSON messages and plays optional
  voice responses in order.
- `server.py` forwards the audio to Mistral's real-time transcription API,
  splits the growing transcript into sentences, and checks each one that
  looks like a factual claim against the loaded facts - pushing the live
  transcript, each verdict, and optional generated speech back to the browser
  as JSON as soon as it's ready.
- `facts.json` is our source of truth, loaded when the server starts and updated through **Settings**.
