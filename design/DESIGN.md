# Design Mockup — Real-Time Audio Fact-Checking Agent

> **Status:** Design proposal only — no implementation.

## Overview

A redesigned interface for the real-time audio fact-checking agent. The goal is to move from a utilitarian demo layout to a polished, production-quality experience that feels responsive, trustworthy, and modern.

## Design Principles

1. **Clarity first** — The transcript and verdicts are the core content. They should be the visual focus.
2. **Live feedback** — The UI should clearly communicate recording state, processing state, and result state at a glance.
3. **Trust through design** — Verdict badges, source attribution, and reasoning should feel authoritative and easy to scan.
4. **Dark, focused aesthetic** — A refined dark theme reduces fatigue during long listening sessions and keeps attention on content.

## Layout

```
┌──────────────────────────────────────────────────────────────┐
│  ◉ FactCheck Live                    [Voice: ON]  [ ● Record ]│
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  ┌─────────────────────────┐  ┌───────────────────────────┐  │
│  │  ● LIVE TRANSCRIPT      │  │  FACT-CHECK RESULTS       │  │
│  │                         │  │                           │  │
│  │  "The Earth orbits the  │  │  ┌─────────────────────┐  │  │
│  │   Sun once every..."    │  │  │ ✓ TRUE              │  │  │
│  │                         │  │  │ The Earth orbits... │  │  │
│  │  (interim text in       │  │  │ Matched: Astronomy  │  │  │
│  │   muted italic,         │  │  │ ─────────────────── │  │  │
│  │   final in solid)       │  │  │ Reasoning text...   │  │  │
│  │                         │  │  └─────────────────────┘  │  │
│  │                         │  │  ┌─────────────────────┐  │  │
│  │                         │  │  │ ✗ FALSE             │  │  │
│  │                         │  │  │ The Great Wall is...│  │  │
│  │                         │  │  └─────────────────────┘  │  │
│  └─────────────────────────┘  └───────────────────────────┘  │
│                                                              │
├──────────────────────────────────────────────────────────────┤
│  ● Recording  ·  00:42  ·  3 claims checked                  │
└──────────────────────────────────────────────────────────────┘
```

## Color System

| Token | Value | Usage |
|-------|-------|-------|
| `--bg-base` | `#0A0A0F` | Page background |
| `--bg-surface` | `#12121A` | Panels, cards |
| `--bg-elevated` | `#1A1A25` | Hover states, inputs |
| `--border-subtle` | `#252532` | Dividers, card borders |
| `--text-primary` | `#F5F4F0` | Primary text |
| `--text-secondary` | `#A0A0B0` | Muted text, labels |
| `--text-tertiary` | `#606070` | Placeholder, disabled |
| `--accent` | `#FA500F` | Primary action, brand |
| `--accent-hover` | `#FF6A2A` | Hover state |
| `--success` | `#3DDC84` | True verdicts |
| `--danger` | `#FF4D4D` | False verdicts |
| `--warning` | `#F2C94C` | Unknown / unverified |
| `--info` | `#5B8DEF` | No data / neutral |
| `--live` | `#FF3B3B` | Recording indicator |

## Typography

- **Font stack:** `Inter, system-ui, -apple-system, sans-serif`
- **Headings:** 600 weight, tight letter-spacing
- **Body:** 400 weight, 1.6 line-height
- **Labels:** 11px, uppercase, 0.08em letter-spacing, secondary color
- **Transcript:** 16px, 1.7 line-height for comfortable reading
- **Monospace accents:** `JetBrains Mono` for timestamps and counters

## Components

### Header Bar
- Logo mark + wordmark on the left
- Voice responses toggle (pill-style switch) in the center-right
- Record button — prominent, color-shifting (orange → red when active)
- Subtle bottom border

### Transcript Panel
- "LIVE TRANSCRIPT" label with a pulsing dot when recording
- Interim (in-progress) text in muted italic
- Finalized text in solid primary color
- Auto-scrolls to bottom as new text arrives
- Empty state: friendly prompt with microphone icon

### Results Panel
- "FACT-CHECK RESULTS" label with claim counter badge
- Result cards, newest first
- Each card contains:
  - Verdict badge (color-coded, icon + text)
  - Claim text (quoted, prominent)
  - Source match indicator ("Matched: Astronomy DB" or "No match found")
  - Expandable reasoning section
  - Timestamp
- Empty state: illustration + "Start recording to see fact-checks here"

### Status Bar (Footer)
- Recording indicator (pulsing red dot + elapsed time)
- Claims checked counter
- Connection status
- Audio level visualizer (subtle bars)

### Verdict Badge Variants

| Verdict | Color | Icon |
|---------|-------|------|
| True | Green | ✓ |
| Likely True | Green (lighter) | ✓ |
| False | Red | ✗ |
| Likely False | Red (lighter) | ✗ |
| Unknown | Yellow | ? |
| No Data | Blue/Gray | — |

## States

### Idle
- Record button: orange, "Start Recording"
- Transcript: empty state prompt
- Results: empty state illustration
- Status bar: "Ready"

### Recording
- Record button: red, "Stop" with square icon
- Transcript: live pulsing dot, text streaming in
- Status bar: elapsed time, live audio bars
- Voice toggle: disabled (locked for session)

### Processing (brief)
- Subtle shimmer on the results panel header
- "Analyzing..." tooltip near the latest claim

### Stopped
- Record button: back to orange "Start Recording"
- Voice toggle: re-enabled
- Status bar: session summary ("3 claims checked in 00:42")

## Responsive Behavior

- **Desktop (1024px+):** Two-column grid (transcript left, results right)
- **Tablet (768–1023px):** Stacked, transcript on top with reduced height
- **Mobile (<768px):** Single column, tabbed view to switch between Transcript and Results

## Accessibility

- All interactive elements keyboard-accessible
- ARIA live regions for transcript updates and new results
- Color is never the only indicator (icons + text on all badges)
- Sufficient contrast ratios (4.5:1 minimum for body text)
- `prefers-reduced-motion` respected for pulsing/animating elements

## Files

- `mockup.html` — Static HTML mockup showing all states
- `mockup.css` — Styles for the mockup
- Open `mockup.html` in a browser to view the design
