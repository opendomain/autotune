# Storage and project files

## IndexedDB

| Database | Store | Key | Content |
|---|---|---|---|
| autotune | songs | id | Songs you added, with their audio |
| autotune-projects | projects | song id | `{ current, previous }` revisions of a project |
| autotune-recordings | takes | take id | `samples` (Float32), sampleRate, start, key, speed, guide, kind, name |
| autotune-chunks | chunks | id | Pieces of a recording that is not finished |
| autotune-takes | takes | song id | Version 1 takes; read once, never written |

A project (version 2) holds: take ids, `comp` (regions `{take, from, to, move, gain}` per part, key and speed, in source
song seconds), note edits, lyrics and offset, scores (last 200) and settings. The previous revision is kept, but the
app has no button to restore it.

localStorage holds only conveniences (knobs, view, track types, calibration). Cache Storage holds the app shell and saved songs.

## Project ZIP

`manifest.json` (format `sing-along-project`, version 1), `tracks/N.ext` and `takes/N.f32`. Each file has its size and
SHA-256. Import refuses unknown or unsafe paths, duplicates, damaged or missing files, more than 300 entries or 1.5 GB.
It always makes a new local song. Every file the manifest names must be in the ZIP.

## Migration from version 1

On first opening a song, its single old take becomes "Take 1" (id `legacy-<song id>`), placed with the saved mic delay.
Running it again changes nothing. The old database is not deleted. The old HARMONIZE value becomes BLEND; HARMONY starts at 0.
There is no migration back: version 1 code still reads the old take, but not takes made in version 2.
