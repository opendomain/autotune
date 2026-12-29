# Sing-Along Autotune | Master build prompt v2

**December 29, 2026 · Target specification · Repository filename `PROMPT.md`**

Use sections 1–18 as the instructions for building or upgrading the application. Section 19 records earlier decisions and checks. The current specification takes precedence whenever the two differ. A requested feature becomes an implemented feature only after verification.

## 1. Product vision

Build a private, browser-based studio for karaoke, deliberate practice and home recording. Let someone pick a part, hear the backing tracks, sing or play, compare the result with the reference, improve a line and export a mix. A beginner should be able to record with the default settings without opening an editor. An experienced user should be able to inspect and change each correction.

Ship both Simple and Advanced modes. All features in this brief are in scope. Live correction, transcription and separation are optional for the person using the app. Implement them as opt-in capabilities with independent fallbacks. Keep recording, editing and WAV export available without model downloads.

## 2. Preserve the existing application

Inspect the working tree, existing tests, media rights, song manifest, IndexedDB schema and deployed paths before making changes. Run the baseline tests and record results. When rebuilding from scratch, use the behaviors below as the compatibility contract.

- Retain the existing Mixer controls, track selection, microphone test, calibration, count-in, live pitch display, correction knobs, line replacement, comparison modes and three WAV exports.
- Reuse authorized local copies of `knob.js`, `wav.js` and `drop.js` from [Mixer](https://github.com/opendomain/mixer). Record exact upstream paths, revision, checksums, local adaptations and licenses. Keep existing authorized CC BY demo stems and visible credits. If missing, provide an import path and synthetic test fixtures. Document missing assets and avoid inventing revisions or credits.
- Migrate the previous single take into a named take, preserving source audio, placement, song, key, speed, track, type and settings. Map legacy HARMONIZE to BLEND with the original gain curve. Start generated HARMONY at zero.
- Superseding decisions include retaining takes across setting changes, explicit reassignment to another track, additional reviewed dependencies and optional milestone approvals. Never silently replace an existing take.

## 3. Architecture and dependencies

Use HTML5, CSS and plain JavaScript ES modules. Serve static files from the root of `main` on GitHub Pages. Use relative, subpath-safe URLs throughout, including workers, worklets, models, manifest and service worker. Require no build step, backend, account or cloud inference. Document local HTTP development and secure deployment.

Separate the interface, project state, transport, recording, analysis, rendering, persistence and exports. Give the transport sole ownership of the playback clock. Use Web Audio and an AudioWorklet for timestamped capture and bounded live DSP. Run expensive analysis, offline processing, encoding and inference in workers. Keep DSP functions independently testable with `node --test`.

Retain Signalsmith Stretch 1.3.2 under `js/vendor/` for key and speed. Allow vetted, locally hosted open-source JavaScript and WebAssembly dependencies. For each, document purpose, alternatives, version, origin, license, size, integrity and fallback. Review model weights and codec distribution terms separately. Avoid mandatory cross-origin isolation. Keep development-only testing tools separate from shipped code.

## 4. Interface and accessibility

Use a dark studio theme with a clear recording indicator, readable time ruler, contrasting waveforms and visible keyboard focus. Keep transport, song position, selected part, microphone status and undo within easy reach.

- **Simple** presents song and part selection, Test microphone, Record, Stop, Play, comparison, presets, Re-sing line and Export in performance order.
- **Advanced** reveals the mixer, takes, note editor, effects, calibration, routing and diagnostics. Switching views preserves transport, edits and settings.
- **Full-screen karaoke** emphasizes current and upcoming lyrics, countdown and optional pitch feedback. Include an obvious exit and an in-page fallback.
- Support keyboard operation, labeled sliders alongside turnable knobs, numeric entry, screen-reader status, reduced motion and cues independent of color. At 320 CSS pixels wide, keep the page within the viewport. Allow deliberate horizontal panning inside the timeline.

## 5. Songs, tracks and mixer

Load `songs.json`. Support Add song, drag and drop, local multitrack imports and ordinary single-file backing tracks. Group files into one song with editable names and offsets. Show decode errors per file. Align stems at zero by default and pad short stems with silence. Confirm removal of associated local recordings and offer a project backup.

Each row has a seekable waveform, volume, pan, solo, mute and Replace. The Track menu and row buttons select the same target. Pin the target first, then highlight and group remaining vocal tracks. Gain and pan affect the mix independently of the analysis reference. Mute wins over solo. Keep stereo positioning intact.

Guess type from case-insensitive filename tokens, treating separators and numbered suffixes consistently. Use the first matching row, avoid substring errors such as “tom” in “custom”, and remember overrides by stable song and track IDs.

| Type | Tokens | Pitch range |
|---|---|---|
| Voice | vocal, vocals, vox, voice, sing, choir, chorus, a cappella | 70–1000 Hz |
| Drums | drum, drums, percussion, kick, snare, hi-hat, cymbal, tom | Disabled |
| Bass | bass | 30–400 Hz |
| Melody | lead, solo, melody, sax, flute, violin, trumpet, whistle, harmonica | 70–2000 Hz |
| Chords | fallback or manual | Disabled |

For an ordinary backing track, create a separate recording lane and retain the backing audio. Offer optional local vocal and instrument separation. Show download size, estimated resource needs, progress and cancellation. Preview separated parts before saving them as new stems. Keep the original intact and exclude it from playback when its derived stems are active. Without an isolated reference, allow scale-based tuning and clearly mark unavailable comparisons.

## 6. Recording and synchronization

1. On Test microphone, request access, display signal level, clipping and detected note where applicable. Store no test audio. Explain denied permission, insecure context, missing or busy input and device loss. Request echo cancellation, noise suppression and automatic gain control off. Inspect and display actual settings when available.
2. Record from the playhead. GUIDE controls the original target in the recording monitor only, default 0%. Hear myself starts off. Recommend headphones before enabling it, warn about feedback and offer immediate mute. Route monitoring and count-in outside the dry capture path.
3. Default to three beeps and a visible three-second count-in. Play available backing music from up to three seconds before the punch point, filling missing lead-in with silence. Retain up to 0.5 seconds of early input. Keep negative-time audio in the source and trim it from song-aligned exports.
4. Timestamp audio blocks in sample frames against the audio clock. Store sample rate, start frame, measured gaps and calibration separately. Convert between capture and project rates explicitly. Apply MIC DELAY once by shifting captured placement earlier, before musical timing correction. Never alter the saved samples.
5. MIC DELAY spans 0–800 ms, default 60 ms. Explain the speaker-to-microphone test, mute input monitoring, emit five low-level chirps and estimate round-trip delay by correlation. Reject ambiguous peaks. Require at least four valid estimates within a 20 ms total spread and use their median. Otherwise retain the old value. Flag changes of device or sample rate for recalibration.
6. Optional live monitoring supports dry, reverberated and low-latency pitch-corrected voice. Show estimated latency and report unavailable measurements. On overload fall back to dry monitoring or mute with a warning. Apply phrase timing only after capture. Release microphone resources when no longer needed.

## 7. Signal flow and audio quality

Preserve immutable source media. Render from raw sources plus versioned edit decisions. Cache intermediate results by source, settings and algorithm version. Discard stale worker results. Keep analysis independent of mixer faders and effects.

**Render order** — choose take regions, place calibrated audio, apply musical timing, tune pitch, match loudness, generate harmonies, process voice effects and MY VOICE gain, blend the reference once, then mix with other tracks and protect the master output. Keep the dry export independent of this chain.

Analyze the reference at the current key and speed. Key spans −6 to +6 semitones and Speed spans 50–150%, default 0 and 100%. Preserve drum pitch during speed changes. Transform no more than four tracks concurrently, reducing concurrency on constrained devices. Keep stems aligned to a common transformed duration. Store edit positions in source-song time with explicit conversion to playback frames.

Each take retains its original key and speed. On change, offer to keep it inactive, create a transformed derivative or cancel. On target change, offer to select a matching take or explicitly reanalyze a copy against the new part. Never apply a second transformation to already transformed audio.

## 8. Correction algorithms

Expose strength as 0–100%. Zero bypasses each stage. Smooth transitions, use short crossfades at edit boundaries and preserve stereo coherence. Document analysis windows, confidence thresholds and fallback behavior. Show skipped corrections in Advanced mode.

### TIMING · 100% default

Detect active phrases using an adaptive noise floor, hysteresis and silence boundaries. Match phrase envelopes and onsets in chronological order. Reject weak or competing matches. Split long phrases into processing segments of at most six seconds near low-energy boundaries. Move segments without stretching syllables. Preserve relative timing within a segment.

Apply strength to the estimated displacement, bounded by an independent maximum shift of 1 second by default. For drums use ordered one-to-one transient matches with a 250 ms maximum. Avoid crossing, accidental overlaps and duplicate hits. Reduce or skip unsafe moves. Leave unmatched material in place.

### TUNE · 100% default

Use YIN for monophonic pitch detection and TD-PSOLA for offline correction. Respect the track ranges in section 5. Suppress correction on silence, breaths, unvoiced consonants, polyphonic passages and unreliable frames. Preserve formants and natural vibrato where the preset calls for it. Smooth voiced boundaries and avoid octave jumps.

Offer three target sources, each with editable note overrides.

- **Reference** follows reliable notes of the selected part in the singer’s nearest octave. Default when a usable reference exists.
- **Manual scale** uses a selected tonic and scale with editable allowed notes.
- **Auto scale** estimates tonic and scale, displays confidence and allows correction. Ask for a manual choice if ambiguous.

An explicit note edit overrides automatic targets over its interval. Calculate pitch differences in cents. Apply strength to the smoothed difference. Provide continuous controls for retune speed, vibrato retention and note transitions. Supply Natural, Studio, Strong and Robotic presets. Default to Studio. Document each preset numerically and preserve user adjustments.

Show a white live pitch trace over target notes. Wrap pitch error to the nearest octave. Label errors within ±30 cents “on the note”, otherwise “flat” or “sharp”. Show unavailable pitch as a gap. Hide pitch correction, generated pitched harmonies and pitch feedback for Chords and Drums.

### LOUD · 70% default

Compare active-region loudness against the aligned reference. Smooth the gain envelope, cap adjustment at ±18 dB and avoid increasing gain in gaps. Preserve musical dynamics. Bypass reference-dependent adjustments if the reference is missing.

## 9. Blend, harmony and effects

- **BLEND** defaults to 0%, meaning only the processed performance in the replacement lane. At 100% hear the original target alone. Preserve the legacy curve for imported projects. Prevent a second copy of the original through GUIDE or the mixer.
- **HARMONY** defaults to 0%. Generate additional voices from the corrected take using selected scale intervals or a reliable reference-derived harmony line. Provide editable intervals, per-voice gain, pan and mute. Preview voices individually. Suppress uncertain targets and explain missing prerequisites.
- Keep MY VOICE at unity initially and REVERB at 20%. Provide vocal presets and an expandable rack with noise reduction, gate, EQ, compressor, de-esser, doubling, chorus, delay, reverb and limiter. Start other creative effects bypassed. Include individual bypass, reset and level-matched comparison. Keep voice effects off the backing tracks. Protect the final mix against clipping and report limiting.

## 10. Takes and visual editing

Support named takes up to available storage. Compare Original, My raw take and Tuned at the same song position with identical backing. Allow solo comparison. Raw playback uses calibrated placement without musical correction or effects.

Display stacked takes, waveforms, detected notes, target notes and gain envelopes. Support zoom, trim, split, move, select, audition, pitch and duration edits, phrase timing, gain changes and combining regions from multiple takes into a composite performance. Keep every source intact. Crossfade joins. Group gestures into undoable actions with undo and redo.

**Re-sing line** selects the phrase at the playhead, up to eight seconds. Split longer lines at natural boundaries. Use eight-second sections for Chords and Drums. Show the selected range before recording. Count in and stop automatically at its end. Preserve the old region on early stop, capture failure or cancellation. Make a completed replacement reversible with Undo re-sing. Keep the eight-second editing region independent of six-second DSP segments.

## 11. Karaoke and practice

Import UTF-8 text and LRC with timestamps. Support manual line synchronization, offset adjustment, correction, loop practice and synchronized highlighting after speed changes. Plain text can scroll manually until timed. Include opt-in local transcription with editable results and timed lyric export. Keep manual entry available without a model. Treat audio, lyrics and model outputs as project data.

Score only calibrated raw input against reliable targets, before musical corrections, comping effects or monitoring. Provide overall and per-phrase pitch, timing and volume results, coverage and actionable feedback. Use octave-independent pitch error, matched onset error and active loudness difference. Publish a deterministic formula, weights and examples. Exclude unsupported metrics and renormalize remaining weights. Show insufficient evidence when coverage is poor. Do not award high scores for isolated correct fragments surrounded by missed phrases.

Keep dated progress locally by song, part, key, speed and scoring version. Compare equivalent attempts and let users clear history. Link each suggestion to a replayable region and an observable error.

## 12. Storage, recovery and offline use

Store source blobs, takes, song metadata, track overrides, edit decisions, lyrics, scores and settings in versioned IndexedDB records. Checkpoint captured chunks during recording. Commit new project revisions atomically and retain the last working revision. Offer recovery after interruption. Test migrations on copies and make repeat runs safe.

Show storage use and estimated capacity. Warn before large imports and downloads. On quota failure preserve existing projects, offer export of recoverable material and let the user select what to delete. Never silently evict recordings.

Provide an installable PWA with a versioned shell cache. Make downloaded dependencies, selected songs and optional models individually manageable. Show offline readiness. After caching, support cold offline launch, local capture, processing and export. Defer app updates during recording or rendering.

## 13. Exports and portability

Support WAV, MP3, FLAC and Ogg Vorbis through reviewed local encoders. Offer format-appropriate settings and show channel count, sample rate and estimated size. Default to WAV. Report unsupported encoders explicitly. Never rename a different format to simulate success.

| Output | Contents |
|---|---|
| Dry recording | Selected raw take at calibrated placement, without tuning, timing edits, effects or blend |
| Adjusted part | Edited and processed performance including its generated harmonies and effects, excluding the original reference |
| Full mix | Audible export mix with BLEND, mixer state and master processing, excluding guide, clicks and monitoring |
| Stems | Individually selectable aligned processed tracks, with optional isolated harmony voices |
| Project ZIP | Versioned manifest, authorized audio, original takes, edits, settings, lyrics, history and checksums |

Start every audio file at song time zero. Pad leading silence, preserve a common render length and offer a shared optional tail extension. Never truncate an overrun silently. Account for codec delay when verifying decoded alignment. Preserve dry levels. Warn before any conversion that would clip.

Support ZIP reimport into a new project. Validate the manifest, media, paths, sizes, checksums and schema before committing. List omitted media and provide relinking by checksum. Include credits. Keep models as separately installable dependencies. Provide progress, cancel and cleanup for long exports.

## 14. Performance and compatibility

Target current Chrome, Edge, Firefox and Safari on desktop, Android Chrome and iOS Safari. Feature-detect capture, codecs, offline storage, WebAssembly and model support. Explain unavailable features in context. Offer playback and editing when microphone access is unavailable.

Prioritize uninterrupted capture over graphics or analysis. Use bounded queues, chunked processing and waveform summaries. Cancel superseded work, release buffers and revoke object URLs. Report dropped frames, render time, peak memory where measurable and input-to-monitor latency separately. Document devices and test loads. Avoid promising a universal hardware latency.

## 15. Security and privacy

Keep all audio, lyrics, filenames, scores and project data on device. Make no analytics or upload requests. Limit network access to static application resources, authorized demo assets and explicit optional downloads. Display download origin and size before installation. Validate downloaded assets against the pinned manifest.

Render imported names and lyrics as text. Reject unsafe archive paths, duplicate entries, excessive expansion, malformed metadata and unsupported formats. Bound decoding and inference work. Never execute project content. Provide a visible microphone indicator, stop control, storage manager and clear-local-data action with explicit confirmation.

## 16. Acceptance tests and evidence

These are proposed release checks, not measured results. Use deterministic fixtures with known sample positions and pitches. Save fixture parameters, commands, observed values, tolerances and failures. Run unit tests with `node --test` and browser tests with simulated microphone input. Use real hardware for listening, acoustic calibration and monitoring checks.

| ID | Check | Pass condition |
|---|---|---|
| A01 | Simple, Advanced and karaoke views | Record and export from Simple. Change views mid-playback without losing position or edits. Complete core flow by keyboard at 320 px without page overflow. |
| A02 | Track selection | Menu and row agree. Overrides persist after reload. “custom”, “vox2”, “bass drum” resolve to Chords, Voice, Drums. A new target leaves the prior take intact. |
| A03 | Clock and count-in | At 44.1 and 48 kHz, synthetic block placement differs by at most one frame before hardware I/O. Verify zero, mid-song and early starts, no internally routed beeps and exactly one delay correction. |
| A04 | Calibration and capture errors | Four close chirps plus one outlier produce the inlier median. Three matches or two conflicting clusters preserve the prior value. Denial, disconnect and busy input offer recovery. |
| A05 | Timing | On isolated synthetic phrases offset ±250 ms, full correction leaves ≤20 ms median onset error. Test drum transients, long phrases, ambiguous repeats and shift limits. No crossed matches. |
| A06 | Pitch | On stable voiced fixtures 67 cents off target, full correction yields ≤15 cents median absolute error in steady regions. Test all ranges, octave equivalence, ±30-cent boundaries, silence, breaths, vibrato, manual overrides and each target mode. |
| A07 | Dynamics and bypass | A steady −7.7 dB relative offset reaches within 1 dB of target at 100%. Check ±18 dB caps, silent gaps, zero-strength bypass and repeat renders from unchanged source samples. |
| A08 | Effects and routing | Verify BLEND endpoints, interval pitches, harmony mute, rack bypass and dry capture isolation. Exercise all four tuning presets. Listen for formant damage, clicks and unnatural transitions. |
| A09 | Editing | Combine two takes, edit individual notes, undo and redo, interrupt a punch-in and complete another. Verify region boundaries, original checksums and restored edit state after reload. |
| A10 | Key and speed | Check ±6 semitones and 50%, 100%, 150% speed. Verify drum pitch, common duration, source-time lyric alignment and active worker limit. Reverting restores the original take. |
| A11 | Local intelligence | Test plain text, LRC, manual sync, transcription and separation. Cancel downloads, simulate low memory, use offline fallback and verify no doubled backing. |
| A12 | Practice scores | A correct fixture outscores detuned, delayed and incomplete copies. Changing correction knobs leaves raw scores identical. Silence yields no valid pitch score. Verify history filtering and deletion. |
| A13 | Exports | Decode every format and output type. Check signatures, channels, duration, leading silence, mix routing, peaks and alignment. Check WAV frame positions exactly and document codec padding. Round-trip a project ZIP in a clean profile. |
| A14 | Persistence and privacy | Migrate a legacy project twice without duplication. Recover after forced close. Simulate full storage, corrupt archives and hostile filenames. Verify no project data leaves the browser. |
| A15 | Delivery and resilience | Launch under a nested Pages path, cache, close, reopen offline and record. Run a three-minute eight-stem test with zero dropped capture frames on the documented reference device. Cancel a render and confirm playback still works. |
| A16 | Hardware and accessibility | Test speaker calibration, wired headphone monitoring, real voice and instrument, permission errors, screen reader and touch. Record browser, device, latency, listening notes and untested combinations. |

Report each check as passed, failed, blocked or untested. Separate synthetic measurements from subjective listening and device tests. Never inherit a passing result from the history below. Add regression tests for every reproduced defect, especially the three legacy exports.

## 17. Implementation milestones

Proceed in order unless the repository already satisfies a milestone. Verify existing features before extending them. Make small, separately tested Git commits per feature where Git is available. At each milestone, run its tests and previous regression suite, document changes, provide a short manual walkthrough and identify remaining limitations. Continue automatically by default. Pause for manual approval only when the operator enables that checkpoint. Keep remote publishing separate from local commits.

| Milestone | Working result | Primary checks |
|---|---|---|
| 1 | Baseline inventory, migration fixtures, modular transport, responsive mixer and original WAV paths | A01–A03, A13–A14 |
| 2 | Recording, calibration, guide, count-in, live trace and monitor fallback | A03–A04, A16 |
| 3 | Offline correction, pitch modes, presets, key and speed | A05–A07, A10 |
| 4 | Named takes, comping, visual editing, recovery and line replacement | A09, A14 |
| 5 | BLEND, generated harmony, rack and live correction | A06, A08, A16 |
| 6 | Karaoke, scoring, lyrics, local transcription and separation | A01, A11–A12 |
| 7 | All encoders, stems, ZIP portability, offline install and storage management | A13–A15 |
| 8 | Cross-browser validation, listening tests, accessibility and release documentation | A01–A16 |

## 18. Required deliverables

Deliver the complete runnable static project, tests, synthetic fixture generators, example song manifest, dependency and asset notices, README, architecture and signal-flow guide, storage schema, migration instructions, deployment and offline instructions, user guide, changelog and verification report. Provide a project archive and commit summary. Identify any missing licensed assets, unsupported devices or pending tests. Never present an inactive control as a finished feature.

Keep this file current in the same commit as each application change. Update the applicable requirements and append the request, decision, rationale, evidence and limitations to section 19. Use a stable change label when the commit hash is unknown. Record the hash later if useful. Keep earlier entries intact.

## 19. Development history and decision log

The original log follows verbatim. Its “Not tested yet” list describes the original snapshot. The v2 decision entry follows that list.

## Part 2: steps and decisions

All on 2026-12-29. Requests are in my own words. Commit ids are in brackets.

### 1. The first app [9b4f6d4]

**Request:** "create a html5 / javascript application for autotune", like Mixer: pick a vocal track, sing instead of it,
record, export the recording, the adjusted audio and the full mix, show vocal tracks on top, and four knobs:
auto tune, auto loud, auto timing, auto harmonize. Then: "create a new repo for this. set it up to use github pages. then commit it".

**Decisions**
- Same style as Mixer: plain JavaScript, no build step, and its knob, WAV and drop code.
- Corrections work on the recorded take, not live. Timing can only move a late phrase earlier after it has been sung.
- Timing moves whole phrases and does not stretch syllables.
- Two CC BY songs copied from Mixer (about 47 MB).

**Checked:** 7 unit tests. On a real vocal stem, 24 of 24 phrases were found at a 250 ms offset. In the browser,
pitch error went from 67 to 10 cents, level from -7.7 to 0 dB, and a 300–400 ms timing error to 0.

### 2. Knob names and microphone test [b1c85c3]

**Request:** remove the word "auto" from the top 3 knobs; add "Test microphone".

**Decision:** the knobs are TUNE, LOUD and TIMING; HARMONIZE never had the word. The test shows level and note, and records nothing.

### 3. More karaoke features

**Request:** "are there any other ways to improve this karaoke app?" Nine ideas were offered. Then:
"do 2-8, each as a separate check in. Ask me before going to the next step so i can test the app manually".
"Check in" was taken to mean commit and push.

| Step | Feature | Decision | Commit |
|---|---|---|---|
| 2 | Live pitch line | Octaves are ignored, so any voice can follow | 41c1e2a |
| 3 | Count-in | Sound from the count-in is cut, except the last 0.5 s | 22f2336 |
| 4 | Key and speed | Signalsmith Stretch as in Mixer; drums keep their key; up to 4 tracks at once, because one at a time took about 25 s | f20097a |
| 5 | Reverb | Only on my voice; the raw export stays dry | 9e1a4b9 |
| 6 | Re-sing a line | Lines are capped at 8 s, because 12 s was too long | 6499a60 |
| 7 | Saved takes | One take per song, in IndexedDB | 36e6be1 |
| 8 | Automatic mic delay | Five chirps; unclear results change nothing | f4dd956 |

**Not built:** 1 (lyrics on screen), 9 (a score), and removing vocals from ordinary songs with machine learning.

### 4. Other instruments [2da50f2]

**Request:** "what if i want to use this on a track that is not vocal? would all the controls make sense..." and "yes" to a track type setting.

**Decisions**
- TUNE and the pitch graph are hidden for chords and drums, because pitch is followed one note at a time.
- Bass gets a lower pitch range; drums are timed hit by hit.
- An unknown name is treated as chords, so that nothing gets a wrong pitch correction.

**Checked:** 14 unit tests. Browser tests caught that all three exports had stopped working; fixed before the commit.

### 5. Pick the track [a4162ec]

**Request:** "allow the user to pick the actual track to work with. guess the track type, but allow the user to change it".

**Decisions**
- A Track menu next to Track type; the buttons on the rows stay.
- A chosen type is remembered in the browser.
- A take that already exists is applied to the newly picked track.

### 6. This file

**Request:** "create the prompt as a MD file. include information on each step and decision. check it in to the github.
update the prompt each time it changes".

## Not tested yet

- A real voice, instrument or microphone, by the assistant. The audio has not been listened to by the assistant.
- Safari and Firefox.
- The message for a blocked microphone.
- The guess of the track type uses only the name, not the sound.

### 7. Master prompt v2 · 2026-12-29

**Request** — Review the prompt and adopt all recommended options.

**Decisions** — Q1 D, Q2 D, Q3 D, Q4 D, Q5 C, Q6 D, Q7 D, Q8 D, Q9 D, Q10 D, Q11 D, Q12 D, Q13 B, Q14 D, Q15 C.

**Rationale** — Keep the first recording simple while making studio editing and practice available on demand. Separate live feedback from offline rendering, preserve source takes, distinguish blending from generated harmonies and make quality measurable. Keep large downloads optional and processing local.

**Scope** — Specification revision only. No application changes, new runtime test results or Git commit are claimed. Calibration tolerance, fixture thresholds and milestone grouping are proposed engineering defaults. Validate them against real recordings and document any revisions.

### 8. v2-build · 2026-12-29

**Request** — "here is an update prompt. make the changes to the application according to this new prompt."

**Decisions**
- Built in this order: pure logic and encoders with tests, then the interface, offline use and documents. Commits are grouped, not one per milestone.
- Scoring judges only phrases inside the recorded time, so a short take is not scored against the whole song.
- FLAC has its own encoder; MP3 and Ogg use wasm-media-encoders; ZIP uses fflate.
- A full mix that would clip is turned down, with a message.
- A save that fails shows a warning that stays, and the recording pieces are kept.

**Rationale** — No build step, no server and no upload, as before. Nothing is shown as a finished feature unless it works.

**Evidence** — [docs/VERIFICATION.md](docs/VERIFICATION.md): 30 unit tests and headless Chromium checks.

**Limitations** — Not built: local transcription, vocal/instrument separation (models could not be downloaded), live
pitch-corrected monitoring, relinking omitted media, gain envelopes. These requirements stay open. No real audio
hardware, listening, Safari, Firefox or phone test. Published to `main` on 2026-12-29 at the user's request, before any real-device test.
