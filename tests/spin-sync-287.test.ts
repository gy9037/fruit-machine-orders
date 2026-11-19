// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { spinPath } from '../src/ui/app';
import type { GameAudio } from '../src/ui/game-audio';
import { newState } from './helpers';
import { mount, openMachine } from './t6-helpers';

it('#287 accelerates and then decelerates without changing the path or stop', () => {
  for (let from = 0; from < 24; from++) {
    for (let to = 0; to < 24; to++) {
      const path = spinPath(from, to, 24);
      expect(path.at(-1)!.cell).toBe(to);
      expect(path.length).toBeGreaterThanOrEqual(30);
      for (let i = 1; i < 6; i++) expect(path[i]!.ms).toBeLessThan(path[i - 1]!.ms);
      const fastest = Math.min(...path.map(hop => hop.ms));
      expect(fastest).toBeGreaterThanOrEqual(40);
      expect(fastest).toBeLessThanOrEqual(80);
      expect(path.at(-1)!.ms).toBeGreaterThanOrEqual(250);
      for (let i = path.length - 9; i < path.length; i++) expect(path[i]!.ms).toBeGreaterThan(path[i - 1]!.ms);
      expect(path.map(hop => hop.cell)).toEqual(path.map((_, i) => (from + i + 1) % 24));
    }
  }
});

it('#287 plays one tick for the rendered lamp and drops a cancelled frame', async () => {
  const h = await mount({ state: newState() });
  openMachine(h);
  const frames: Array<() => void> = [];
  const app = h.app as unknown as {
    opts: { schedule: (fn: () => void) => void };
    music: GameAudio;
    startSpin: (id: string, stop: number) => void;
  };
  const heardAt: Array<string | undefined> = [];
  vi.spyOn(app.music, 'playOnce').mockImplementation((_key, kind) => {
    if (kind === 'tick') heardAt.push(h.root.querySelector<HTMLElement>('.lamp.running')?.dataset.cellIndex);
    return true;
  });
  app.opts.schedule = fn => frames.push(fn);
  app.startSpin('frame-synced', 2);
  expect(heardAt).toEqual([]);
  frames.shift()!();
  expect(heardAt).toEqual(['1']);
  h.app.render();
  expect(heardAt).toEqual(['1']);

  while (h.queue.length && !frames.length) h.queue.shift()!();
  expect(frames).toHaveLength(1);
  h.app.navigate('inventory');
  frames.shift()!();
  expect(heardAt).toEqual(['1']);
});
