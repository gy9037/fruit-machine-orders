// Test-only decoder for supplied 8-bit RGBA non-interlaced CONTACT images.
// Reads original alpha without changing the private artwork or adding dependencies.
import { inflateSync } from 'node:zlib';

export function rgbaPngAlpha(input: Buffer): { width: number; height: number; alpha: Uint8Array } {
  if (!input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw Error('Not PNG');
  const width = input.readUInt32BE(16), height = input.readUInt32BE(20);
  if (input[24] !== 8 || input[25] !== 6 || input[28] !== 0) throw Error('Expected non-interlaced RGBA8');
  const chunks: Buffer[] = [];
  for (let offset = 8; offset + 12 <= input.length;) {
    const size = input.readUInt32BE(offset), kind = input.toString('ascii', offset + 4, offset + 8);
    if (offset + size + 12 > input.length) throw Error('Truncated PNG');
    if (kind === 'IDAT') chunks.push(input.subarray(offset + 8, offset + 8 + size));
    offset += size + 12;
  }
  const packed = inflateSync(Buffer.concat(chunks)), stride = width * 4;
  if (packed.length !== (stride + 1) * height) throw Error('Unexpected PNG scanline size');
  const alpha = new Uint8Array(width * height);
  let previous = new Uint8Array(stride), offset = 0;
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
    return da <= db && da <= dc ? a : db <= dc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = packed[offset++]!;
    if (filter > 4) throw Error('Invalid PNG filter');
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? row[x - 4]! : 0, up = previous[x]!, corner = x >= 4 ? previous[x - 4]! : 0;
      const prediction = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth(left, up, corner);
      row[x] = (packed[offset++]! + prediction) & 255;
    }
    for (let x = 0; x < width; x++) alpha[y * width + x] = row[x * 4 + 3]!;
    previous = row;
  }
  return { width, height, alpha };
}
