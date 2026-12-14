# BOL! — Pollinations Voice Arcade

A Gen-Z, zero-backend voice game catalog built for [Pollinations Quest #22483](https://github.com/pollinations/pollinations/issues/22483) and hosted on **Pollinations Sites**.

## What's Inside (3 Voice Games)

1. **Antakshari & Chain Arena**
   - **Song Antakshari (Gaana Clash):** Sing or say song lyrics (Hindi, Bollywood, Hinglish, or English) and trade songs by the ending letter with a hype Gen-Z co-player.
   - **Word Chain (Word Atlas):** Fast voice word-chain with streak multipliers, combo scoring, and optional 12-second Blitz timer.
   - **Movie Chain (Filmy Clash):** Bollywood & Hollywood movie-name chain with instant reactions.
2. **Talk With Your AI**
   - Natural, non-robotic voice companion in **Hinglish**, **English**, or **Casual Hindi** with 4 Gen-Z personas (Chill Dost, Hype Bestie, Desi Roast Buddy, Late-Night Deep Talk).
   - Includes a direct banner to [Talk AI Companion](https://talkaicompanion.com) for a dedicated full-memory companion experience.
3. **Improve Your English & Office Speech Trainer**
   - Live fluency & filler-word detox (spots `"um"`, `"uh"`, `"like"`, `"actually"`, `"basically"`, `"you know"` in real time alongside WPM pace tracking).
   - Real-world rehearsals for **Office Standups**, **Office Speeches & Presentations**, **Client Pitches**, **Job Interviews**, or your own custom speech topic.
   - One-tap **GPT-6 Luna Scorecard** (`openai/gpt-6-luna`) for Fluency, Confidence, Filler Control, power-phrase upgrades, and a 60-second drill.

## Technical Architecture

- **SDK:** Official `@pollinations/sdk` (`v5.1.0-alpha.51`) bundled locally in `vendor/pollinations-sdk.min.js`.
- **Default Realtime Model:** `openai/gpt-realtime-2.1-mini` (`paidOnly: false`, runs on Quest credit), with optional switcher for `openai/gpt-realtime-2.1` and `google/gemini-3.8-live`.
- **Analysis Model:** `openai/gpt-6-luna` (`paidOnly: false`, runs on Quest credit).
- **Audio Pipeline:** Full-duplex 24 kHz PCM16 over one WebSocket via `Pollinations.connectRealtime`, `<audio autoplay>` AEC reference sink, instant barge-in interruption, and a live reactive Canvas audio visualizer.
- **Auth (Pollinations Pay / BYOP):** OAuth 2.1 PKCE (`S256`) using Publishable App Key `pk_Ul89r2AHiLJJB3Mg` (with keyless OAuth fallback). User tokens are kept strictly in `sessionStorage` and never persisted to `localStorage` or sent to any third-party server.

## Run Locally

```bash
cd pollinations-voice-game
python3 -m http.server 8080
# Open http://localhost:8080
```
[![Made with pollinations.ai](https://raw.githubusercontent.com/pollinations/pollinations/main/packages/ui/src/brand/badge-made-with.svg)](https://pollinations.ai/?ref=badge)
