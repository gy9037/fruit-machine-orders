// Deterministic public technical tones. No recording, TTS, network or external inputs.
// Run: node assets/audio-fixtures/generate.mjs
import { writeFileSync } from 'node:fs';

const rate = 48000;
for (const [name, seconds, hz] of [['technical-bed', 2, 180], ['technical-cue', 1, 540]]) {
  const frames = rate * seconds;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const envelope = Math.min(1, i / (rate * 0.02), (frames - 1 - i) / (rate * 0.02));
    wav.writeInt16LE(Math.round(32767 * 0.18 * envelope * Math.sin(2 * Math.PI * hz * i / rate)), 44 + i * 2);
  }
  writeFileSync(new URL(`${name}.wav`, import.meta.url), wav);
}
