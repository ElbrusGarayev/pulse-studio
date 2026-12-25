# Architecture and audio engine

## Processes
```
main (Node)          windows, menu, dialogs, project folders          apps/desktop
  └─ preload         fixed, typed API (ipc-types.ts)
renderer (sandboxed) React UI, Zustand store, audio engine            apps/studio-ui
  └─ workers         scheduler wake-up, waveform peaks, WAV encoding
```

## State
- **Project** (`project-model`): the only persistent data; immutable.
- **Edits** (`command-engine`): `applyCommand(project, command)`; history keeps up to 300 versions.
- **UI state**: selection, zoom, panels (Zustand). Never saved into the project.
- **Audio state**: owned by `AudioEngine`; receives each new project through `update()`.
- Playhead, clocks and meters draw from one animation-frame loop, bypassing React.

## Signal path
`clip source → clip gain/fades → [engine's per-run track bus] → track input (stereo) → fader → panner → master → output`

Mute and solo are fader values. Centre pan and 0 dB are exactly unity. The metronome joins after the master,
so it is never exported.

## Scheduling
`scheduleRange(ctx, project, buffers, from, to, at, output)` is used by both playback and export.
Realtime playback schedules 1.5 s ahead on `AudioContext.currentTime`; loop passes are queued as
consecutive ranges, so the wrap is sample-accurate. A worker timer only wakes the scheduler.
An edit to clips or the loop during playback fades the old voices out over 8 ms and reschedules.

## Export
`renderProject` runs an `OfflineAudioContext`, using suspend points for progress and cancellation; a worker
encodes the WAV (deterministic TPDF dither). If the export rate differs from the project rate, source files are
decoded again at the export rate.

## Decoding
PCM WAV and AIFF are read by in-repo parsers (symmetric integer scaling, so round trips are exact).
Other formats, and anything needing resampling, use Chromium's `decodeAudioData`.

## Security
Sandbox, context isolation, no Node in the renderer, CSP, navigation and new windows blocked, permissions denied.
IPC checks the sender; projects are validated on every read and write; audio is read only by validated file name
from the open project; export paths come from a native dialog and are referred to by a one-time token.
There is no local network service, so nothing listens on a port (the dev server binds 127.0.0.1).

## Instruments, patterns and effects (Phase 2)
- Drum and synth sounds are computed in TypeScript (`packages/instruments`) into buffers, cached by their
  full settings, and played like any sample. Playback and export therefore use identical audio.
- `packages/sequencer/src/events.ts` turns pattern clips into timed hits for any time window. Probability is
  drawn from a hash of pattern, channel and step, so it repeats exactly.
- Audio clips are scheduled per loop pass; pattern hits are scheduled 1.5 s ahead (and in 2 s windows during
  export). Editing a pattern replaces only the hits that have not sounded.
- Effects (`packages/audio-engine/src/effects-graph.ts`) sit before each track fader and before the master
  fader, and are updated in place so tails survive parameter changes.

