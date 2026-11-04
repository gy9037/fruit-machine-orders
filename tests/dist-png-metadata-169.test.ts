import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { externalRefs } from '../scripts/check-dist-lib.mjs';

// Public synthetic 1×1 RGBA PNG. This is not private artwork or a signed credential.
const URL = 'https://example.invalid/credential';
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function crc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) {
    c ^= byte;
    for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array = Buffer.alloc(0)): Buffer {
  const typed = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); checksum.writeUInt32BE(crc(typed));
  return Buffer.concat([size, typed, checksum]);
}
const header = Buffer.from([0,0,0,1,0,0,0,1,8,6,0,0,0]);
// A JUMBF container with the C2PA content-type description and a public test payload.
function box(type: string, payload: Buffer): Buffer {
  const size = Buffer.alloc(4); size.writeUInt32BE(payload.length + 8);
  return Buffer.concat([size, Buffer.from(type), payload]);
}
const metadata = box('jumb', Buffer.concat([
  box('jumd', Buffer.concat([Buffer.from('6332706100110010800000aa00389b71', 'hex'), Buffer.from([3]), Buffer.from('c2pa\0')])),
  box('json', Buffer.from(JSON.stringify({ source: URL }))),
]));
const idat = deflateSync(Buffer.from([0,0,0,0,255]));
const png = () => Buffer.concat([signature, chunk('IHDR', header), chunk('caBX', metadata), chunk('IDAT', idat), chunk('IEND')]);
const withChunks = (...chunks: Buffer[]) => Buffer.concat([signature, ...chunks]);
const h = () => chunk('IHDR', header), m = () => chunk('caBX', metadata), d = () => chunk('IDAT', idat), e = () => chunk('IEND');
function headerWith(index: number, value: number) { const b = Buffer.from(header); b[index] = value; return chunk('IHDR', b); }
const retainsUrl = (bytes: Buffer, file = 'a.png') => expect(externalRefs(file, bytes).some(s => s.startsWith(URL))).toBe(true);

