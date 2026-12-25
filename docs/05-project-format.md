# Project format (schema 2)

```
Name.pulse/
  project.json     the saved project
  autosave.json    present only while there are unsaved changes
  audio/           copies of imported files, named by content hash
  snapshots/       manual-*.json and up to 20 auto-*.json (made before each save)
```
Writes are atomic (temporary file, fsync, rename). Copy the whole folder to move a project.

`project.json`: `schemaVersion, id, name, artist, bpm, key, timeSignature{num,den}, sampleRate, masterVolumeDb,
assets[], tracks[], patterns[], masterEffects[], markers[], loop{enabled,start,end}, exports[]`.

- asset: `id, file, name, duration, sampleRate (as decoded), channels`
- track: `id, kind (audio|drum|synth), name, color, volumeDb, pan, mute, solo, height, clips[], effects[]`,
  plus `channels[]` on drum tracks and `synth` (the full parameter set) on synth tracks
- clip: `id, name, start, offset, duration, gainDb, fadeIn, fadeOut` and exactly one of `assetId` or `patternId`
- drum pattern: `id, type:"drum", name, length (16th steps), swing, lanes{channelId:{steps[],length}}`;
  a step is `null` or `{v (velocity), p (probability), m (microtiming), r (ratchet), flam}`
- note pattern: `id, type:"notes", name, length (beats), notes[{id,start,length,pitch,velocity,slide}]`
- effect: `id, type, bypass, mix, params{}`

Outside the project, shared by all projects, in the app's data folder: `library/index.json` with
`library/files/` (the sample library) and `presets.json` (your synth presets) and `patterns.json` (your saved patterns). Sounds and patterns used by a project are
copied into it, so a project never depends on the library.

Schema 1 projects open unchanged and are saved as schema 2.

Times are seconds, rounded to project samples. `volumeDb <= -90` means silent. BPM counts quarter notes.

Migrations are keyed by source version in `packages/project-model/src/schema.ts`; files from a newer
schema are refused rather than altered.
