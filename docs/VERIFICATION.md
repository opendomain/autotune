# Verification report · 2026-12-29 · v2

Environment: Linux, Node unit tests (30 of 30 pass), and headless Chromium with a simulated microphone.
**No real voice, instrument, microphone or speaker was used, and nobody has listened to the output.**
"Passed" means the listed automated check passed, not that it sounds good. No earlier result was carried over.

| Test | Result | Evidence and what is left |
|---|---|---|
| A01 views, record, export, 320 px | Passed | Browser; no page overflow at 320 px |
| A02 track choice and type guess | Passed | Unit and browser: "custom" is Chords, "vox2" Voice, "bass drum" Drums; earlier take kept |
| A03 clock and count-in | Untested | Recording ran at 44.1 and 48 kHz (3 min, 180.5 s with 0.5 s lead); placement was not measured against a click |
| A04 calibration | Passed (synthetic) | Unit; in the browser with no acoustic loop the delay was left unchanged. Real loop untested |
| A05 timing | Passed (synthetic) | ±250 ms phrases, median onset error 20 ms or less |
| A06 pitch | Passed (synthetic) | 67 cents off brought to 15 cents or less, all presets |
| A07 dynamics | Passed (synthetic) | -7.7 dB brought within 1 dB |
| A08 effects and routing | Passed (automated) | Unit and browser. Listening untested |
| A09 editing | Passed | Comp, split, move, gain, note, undo, redo, reload |
| A10 key and speed | Passed for key | Takes kept, copies made, reverted. Speed change with takes not run in the browser |
| A11 local intelligence | **Failed** | Lyrics, tap timing and karaoke pass. Transcription and separation are not built: their models could not be downloaded here |
| A12 scoring | Passed | Order and silence cases; raw score unchanged by the knobs |
| A13 exports | **Failed** in one part | WAV, MP3, FLAC, Ogg decode; stems; project round trip. Relinking omitted media by checksum is not built. Sample alignment between exports not measured |
| A14 persistence and privacy | Passed (simulated) | Migration once; interrupted recording recovered (up to 3 s of the end lost); full storage warns and keeps earlier takes; damaged and hostile archives refused |
| A15 delivery and resilience | Passed (headless) | Subfolder, offline reload, record and export offline; eight 3-minute stems with no reported lost audio. Deferred update not run; not measured on a slow or mobile device |
| A16 hardware and accessibility | Untested | No real devices, screen reader, touch or listening test |

## Also not built

- Live pitch-corrected monitoring (monitoring is dry or reverb).
- Gain envelopes (level is set per region).
- A button to restore the previous project revision.
- A monitoring latency estimate beyond what the browser reports.

## Not tested

Safari and Firefox (their test browsers could not be downloaded), phones, installing as an app, a blocked microphone.

## Missing assets

Speech and separation models. The two bundled songs are present.
