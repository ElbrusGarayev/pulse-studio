import { SCHEMA_VERSION, type Project, type Track } from './types.ts';

export const newId = () => globalThis.crypto.randomUUID();
export const TRACK_COLORS = ['#A5EC83', '#6FC3DF', '#E7B45D', '#C792EA', '#F07F9B', '#7FD8BE', '#8FA8FF', '#E8915B'];

export function createTrack(index: number, name = `Audio ${index + 1}`): Track {
  return { id: newId(), name, color: TRACK_COLORS[index % TRACK_COLORS.length], volumeDb: 0, pan: 0, mute: false, solo: false, height: 84, clips: [], kind: 'audio', effects: [] };
}

export function createProject(name = 'Untitled'): Project {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId(),
    name,
    artist: '',
    bpm: 128,
    key: 'F minor',
    timeSignature: { num: 4, den: 4 },
    sampleRate: 48000,
    masterVolumeDb: 0,
    masterEffects: [],
    assets: [],
    patterns: [],
    tracks: [createTrack(0), createTrack(1)],
    markers: [],
    loop: { enabled: false, start: 0, end: 7.5 },
    exports: [],
  };
}
