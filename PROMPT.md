# The prompt for Sing-Along Autotune

This file holds the prompt that describes the app as it is now, and the story of how it got there:
each request, what was decided and why, and how it was checked.

**Keep it current.** Every change to the app updates this file in the same commit: the prompt in part 1,
and a new entry in part 2.

Last updated: 2026-12-29.

## Part 1: the prompt

Give this to an AI coding assistant to build the app again. The result will behave alike, but the code will not be identical.

---

Build **Sing-Along Autotune**, a web app in HTML5 and JavaScript that replaces one track of a multitrack song
with what I sing or play into the microphone. It is similar to my project
[Mixer](https://github.com/opendomain/mixer), a multitrack Web Audio mixer.

### Ground rules

- Plain ES modules, no build step, no server code. It runs on GitHub Pages from the root of `main`, so all URLs are relative.
- Reuse `knob.js` (turnable knob), `wav.js` and `drop.js` from Mixer, and its Creative Commons songs, with visible credit.
- One library: Signalsmith Stretch 1.3.2 (MIT), copied into `js/vendor/`, for key and speed.
- Audio stays in the browser. Nothing is uploaded.
- Heavy processing runs in a Web Worker. The signal processing is plain functions that are tested with `node --test`.
- Names from files are shown as text, never as HTML. It works on a phone without sideways scrolling.

### Songs and tracks

- A list of songs from `songs.json`, plus **Add song…** and drag and drop for my own track files (kept in IndexedDB), and **Remove song**.
- Each track has volume, pan, solo, mute and a waveform. Clicking a waveform moves the playhead.
- Vocal tracks are on top and highlighted, the one being replaced first.
- A **Track** menu picks the track to replace; a **Replace** button on each row does the same.
- A **Track type** menu: Voice, Melody, Bass, Chords, Drums. It is guessed from the name of the track, I can change it,
  and my choice is remembered per song and track.

| Name contains | Guess |
|---|---|
| vocal, vox, voice, sing, choir, chorus, a cappella | Voice |
| drum, percussion, kick, snare, hi-hat, cymbal, tom | Drums |
| bass | Bass |
| lead, solo, melody, sax, flute, violin, trumpet, whistle, harmonica | Melody |
| anything else | Chords (no pitch correction, which is the safe choice) |

### Recording

- The replaced track is left out of what I hear (**GUIDE** knob, 0% by default).
- Record from the playhead. Turn off the echo cancellation, noise suppression and automatic gain of the browser.
  Record sample accurately with an AudioWorklet.
- **Test microphone**: asks for permission, shows the level and the note it hears, and explains a blocked or missing microphone.
- **Count-in** (on by default): three beeps and a countdown; partway into a song the music starts 3 s earlier.
  Keep 0.5 s before the start, for someone who begins early.
- **Hear myself**: my voice with reverb in the headphones only.
- A live pitch line (white) over the notes of the track, with "on the note" (within 30 cents), "flat" or "sharp". Octaves do not matter.
- **MIC DELAY** (0 to 800 ms, default 60), and a button that sets it by playing five chirps and listening. It changes
  nothing unless at least four are found and agree.

### Corrections, applied to the recorded take in this order

1. **TIMING** (default 100%): move whole phrases later if I was early, earlier if I was late, at most 1 s. Cut long phrases
   into parts of 6 s or less. For drums, move each hit to the nearest hit of the track, at most 0.25 s.
2. **TUNE** (default 100%): move my pitch towards the track, in my own octave. Detect pitch with YIN, shift with TD-PSOLA.
   Ranges: voice 70–1000 Hz, melody 70–2000 Hz, bass 30–400 Hz. Hidden for chords and drums.
3. **LOUD** (default 70%): move my volume towards the track, at most 18 dB, without turning up the noise between phrases.
4. **HARMONIZE** (default 0%): blend of my take and the original track.

Also **MY VOICE** (volume) and **REVERB** (default 20%). The knobs can be changed at any time after singing.

### After a take

- Compare **Original**, **My raw take** and **Tuned**.
- **Re-sing line**: record only the line at the playhead (at most 8 s), after a count-in; it stops by itself. Stopped
  early, the old line is kept. **Undo re-sing** brings it back. Chords and drums have 8 s sections in place of lines.
- **Delete take**. The latest take of each song is saved in the browser with its key, speed, track and type.
- Export WAV, all starting at the start of the song: my recording (dry), the adjusted vocal or part, and the full song mix.

### Key and speed

- **Key** (6 semitones either way) and **Speed** (50–150%) change the whole song before singing. Drums keep their key.
  A take belongs to its key and speed, so ask before deleting it on a change. Process several tracks at once (at most 4).

### How to work

- Build one feature at a time, commit each separately, and let me test by hand before the next one.
- Test in a real browser with a simulated microphone, and say what was not tested.

---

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
