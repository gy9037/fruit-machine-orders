import { describe, expect, it } from 'vitest';
import { localAudioAssetUrl } from '../src/ui/audio-asset-url';
import { isLocalAudioUrl, validateAudioManifest } from '../src/ui/prologue-audio';
import { TECHNICAL_AUDIO } from '../src/ui/prologue-audio-fixture';

describe('trusted build resource → strict audio manifest', () => {
  it.each(['http:', 'https:'])('%s preserves root/subpath addressing independent of document directory', protocol => {
    for (const mount of ['/', '/preview/fruit/']) {
      const page = `${protocol}//audio.test${mount}index.html`;
      const module = new URL('./assets/index.js', page);
      const assets = TECHNICAL_AUDIO.assets.map(a => {
        const built = new URL(`${a.id}-hash.wav`, module).href;
        expect(isLocalAudioUrl(built)).toBe(false);
        const local = localAudioAssetUrl(built, page);
        expect(local).toBe(`${mount}assets/${a.id}-hash.wav`);
        expect(new URL(local, `${protocol}//audio.test${mount}nested/page`).href).toBe(built);
        return { ...a, url: local };
      });
      expect(validateAudioManifest({ ...TECHNICAL_AUDIO, assets }).ok).toBe(true);
    }
  });

  it('retains the existing local URL contract and escaped filename/query semantics', () => {
    for (const local of ['/assets/a.wav', './assets/a.wav', '../a.wav', '/preview/a%20b.wav?v=1#cue']) {
      expect(localAudioAssetUrl(local, 'https://audio.test/index.html')).toBe(local);
    }
    expect(localAudioAssetUrl('https://audio.test/preview/a%20b.wav?v=1#cue', 'https://audio.test/deep/page')).toBe('/preview/a%20b.wav?v=1#cue');
  });

  it.each([
    'https://outside.test/a.wav', 'http://audio.test/a.wav', 'https://audio.test:444/a.wav',
    '//audio.test/a.wav', '\\audio.test/a.wav', 'https://audio.test\\@outside.test/a.wav',
    'https://user:pass@audio.test/a.wav', 'https://user@audio.test/a.wav',
    'https://audio.test//outside.test/a.wav', 'https://audio.test/a/..//outside.test/a.wav',
    ' https://audio.test/a.wav', 'h\ttps://audio.test/a.wav', 'https://audio.test/a.wav\n',
    'data:audio/wav;base64,AA', 'blob:https://audio.test/id', 'file:///a.wav', 'wss://audio.test/a.wav',
    'javascript:alert(1)', 'https:/audio.test/a.wav', '',
  ])('rejects unsafe build URL %j without loosening the manifest', raw => {
    const url = localAudioAssetUrl(raw, 'https://audio.test/index.html');
    expect(url).toBe('');
    expect(validateAudioManifest({ ...TECHNICAL_AUDIO, assets: [{ id: 'technical-bed', url }] }).ok).toBe(false);
    expect(isLocalAudioUrl(raw)).toBe(false);
  });

  it('does not trust opaque or unavailable page origins', () => {
    for (const page of ['', 'file:///index.html', 'data:text/plain,x', 'wss://audio.test/']) {
      expect(localAudioAssetUrl('https://audio.test/a.wav', page)).toBe('');
    }
  });
});
