// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { spinPath } from '../src/ui/app';
import type { GameAudio } from '../src/ui/game-audio';
import { forceStop, newState, sampleConfig } from './helpers';
import { fillCredits, mount, mountHistorical, openMachine } from './t6-helpers';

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

it.each([true, false])('#287 quick orders silence covered hops, reopen=%s', async reopen => {
  const h = await mountHistorical({ config: forceStop(sampleConfig(), 'apple_big_1') });
  openMachine(h);
  h.click('[data-action=bet-inc][data-arg=apple]');
  fillCredits(h);
  const audio = (h.app as unknown as { music: GameAudio }).music;
  const plays = vi.spyOn(audio, 'playOnce');
  const ticks = () => plays.mock.calls.filter(([, kind]) => kind === 'tick');
  h.click('[data-testid=spin]');
  const pending = h.state().machine.pendingSpin!;
  expect(ticks()).toHaveLength(1);
  h.app.handle('orders-quick', '');
  const first = h.app.ui.spin!.cell;
  while (h.app.ui.spin?.cell === first && h.queue.length) h.queue.shift()!();
  expect(h.app.ui.spin!.cell).not.toBe(first);
  expect(ticks()).toHaveLength(1);
  if (reopen) h.app.handle('orders-quick-close', '');
  expect(ticks()).toHaveLength(1);
  h.runTimers();
  expect(h.state().machine.pendingSpin).toBeNull();
  expect(h.state().machine.lastSpin?.spinId).toBe(pending.spinId);
  expect(h.state().inventory.fruits.apple).toBe(pending.fruitGrant.apple);
  if (reopen) expect(ticks().slice(1).map(([key]) => key)).not.toContain(`spin-tick:${pending.spinId}:1`);
  expect(ticks().length > 1).toBe(reopen);
});

it('#287 settles an off-screen spin and starts the next spin after its actual stop', async () => {
  const h = await mountHistorical({ config: forceStop(sampleConfig(), 'apple_big_1') });
  openMachine(h);
  h.click('[data-action=bet-inc][data-arg=apple]');
  fillCredits(h);
  h.app.navigate('workshop');
  expect(h.game.dispatch({ type: 'StartSpin' }).ok).toBe(true);
  const stop = h.state().machine.pendingSpin!.stops[0]!;
  h.runTimers();
  expect(h.app.ui.spin).toBeNull();
  expect(h.state().machine.lastSpin?.stops[0]).toBe(stop);
  openMachine(h);
  h.click('[data-action=bet-inc][data-arg=apple]');
  fillCredits(h);
  h.click('[data-testid=spin]');
  expect(h.app.ui.spin?.cell).toBe((stop + 1) % 24);
});
