import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ tracks: [] as Array<{ id: string; url: string }> }));
vi.mock('../src/ui/game-music-assets', () => ({ gameMusicAssets: () => mock.tracks }));
import { openingCandidate } from '../src/ui/opening-candidate';

describe('#148 开场音乐资源沿用本地入包资源', () => {
  beforeEach(() => { mock.tracks = []; });
  it('r2开场沿用当前经营音乐Vaporware映射；不消费来源参考原件', () => {
    mock.tracks = [{ id: 'happy-vibes', url: './happy.mp3' }, { id: 'vaporware', url: './vaporware.mp3' }];
    const manifest = openingCandidate();
    expect(manifest?.assets[0]?.url).toBe('./vaporware.mp3');
    expect(manifest?.cues.map(c => c.shot)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09']);
    expect(manifest?.cues.every(c => c.layer === 'mus')).toBe(true);
  });
  it('公开无资源构建保持无音乐，不选择未指定曲目', () => {
    expect(openingCandidate()).toBeNull();
    mock.tracks = [{ id: 'happy-vibes', url: './happy.mp3' }];
    expect(openingCandidate()).toBeNull();
  });
});
