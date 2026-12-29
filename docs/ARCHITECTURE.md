# Architecture and signal flow

Static files, ES modules, relative URLs. No server code and no requests to other sites.

## Threads

| Thread | Files | Work |
|---|---|---|
| Page | app, state, record, editor, panels, practice, export, render | UI and playback |
| Audio worklet | recorder-worklet | Records the microphone sample by sample, reports and zero-fills gaps |
| Worker | dsp-worker | Analysis, correction, harmony, rack, scoring |
| Worker | render-worker | Encoding exports and packing ZIP files |
| Service worker | sw.js | Keeps the app and saved songs for offline use |

Pure modules used by the workers and the tests: dsp, targets, score, lyrics, comp, rack, flac, archive.
keyspeed uses Signalsmith Stretch. project and store are IndexedDB.

## Signal flow

    microphone ─► worklet ─► take (never changed, saved in chunks every 3 s)
    takes + regions ─► assemble (latency applied once, 15 ms crossfades)
                   ─► TIMING ─► TUNE ─► LOUD ─► harmony voices ─► effects rack (voice and harmonies)
    page mix: tracks (fader, mute, solo) + voice (MY VOICE, REVERB) + harmonies (HARMONY, pan)
              + replaced original (BLEND)

"Hear myself" is dry or reverb only; corrections are applied to recorded takes.

## Algorithms

- Pitch: YIN at 10 ms steps. Pitch shifting: TD-PSOLA, skipped when no change is needed.
- Timing: phrases matched to the reference, never crossing; drum hits matched one by one.
- Score: per phrase 0.5 pitch + 0.3 timing + 0.2 volume, times coverage; the formula is at the top of js/score.js.
- Mic delay: five chirps, at least four estimates within 20 ms of each other, median.
