import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { checkGuestStoolSource } from '../scripts/guest-stool-source';

it('#221 rejects stale private geometry before building, leaves public source builds available', () => {
  const root = mkdtempSync(join(tmpdir(), 'fmo-stool-'));
  try {
    expect(() => checkGuestStoolSource(root)).not.toThrow();
    const geometry = join(root, 'assets/plan-art/local-r25/h5/guest-stool-occlusion.json');
    const source = join(root, 'assets/plan-art/local-r25/stool161/STOOL-REGISTERED.png');
    mkdirSync(dirname(geometry), { recursive: true }); mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, 'synthetic original');
    writeFileSync(geometry, JSON.stringify({ sourceSha256: createHash('sha256').update('synthetic original').digest('hex') }));
    expect(() => checkGuestStoolSource(root)).not.toThrow();
    writeFileSync(source, 'synthetic replacement');
    expect(() => checkGuestStoolSource(root)).toThrow('does not match');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
