# Phased plan and backlog

Each phase ends with its tests passing in the real app before the next starts.

| Phase | Content |
|---|---|
| 1 | Desktop shell, project persistence, audio import, multitrack timeline, synced playback, waveforms, move/split/trim, loop, mixer basics, undo/redo, WAV export |
| 2 | Sequencer, piano roll, MIDI scheduling, synths, sample library, templates, basic effects |
| 3 | Python service, BPM/key/beat analysis, warping, Demucs stems, automation, groups/returns, sidechain |
| 4 | Generators (acid, groove, rumble, build/drop), command-based assistant, mastering |
| 5 | Native engine, recording, MIDI hardware, plugin hosting |

## Prioritized backlog (next first)
1. Listen through the instruments, effects and templates and correct what sounds wrong.
2. Limiter on the master, with true-peak and LUFS meters.
3. BPM and first-downbeat detection, so imported songs line up with the grid.
4. Automation lanes (filter sweeps, volume rides).
5. Synthesis in a worker: faster export, no UI hitches.
6. Sidechain ducking; group and return tracks.
7. Time-stretch (tempo change without pitch change); licence review for Rubber Band first.
8. Stem separation service with explicit model-download consent.
9. Streaming decode for large sessions; MP3/FLAC export; portable project package.
