# Development status (2026-12-13, Phase 2 plus the pattern library)

## Fully implemented and tested in the running app
- Desktop shell; development mode; packaged arm64 app (smoke test: import, export, drum and synth tracks)
- Save, reopen (audio, patterns, instruments, effects), autosave, crash recovery
- Audio import: WAV, FLAC, AIFF, M4A, AAC; damaged-file error
- Multitrack timeline: move, trim, split, fades, range cut/duplicate, clipboard, undo/redo
- Playback, seek, stop, loop; live playback of patterns and effects matches the export to within one
  24-bit step, including when patterns are edited during playback
- Mixer; WAV export at 16/24/32-float, 96 kHz, cancel
- Drum sequencer: steps, rhythm presets, generate, humanize, lane length (polyrhythm), extra channels,
  make unique, mute, custom sample from the library
- Piano roll: add notes and chords, velocity, duplicate, arpeggiate, scale tools, generator, typing keyboard,
  MIDI export and import
- Synth factory presets; save and delete your own presets
- Effects (EQ, filter, compressor, saturator, delay, reverb) on tracks and master; add, reorder, bypass, remove
- Sample library: add, skip duplicates, tag, favorite, search, preview waveform, save a clip as a sample,
  drag to the timeline
- Three templates: build, render, levels checked, no silent bars
- Pattern library (Patterns tab): filed by category (your own are filed automatically), built-in melodies and beats, save your own from any track, add them to
  another track or project, delete; project patterns can be dragged onto a second track

## Implemented, not validated by an automated or manual test
- Pattern preview button (it runs without an error, but its sound was not checked); dragging built-in or
  saved patterns onto the timeline
- Step popover values other than probability (microtiming, ratchet, flam are unit-tested, not clicked)
- Kick designer and channel sliders, synth sliders, effect sliders (the DSP behind them is partly unit-tested)
- Dragging, resizing and box-selecting notes; quantize, humanize, transpose and slide buttons
- Add folder to the library, remove a sample, categories, BPM and key fields
- Import of MP3 and OGG
- Project features: open recent, Save As of a saved project, duplicate project, snapshots and restore
- Clip gain, normalize, crossfade, insert time, markers, track duplicate/reorder/delete, track-only export
- Intel build

**Nobody has listened to it.** Tests run muted and compare samples and levels. How the instruments, effects
and templates actually sound is unjudged.

## In progress
Nothing.

## Planned
Phases 3-5, see [the backlog](02-plan-and-backlog.md). Not present: limiter, automation, group/return tracks,
sidechain, recording, MIDI hardware, BPM/key/beat detection, time stretch and pitch, stem separation,
assistant, mastering, loudness (LUFS/true peak), MP3/FLAC/AIFF export, portable package, configurable
shortcuts, Python service.

Smaller gaps against the Phase 2 specification: the acid synth is sequenced in the piano roll (no separate acid
step sequencer); sample BPM and key are typed in, not detected; typed keyboard notes are heard, not recorded.

## Known limitations
- All audio is decoded into memory: about 23 MB per stereo minute at 48 kHz.
- Exporting a full template takes 20-65 s: instruments are synthesized on the main thread.
- A compressor delays its own track by 6 ms relative to tracks without one.
- Synth changes apply from the next note.
- Repeating an export can differ in the last bit where voices overlap (Chromium's summing order).
- Changing BPM moves pattern clips with the grid, but not audio.
- Projects run at 48 kHz. A 44.1 kHz source is resampled for playback.
- Meters show sample peak and RMS, not true peak or LUFS. There is no limiter.
- Editing audio clips while playing restarts voices with an 8 ms fade.
- The metronome follows the project tempo from time zero only.
- Latency is whatever the output device reports. No low-latency claim is made.
- Ad-hoc signature only: not signed with a Developer ID and not notarized.
- `npm audit` reports issues in build tooling only; none in bundled code.

## Phase 2 measurements
Apple M5 Pro, 24 GB. One run each.

| Template | Length | Export time | Peak | RMS |
|---|---|---|---|---|
| Dark Melodic Techno | 5:21 | 33 s | 0.79 | -16.9 dBFS |
| Euphoric State | 5:15 | 22 s | 0.51 | -14.4 dBFS |
| Beyond the Void | 6:27 | 65 s | 0.84 | -14.6 dBFS |

Playing the densest part of Beyond the Void: 120 fps, longest frame 62 ms, audio clock at 99.98% of wall time.

## Phase 1 benchmarks (audio stems; not repeated after Phase 2)
Apple M5 Pro, 24 GB, macOS 27.2. 16 distinct 7-minute stereo stems (about 1.3 GB of 16-bit WAV).
Raw numbers: [benchmark-latest.json](benchmark-latest.json). One run each; not a stress test.

| Measure | 16 tracks | 32 tracks (stems reused) |
|---|---|---|
| Import and decode | 4.1 s | — |
| UI frame rate while playing | 120 fps | 120 fps |
| Longest frame | 9.4 ms | 9.5 ms |
| 24-bit export of 7 min | 2.9 s | 4.9 s |

Memory: 0.5 GB idle, 3.7 GB with the 16 stems loaded. Heavy stem sessions will need streaming decode.
Audio dropouts were not measured in the benchmark.
