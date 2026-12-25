# ADR-001: PULSE Studio architecture

Status: accepted (Phase 1) · Date: 2026-12-12

## Target machine (inspected)
macOS 27.2.1, Apple M5 Pro (arm64), 15 cores, 24 GB RAM, ~587 GB free.
Node 22.23, npm 10.9, system Python 3.9.6, `uv` available, Xcode present. No system ffmpeg or Rubber Band.

## Decisions
1. **Electron + React + TypeScript + Vite**, renderer sandboxed, context isolation on, no Node in the renderer. All filesystem access goes through a small validated IPC surface.
2. **One graph builder for playback and export.** `packages/audio-engine` schedules a project onto any `BaseAudioContext`. Realtime playback uses `AudioContext`; export uses `OfflineAudioContext`. Parity follows from shared code and is tested.
3. **Audio clock is the only musical clock.** A worker timer only wakes the look-ahead scheduler; every event start is given in `AudioContext` time.
4. **Command-based editing.** `applyCommand(project, command)` is pure and returns a new immutable project; undo/redo is a stack of those values. The Phase 4 assistant will emit the same commands.
5. **Project = folder** (`Name.pulse/`): versioned `project.json`, copied source audio, snapshots. Originals are never modified.
6. **No Python service in Phase 1.** Chromium decodes WAV/MP3/FLAC/M4A/AAC/OGG; AIFF has a small in-repo parser. FastAPI, analysis and Demucs arrive in Phase 3, when there is real work for them. This also avoids bundling a GPL ffmpeg build.
7. **No SQLite yet.** There is no sample index or job history to store until Phases 2-3. Electron's built-in `node:sqlite` is the intended choice then.
8. **Modular monolith**: npm workspaces, packages consumed as TypeScript source. New packages are added when they have code, not as empty placeholders.

## Consequences
- Decoded audio lives in renderer memory (about 23 MB per stereo minute at 48 kHz). Fine for Phase 1 track counts; streaming is needed before large stem sessions.
- Web Audio limits plugin hosting and latency control; `audio-engine` is the seam for a future native engine.
- Clip positions are stored in seconds: Phase 1 audio is not warped, so a BPM change moves the grid, not the audio. MIDI clips (Phase 2) will be stored in beats.

## Repository layout
```
apps/desktop      Electron main, preload, project storage
apps/studio-ui    React renderer, workers
packages/project-model   types, validation, musical time
packages/command-engine  edit commands, history
packages/audio-engine    scheduling, realtime transport, offline render, WAV/AIFF, peaks
tests/            unit (Vitest), end-to-end (Playwright driving Electron)
docs/  scripts/
```