function runChecker(image: Buffer, args: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'fmo-dist169-'));
  try {
    mkdirSync(join(dir, 'dist'));
    writeFileSync(join(dir, 'dist/index.html'), '<!doctype html><img src="local.png">');
    writeFileSync(join(dir, 'dist/local.png'), image);
    return spawnSync(process.execPath, [resolve('scripts/check-dist.mjs'), ...args], { cwd: dir, encoding: 'utf8' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe('#169 PNG metadata at the actual checker entrypoint', () => {
  it('does not mistake a valid PNG caBX URL for a runtime dependency', () => {
    const result = runChecker(png());
    expect(result.status, result.stdout + result.stderr).toBe(0);
  });
  it('uses a known PNG IHDR CRC and does not mutate caller bytes', () => {
    expect(h().readUInt32BE(21)).toBe(0x1f15c489);
    const bytes = png(), before = Buffer.from(bytes);
    expect(externalRefs('a.png', bytes)).toEqual([]);
    expect(bytes).toEqual(before);
    // A lossy UTF-8 string cannot prove the PNG byte structure and gets no exception.
    expect(externalRefs('a.png', bytes.toString('utf8'))).toContain(URL);
  });
  it('supports RGB and consecutive split IDAT in its documented subset', () => {
    const rgbHeader = Buffer.from(header); rgbHeader[9] = 2;
    const compressed = deflateSync(Buffer.from([0, 12, 34, 56]));
    expect(externalRefs('a.PNG', withChunks(chunk('IHDR', rgbHeader), m(), chunk('IDAT', compressed.subarray(0, 3)), chunk('IDAT', compressed.subarray(3)), e()))).toEqual([]);
  });
  it('exempts caBX URL A but still rejects distinct literal IDAT URL B in an eligible valid PNG', () => {
    const otherUrl = 'https://example.invalid/pixel-bytes';
    const wideHeader = Buffer.from(header); wideHeader.writeUInt32BE(32);
    const scanline = Buffer.alloc(1 + 32 * 4, 32); scanline[0] = 0;
    Buffer.from(otherUrl).copy(scanline, 1);
    const stored = deflateSync(scanline, { level: 0 });
    expect(stored.includes(Buffer.from(otherUrl))).toBe(true);
    const image = withChunks(chunk('IHDR', wideHeader), m(), chunk('IDAT', stored), e());
    // A disappears only on the validated exception path, while B remains outside its byte range.
    expect(externalRefs('a.png', image)).toEqual([otherUrl]);
    const result = runChecker(image);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(otherUrl);
    expect(result.stderr).not.toContain(URL);
  });
  it.each([
    ['javascript', 'a.js', `fetch("${URL}")`],
    ['css', 'a.css', `p{background:url("${URL}")}`],
    ['svg', 'a.svg', `<svg><image href="${URL}"/></svg>`],
    ['html', 'a.html', `<img src="${URL}">`],
    ['json', 'a.json', JSON.stringify({source:URL})],
    ['unknown', 'a.bin', URL],
    ['disguised PNG', 'a.png', `fetch("${URL}")`],
  ])('keeps %s URLs detectable for bytes and strings', (_name, file, text) => {
    expect(externalRefs(file!, text!)).toContain(URL);
    expect(externalRefs(file!, Buffer.from(text!))).toContain(URL);
  });
  it.each(['a.js', 'a.json', 'a.svg', 'a.bin'])('does not exempt PNG-shaped bytes under %s', file => retainsUrl(png(), file));
  it('keeps all bytes outside caBX detectable', () => {
    retainsUrl(withChunks(h(), m(), chunk('tEXt', Buffer.from(URL)), d(), e()));
    retainsUrl(withChunks(h(), m(), chunk('IDAT', Buffer.concat([idat, Buffer.from(URL)])), e()));
    retainsUrl(Buffer.concat([png(), Buffer.from(`<script>fetch("${URL}")</script>`)]));
  });
  it.each([
    ['no signature', () => png().subarray(8)],
    ['truncated chunk header', () => png().subarray(0, -8)],
    ['truncated chunk data', () => withChunks(h(), m(), d().subarray(0, 10))],
    ['truncated CRC', () => png().subarray(0, -1)],
    ['missing header', () => withChunks(m(), d(), e())],
    ['duplicate header', () => withChunks(h(), h(), m(), d(), e())],
    ['header after metadata', () => withChunks(m(), h(), d(), e())],
    ['missing IDAT', () => withChunks(h(), m(), e())],
    ['missing IEND', () => withChunks(h(), m(), d())],
    ['IEND not empty', () => withChunks(h(), m(), d(), chunk('IEND', Buffer.from([0])))],
    ['duplicate IEND', () => Buffer.concat([png(), e()])],
    ['metadata after IDAT', () => withChunks(h(), d(), m(), e())],
    ['duplicate metadata', () => withChunks(h(), m(), m(), d(), e())],
    ['IDAT not contiguous', () => withChunks(h(), m(), d(), chunk('tEXt'), d(), e())],
    ['unsupported chunk', () => withChunks(h(), m(), chunk('fake'), d(), e())],
    ['empty image data', () => withChunks(h(), m(), chunk('IDAT'), e())],
    ['bad deflate', () => withChunks(h(), m(), chunk('IDAT', Buffer.from('not zlib')), e())],
    ['wrong decoded size', () => withChunks(h(), m(), chunk('IDAT', deflateSync(Buffer.from([0,1]))), e())],
    ['decoded output beyond size', () => withChunks(h(), m(), chunk('IDAT', deflateSync(Buffer.alloc(5000))), e())],
    ['invalid scanline filter', () => withChunks(h(), m(), chunk('IDAT', deflateSync(Buffer.from([5,0,0,0,0]))), e())],
    ['trailing compressed stream', () => withChunks(h(), m(), chunk('IDAT', Buffer.concat([idat,idat])), e())],
    ['zero width', () => withChunks(headerWith(3,0), m(), d(), e())],
    ['unsupported bit depth', () => withChunks(headerWith(8,16), m(), d(), e())],
    ['unsupported color', () => withChunks(headerWith(9,3), m(), d(), e())],
    ['wrong compression', () => withChunks(headerWith(10,1), m(), d(), e())],
    ['wrong filter method', () => withChunks(headerWith(11,1), m(), d(), e())],
    ['interlaced subset fallback', () => withChunks(headerWith(12,1), m(), d(), e())],
  ] as const)('falls back to raw scanning for %s', (_name, build) => {
    retainsUrl(build());
  });
  it('does not trust CRC errors, overlarge lengths, high-bit type aliases or unsafe dimensions', () => {
    for (const index of [29, 33 + m().length - 1, png().length - 1]) {
      const bytes = png(); bytes[index] = bytes[index]! ^ 1; retainsUrl(bytes);
    }
    const huge = png(); huge.writeUInt32BE(0xffffffff,33); retainsUrl(huge);
    const alias = m(); alias[4] = alias[4]! | 128;
    alias.writeUInt32BE(crc(alias.subarray(4,-4)), alias.length-4);
    retainsUrl(withChunks(h(), alias, d(), e()));
    for (const dimensions of [[4096,8192],[0x7fffffff,0x7fffffff]]) {
      const large = Buffer.from(header); large.writeUInt32BE(dimensions[0]!); large.writeUInt32BE(dimensions[1]!,4);
      retainsUrl(withChunks(chunk('IHDR',large),m(),d(),e()));
    }
  });
  it('rejects malformed/trailing content at the real CLI, not just the helper', () => {
    const result = runChecker(Buffer.concat([png(), Buffer.from(`\n${URL}`)]));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(URL);
  });
  it('accepts only the optional --dir path argument, keeping dist as default', () => {
    expect(runChecker(png(), ['--dir','dist']).status).toBe(0);
    for (const args of [['--dir'], ['--unknown','dist'], ['--dir',''], ['--dir','--other'], ['--dir','dist','extra']]) {
      const result = runChecker(png(), args);
      expect(result.status).toBe(1); expect(result.stderr).toContain('Usage:');
    }
    const missing = runChecker(png(), ['--dir','absent']);
    expect(missing.status).toBe(1); expect(missing.stderr).toContain('不存在');
  });
});
