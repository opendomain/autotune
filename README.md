# Sing-Along Autotune

Replace one part of a multitrack song with your own singing or playing, then tune, edit, score and export it.
Plain JavaScript (ES modules), no build step, nothing uploaded. A companion to [Mixer](https://github.com/opendomain/mixer).

Live at https://opendomain.github.io/autotune/ (the `main` branch).

## Run

    python3 -m http.server 3000

Open http://localhost:3000. `file://` does not work, and the microphone needs https or localhost.

## Test

    node --test test/*.test.js          # needs Node 20 or later
    node scripts/make-fixtures.mjs      # synthetic test audio in fixtures/

## Documents

| File | What is in it |
|---|---|
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | How to use the app |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Files, threads and signal flow |
| [docs/STORAGE.md](docs/STORAGE.md) | What is stored, the project ZIP, migration |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Publishing and offline use |
| [docs/VERIFICATION.md](docs/VERIFICATION.md) | What passed, what is missing, what is untested |
| [docs/NOTICES.md](docs/NOTICES.md) | Dependencies, copied code and song credits |
| [docs/example-songs.json](docs/example-songs.json) | How to add songs to the site |
| [CHANGELOG.md](CHANGELOG.md) | What changed |
| [PROMPT.md](PROMPT.md) | The build prompt, its requirements and the decision log |

## Not included

Local lyric transcription, vocal/instrument separation and live pitch-corrected monitoring are not built.
See [docs/VERIFICATION.md](docs/VERIFICATION.md) for the full list.
