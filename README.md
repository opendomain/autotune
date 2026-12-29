# Sing-Along Autotune

Replace the vocal of a multitrack song with your own voice. Plain JavaScript (ES modules), no build step,
one included library. A companion to [Mixer](https://github.com/opendomain/mixer).

Live at https://opendomain.github.io/autotune/

## Run

Serve the folder over http(s); `file://` will not work, and the microphone needs https or localhost.

    python3 -m http.server 3000

Open http://localhost:3000. Use **Add song…** for your own songs, or add them under `audio/` and list them in `songs.json`.

## Hosting on GitHub Pages

Pages serves the root of the `main` branch, so every push to `main` redeploys the site
(**Settings → Pages → Deploy from a branch → `main` / `(root)`**). URLs are relative, because the site runs from a subpath.

## Use

1. Open a song. Tracks named like a vocal are on top and highlighted. Pick the one you replace in the **Track** menu, or press **Replace** on its row. Its type is guessed from its name; a type you choose is remembered in your browser.
2. Press **Test microphone** to allow the microphone and check that it hears you.
3. Put on headphones, click a waveform to choose where to start, and press **Record**. Press it again to finish.
4. Turn the knobs and compare **Original**, **My raw take** and **Tuned**.
5. Export your recording, the adjusted vocal or the full song mix as WAV. All start at the start of the song.

With **Count-in** on, three beeps and a countdown come before the take. Partway into a song, the music starts
3 seconds before the playhead.

While you record, the pitch graph draws your voice in white over the notes of the vocal track, and says when
you are flat or sharp. Octaves do not matter.

After a take, **Re-sing line** records only the line at the playhead (shaded in the graph), after a count-in, and
stops by itself. **Undo re-sing** brings back the line from before.

**Key** (6 semitones either way) and **Speed** (50 to 150%) change the whole song before you sing, so that it
fits your voice. Drums keep their key. A take belongs to the key and speed it was sung in.

Any track can be replaced, also an instrument. **Track type** is guessed from its name and can be changed:

| Type | What is different |
|---|---|
| Voice | All corrections |
| Melody | All corrections, pitches up to 2000 Hz |
| Bass | All corrections, pitches from 30 to 400 Hz |
| Chords | No TUNE or pitch graph; sections of 8 s are recorded again instead of lines |
| Drums | As Chords, and TIMING moves every hit to the nearest one of the track (at most 0.25 s) |

| Knob | What it does |
|---|---|
| TUNE | Moves your pitch towards the vocal track, in your own octave |
| LOUD | Moves your volume towards the vocal track (at most 18 dB) |
| TIMING | Moves your phrases later if you were early and earlier if you were late (at most 1 s) |
| HARMONIZE | Blend of your voice (0%) and the original vocal (100%) |
| MY VOICE | Volume of your voice in the mix |
| REVERB | Room echo on your voice, also in Hear myself. The My recording export stays dry |
| GUIDE | Original vocal in your ears while recording, 0% by default |
| MIC DELAY | Delay of microphone and speakers, which is taken off your recording |

**Set mic delay automatically** plays five chirps and listens for them. Use speakers, or take your headphones off
and hold one to the microphone. Do it again when you change headphones or microphone.

The four corrections work on the recorded take, not live. **Hear myself** gives you your voice without them.

## Limits

- The vocal track should be one clean voice. Harmonies and heavy reverb confuse the pitch detection.
- Timing moves whole phrases (long ones are cut into parts of 6 s or less). It does not stretch single syllables.
- The latest take of each song is saved in this browser, with its key, speed and vocal track. It is not uploaded.
  A new take replaces it, and Undo re-sing does not survive a reload.

[PROMPT.md](PROMPT.md) has the prompt that describes the app, and each step and decision. It is updated with every change.

## Layout

| File | Purpose |
|---|---|
| js/dsp.js | Pitch detection, timing, pitch shifting (TD-PSOLA), loudness |
| js/dsp-worker.js | Runs dsp.js off the main thread |
| js/keyspeed.js, js/vendor/ | Key and speed, with Signalsmith Stretch |
| js/engine.js | Playback, microphone and rendering |
| js/recorder-worklet.js | Records the microphone, sample accurate |
| js/app.js | UI |
| js/knob.js, wav.js, drop.js | Unchanged from Mixer |

Tests: `node --test test/dsp.test.js`

## Credits

"[Free Music and Free Beer](https://ccmixter.org/files/admiralbob77/38104)" by Admiral Bob feat. SackJo22,
© 2012, licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
The stems in `audio/free-music-and-free-beer/` are the original files, renamed only.

"[A Spatial Voyage From A To B](https://ccmixter.org/files/Kamihamiha/39405)" by Kamihamiha, © 2012,
a remix of "[Spatial voyage from A to B](https://ccmixter.org/files/hansatom/35912)" by Hans Atom, © 2012.
Both are licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
The stems in `audio/a-spatial-voyage-from-a-to-b/` are the original files, renamed only.

[Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) 1.3.2 by Geraint Luff / Signalsmith Audio Ltd.,
[MIT License](js/vendor/signalsmith-stretch.LICENSE.txt).
