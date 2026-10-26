import { describe, expect, it } from 'vitest';
import { openingCandidate } from '../src/ui/opening-candidate';
import { validateAudioManifest } from '../src/ui/prologue-audio';
import { assetUrl } from '../src/ui/assets';
import { renderPrologue } from '../src/ui/views/prologue';

// 同一源码在两个隔离装配目录执行。验证真实Vite glob进入消费者，不以清单条数代替接线。
describe('#39 isolated asset consumers', () => {
  it('public has no private assets; local candidate resolves image and VO consumers', () => {
    const candidate = import.meta.env.VITE_OPENING_CANDIDATE === '1';
    const manifest = openingCandidate();
    if (!candidate) {
      expect(manifest).toBeNull();
      expect(assetUrl('prologue-shot-01')).toBeNull();
      return;
    }
    expect(manifest?.status).toBe('candidate');
    expect(validateAudioManifest(manifest).ok).toBe(true);
    expect(manifest!.cues.map(c => c.line)).toEqual(['V01a', 'V02b', 'V03a', 'V04a', 'V04b', 'V05a', 'V05b', 'V06a', 'V08a', 'V08b', 'V08c', 'V09a', 'V09b']);
    expect(manifest!.assets.every(a => a.url.includes('.wav'))).toBe(true);
    for (const [shot, id] of [[0, 'prologue-shot-01'], [1, 'prologue-shot-02'], [2, 'prologue-shot-03'], [3, 'prologue-shot-04'], [4, 'prologue-shot-05'], [5, 'outlet-fruit-apple']] as const) {
      const url = assetUrl(id);
      expect(url).toBeTruthy();
      const html = renderPrologue({ mode: 'first', phase: 'play', shot, line: 0, playing: true, pause: null }, 'none', true);
      expect(html).toContain(`<img`);
      expect(html).toContain(`src="${url}"`);
    }
    expect(manifest!.cues.filter(c => c.shot === '08').every(c => c.requires?.includes('selfTasted'))).toBe(true);
    expect(manifest!.cues.some(c => c.shot === '07')).toBe(false);
  });
});
