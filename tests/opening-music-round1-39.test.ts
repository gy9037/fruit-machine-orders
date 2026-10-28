// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { mount } from './t6-helpers';
import { openingMusicManifest } from '../src/ui/opening-candidate';
import { TECHNICAL_AUDIO } from '../src/ui/prologue-audio-fixture';
import { validateAudioManifest } from '../src/ui/prologue-audio';
import { sampleConfig } from './helpers';
import { SAVE_KEYS } from '../src/persistence/envelope';

const config = () => { const c = sampleConfig(); c.features.customerFlow = false; return c; };
const vo = { version: 'vo-control', status: 'candidate', assets: [{ id: 'voice-v01a', url: './v01a.wav' }],
  cues: [{ id: 'voice-v01a', asset: 'voice-v01a', shot: '01', line: 'V01a', speaker: '旁白', layer: 'vo', start: 0, end: 4.3 }] };

describe('#39 music round1 invalid manifest and settings copy', () => {
  for (const [name, cues] of [['null entry', [null]], ['string', 'x'], ['array-like', { length: 1 }]] as const) {
    it.each([false, true])(`rejects ${name} through real App entry; seen=%s`, async seen => {
      const manifest = { version: 'bad-candidate', status: 'candidate', assets: [], cues };
      expect(validateAudioManifest(manifest).ok).toBe(false);
      const createContext = vi.fn(() => { throw new Error('invalid manifest must not unlock'); });
      const load = vi.fn(async () => new ArrayBuffer(1));
      const h = await mount({ config: config(), prologueSeen: seen, audio: { manifest, deps: { createContext, load } } });
      const before = h.game.exportSave();
      if (seen) {
        h.click('[data-action=nav][data-arg=settings]');
        h.click('[data-action=nav][data-arg=help]');
        h.click('[data-action=prologue-experience]');
      }
      expect(h.text('#prologue-title')).toBe('挂招牌');
      expect(h.text()).toContain('声音清单');
      expect(h.text()).not.toContain('背景音乐候选');
      const target = h.root.querySelector('[data-action=prologue-start]')!;
      // Handler gets a trusted-event representative; no browser activation claim.
      (h.app as unknown as { onClick(e: MouseEvent): void }).onClick({ target, isTrusted: true } as unknown as MouseEvent);
      expect(h.root.querySelector('[data-testid=prologue]')?.getAttribute('data-playing')).toBe('true');
      h.queue.shift()!();
      expect(h.text('[data-testid=prologue-captions]')).toContain('招牌是我自己挂的');
      h.click('[data-action=prologue-skip]');
      expect(h.root.querySelector('[data-testid=prologue]')).toBeNull();
      expect(createContext).not.toHaveBeenCalled(); expect(load).not.toHaveBeenCalled();
      expect(h.game.exportSave()).toEqual(before); h.game.close();
    });
  }

  it.each([
    ['music', openingMusicManifest('./music.mp3'), '背景音乐试听 · 未最终定稿'],
    ['VO', vo, '本地原声候选'],
    ['fixture', TECHNICAL_AUDIO, '开发测试音'],
    ['none', null, '暂无背景音乐或配音'],
  ] as const)('%s has correct opening copy and neutral settings without changing preference/focus', async (_mode, manifest, label) => {
    if (manifest) expect(validateAudioManifest(manifest).ok).toBe(true);
    const h = await mount({ config: config(), prologueSeen: false, ...(manifest ? { audio: { manifest } } : {}) });
    expect(h.text()).toContain(label);
    h.click('[data-action=prologue-skip]');
    h.click('[data-action=nav][data-arg=settings]');
    const section = h.root.querySelector('#audio-h')!.parentElement!;
    expect(section.textContent).not.toContain('技术试听');
    expect(section.textContent).not.toContain('当前仅有公开合成技术音');
    expect(section.textContent).toContain('是否提供音乐或配音，以序章内的声音说明为准');
    const mute = h.root.querySelector<HTMLElement>('[data-action=pref-muted]')!;
    mute.focus(); mute.click(); expect(document.activeElement).toBe(mute);
    const volume = h.root.querySelector<HTMLInputElement>('[data-action=pref-volume]')!;
    volume.focus(); volume.value = '49'; volume.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.activeElement).toBe(volume);
    expect(JSON.parse(h.storage.peek(SAVE_KEYS.settings)!)).toMatchObject({ muted: true, volume: 49 });
    h.click('[data-action=nav][data-arg=help]'); h.click('[data-action=nav][data-arg=settings]');
    expect(h.root.querySelector<HTMLInputElement>('[data-action=pref-volume]')!.value).toBe('49');
    h.game.close();
  });
});
