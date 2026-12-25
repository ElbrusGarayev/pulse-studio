# PULSE Studio

*Your sound. Your frequency.*

A local-first music workstation for macOS. No account, no cloud, no telemetry.

**Current state: Phase 2.** You can make a track from scratch (drum machine, piano roll, synths, effects),
use your own samples, start from three templates, and arrange, mix and export audio. There is no stem
separation, BPM/key analysis, automation, mastering or AI yet. See [docs/STATUS.md](docs/STATUS.md).

![PULSE Studio playing the Dark Melodic Techno template](docs/screenshot.png)

## Install
Download the `.dmg` from the [latest release](https://github.com/ElbrusGarayev/pulse-studio/releases/latest)
(Apple Silicon only) and drag the app to Applications. It is not signed with an Apple Developer ID and not
notarized, so macOS blocks it the first time. If you trust it, open System Settings › Privacy & Security and
click **Open Anyway**.

## Requirements to build
Node 22.12 or newer. macOS (developed and tested on Apple Silicon).

## Commands
| Task | Command |
|---|---|
| Install dependencies | `npm install` |
| Run in development | `npm run dev` |
| Build and run | `npm start` |
| Type check | `npm run typecheck` |
| Unit tests | `npm test` |
| End-to-end tests (drives the real app, muted) | `npm run test:e2e` |
| Performance benchmark (needs about 1.5 GB of temporary space) | `npm run bench` |
| Package for Apple Silicon | `npm run package` |
| Package for Intel (not tested) | `npm run package:x64` |

There is no audio processing service to start yet; it arrives with stem separation and analysis (Phase 3).

The packaged app is `release/mac-arm64/PULSE Studio.app` (and a `.dmg` beside it). It has
only an ad-hoc signature, so macOS blocks a downloaded copy the first time (see Install).

## Using it
- **From scratch**: *+ Drums* adds a drum machine with a starting beat, *+ Synth* an instrument. Double-click
  a drum or synth track to add a pattern; double-click a clip to edit it.
- **Drums**: click a step (Shift for accent), right-click for velocity, probability, microtiming, ratchet, flam.
- **Notes**: click to add, drag to move or resize, right-click to delete, Shift-drag to box-select.
- **Patterns**: the Patterns tab has ready-made patterns filed by category (Kick, Clap & snare, Hi-hats,
  Percussion, Full beats, Bass, Acid, Melody, Arp, Chords, Pads). A single drum part goes on a track of
  its own, so parts play together. Press ▶ to listen, **+** to add, or
  drag one onto a track. *Save to library* (piano roll or drum sequencer) keeps your own pattern for every
  project. A melody moves to the project's key; dragging a pattern under *In this project* reuses the same
  pattern, so editing it changes every clip that uses it.
- **Templates**: the Projects tab, *New from template*.
- **Import**: the Audio tab, or drop files on the timeline. WAV, MP3, FLAC, AIFF, M4A, AAC, OGG.
- **Line a song up with the grid**: type its BPM in the transport bar first.
- **Move / trim / fade**: drag a clip's middle, its edges, or the small squares on a selected clip. Hold ⌥ to ignore the grid.
- **Range edits**: drag along the top of the ruler to set the range (the loop brace). *Cut out* removes it and closes the gap (e.g. an unwanted intro), *Duplicate* repeats it (e.g. a longer climax), *Insert* adds silence.
- **Export**: whole arrangement, loop range or one track; WAV 16/24/32-float at 44.1, 48 or 96 kHz.

| Shortcut | Action |
|---|---|
| Space / Home | Play-pause / Stop |
| ⌘N ⌘O ⌘S ⇧⌘S | New, Open, Save, Save As |
| ⌘I ⇧⌘E | Import, Export |
| ⌘Z ⇧⌘Z | Undo, Redo |
| ⌘X ⌘C ⌘V ⌘D | Cut, Copy, Paste, Duplicate |
| ⌘E ⌘A ⌘L | Split at playhead, Select all, Loop on/off |
| Delete, arrows | Delete; nudge selection or move playhead |
| ⌘ + scroll | Zoom |

## Your files
A project is a folder ending in `.pulse` (default location `~/Documents/PULSE Studio`). Imported audio is
copied into it; originals are only read. Edits autosave about a second after you make them, and are offered
for recovery after a crash. Unsaved new projects live in `~/Library/Application Support/PULSE Studio/Untitled`.

## Documentation
[Architecture decision](docs/01-architecture-decision-record.md) ·
[Plan and backlog](docs/02-plan-and-backlog.md) ·
[Dependencies and licences](docs/03-dependencies-and-licenses.md) ·
[Architecture and audio engine](docs/04-architecture-and-audio-engine.md) ·
[Project file format](docs/05-project-format.md) ·
[Status, limitations, benchmarks](docs/STATUS.md)
