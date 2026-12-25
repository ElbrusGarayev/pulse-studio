/** Standard MIDI files (format 0 and 1), note events only. Times are in quarter-note beats. */
import type { Note } from '../../project-model/src/index.ts';
import { note } from './theory.ts';

const PPQ = 480;

export function writeMidi(notes: Note[], bpm: number): Uint8Array {
  const events: { tick: number; order: number; bytes: number[] }[] = [];
  const tempo = Math.round(60_000_000 / bpm);
  events.push({ tick: 0, order: 0, bytes: [0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] });
  for (const n of notes) {
    const on = Math.round(n.start * PPQ);
    events.push({ tick: on, order: 2, bytes: [0x90, n.pitch, Math.max(1, Math.round(n.velocity * 127))] });
    events.push({ tick: Math.max(on + 1, Math.round((n.start + n.length) * PPQ)), order: 1, bytes: [0x80, n.pitch, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const track: number[] = [];
  let last = 0;
  const varLen = (v: number) => {
    const out = [v & 127];
    while ((v >>= 7)) out.unshift((v & 127) | 128);
    return out;
  };
  for (const e of events) { track.push(...varLen(e.tick - last), ...e.bytes); last = e.tick; }
  track.push(0, 0xff, 0x2f, 0);
  const u32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, PPQ >> 8, PPQ & 255, 0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track]);
}

export function readMidi(data: Uint8Array): Note[] {
  const fail = () => { throw new Error('Not a readable MIDI file'); };
  let at = 0;
  const byte = () => (at < data.length ? data[at++] : fail()) as number;
  const word = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + byte(); return v; };
  if (word(4) !== 0x4d546864) fail();
  const headerLength = word(4);
  word(2);
  const tracks = word(2), division = word(2);
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported');
  at = 8 + headerLength;
  const notes: Note[] = [];
  for (let t = 0; t < tracks && at + 8 <= data.length; t++) {
    const id = word(4), length = word(4), end = at + length;
    if (id !== 0x4d54726b) { at = end; continue; }
    const open = new Map<number, { tick: number; velocity: number }[]>();
    let tick = 0, status = 0;
    const varLen = () => { let v = 0, b = 0; do { b = byte(); v = v * 128 + (b & 127); } while (b & 128); return v; };
    // `at += varLen()` would read `at` before varLen advances it.
    const skip = () => { const n = varLen(); at += n; };
    while (at < end) {
      tick += varLen();
      let b = byte();
      if (b === 0xff) { byte(); skip(); continue; }
      if (b === 0xf0 || b === 0xf7) { skip(); continue; }
      if (b & 128) { status = b; b = byte(); } else if (!status) fail();
      const type = status & 0xf0, key = ((status & 15) << 8) | b;
      if (type === 0xc0 || type === 0xd0) continue;
      const value = byte();
      if (type === 0x90 && value > 0) open.set(key, [...(open.get(key) ?? []), { tick, velocity: value / 127 }]);
      else if (type === 0x80 || type === 0x90) {
        const on = open.get(key)?.shift();
        if (on) notes.push(note(on.tick / division, Math.max(1 / 64, (tick - on.tick) / division), b, on.velocity));
      }
    }
    at = end;
  }
  return notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}
