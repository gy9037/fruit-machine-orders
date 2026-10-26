// @vitest-environment happy-dom
// T6 返工 2 回归：P0 替换结果未知时保留替换前备份（下载、横幅、核对后仍可取、下载文件可直接导入恢复）；
// P1 check-dist 只放行真实开始标签上的 SVG xmlns 属性。
import { afterEach, describe, expect, it } from 'vitest';
import { externalRefs } from '../scripts/check-dist-lib.mjs';
import type { GameState } from '../src/domain';
import { SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { newState } from './helpers';
import { saveManager } from './t5-helpers';
import { mountHistorical as mount, openMachine, setHidden } from './t6-helpers';
import type { Harness } from './t6-helpers';

afterEach(() => setHidden(false));

const SLOT_KEYS: ReadonlySet<string> = new Set([SAVE_KEYS.slotA, SAVE_KEYS.slotB]);
const backupKeys = (storage: MemoryStorage): string[] => storage.keys().filter((k) => k.startsWith(SAVE_KEYS.backupPrefix));

/**
 * 备份键拒写；下一次槽写入成功落盘，但之后的槽读取抛错（回读失败 → unknown）。
 * persistent=false 只坏一次回读（核对立即成功）；true 时持续到 heal()（停在 verify）。
 */
function backupRejectedThenReadbackFails(storage: MemoryStorage, persistent: boolean): { heal(): void } {
  let armed = false;
  let failing = false;
  storage.onWrite = (k) => {
    if (k.startsWith(SAVE_KEYS.backupPrefix)) return 'fail';
    if (SLOT_KEYS.has(k) && !armed) {
      armed = true;
      failing = true;
    }
    return 'ok';
  };
  storage.onRead = (k, stored) => {
    if (failing && SLOT_KEYS.has(k)) {
      if (!persistent) failing = false;
      throw new Error('readback failed');
    }
    return stored;
  };
  return {
    heal() {
      failing = false;
      storage.onWrite = null;
      storage.onRead = null;
    },
  };
}

async function playedGame(): Promise<{ h: Harness; exported: string; old: GameState }> {
  const h = await mount();
  const exported = h.game.exportSave()!;
  openMachine(h);
  h.click('[data-action=bet-inc][data-arg=apple]');
  h.click('[data-action=bet-inc][data-arg=apple]');
  return { h, exported, old: h.state() };
}

function replace(h: Harness, how: 'import' | 'new', text: string): void {
  h.click('[data-action=nav][data-arg=settings]');
  if (how === 'import') {
    h.click('[data-action=import-open]');
    h.root.querySelector<HTMLTextAreaElement>('#import-text')!.value = text;
    h.click('[data-action=import-save]');
    h.click('[data-testid=dialog-confirm]');
  } else {
    h.click('[data-action=new-game]');
    h.click('[data-testid=dialog-confirm]');
    h.click('[data-testid=dialog-confirm]');
  }
}

/** 两槽都不再是旧档。 */
function slotsLackOld(h: Harness, old: GameState): void {
  const sm = saveManager(new MemoryStorage(), h.config);
  for (const raw of [h.storage.peek(SAVE_KEYS.slotA), h.storage.peek(SAVE_KEYS.slotB)]) {
    const decoded = raw === null ? null : sm.validate(raw);
    expect(decoded?.ok && JSON.stringify(decoded.state) === JSON.stringify(old)).toBe(false);
  }
}

describe('P0 替换结果未知：备份键拒写 + 目标槽已写 + 回读失败', () => {
  for (const how of ['import', 'new'] as const) {
    const name = how === 'import' ? '导入' : '新开';

    it(`${name}：Game 结果为 unknown 且携带备份文本`, async () => {
      const { h, exported } = await playedGame();
      backupRejectedThenReadbackFails(h.storage, false);
      const r = how === 'import' ? h.game.importSave(exported) : h.game.startNewGame({ confirmed: true });
      expect(r).toMatchObject({ ok: false, outcome: 'unknown', unknown: true });
      expect(r.backup?.key).toBeNull();
      expect(JSON.parse(r.backup!.text)).toMatchObject({ kind: 'fmo-backup' });
      expect(backupKeys(h.storage)).toEqual([]);
    });

    it(`${name}：停在核对时已下载并有持久横幅；核对后仍可下载；两次轮换后下载文件可直接导入恢复`, async () => {
      const { h, exported, old } = await playedGame();
      const fault = backupRejectedThenReadbackFails(h.storage, true);
      replace(h, how, exported);

      // 进入只读核对前已下载、横幅可再次下载；不宣称已备份或未改动。
      expect(h.game.status().mode).toBe('verify');
      expect(h.downloads).toHaveLength(1);
      const banner = h.root.querySelector('[data-testid=banner-replace-backup]');
      expect(banner?.getAttribute('role')).toBe('alert');
      expect(banner?.getAttribute('data-reason')).toBe('unknown');
      expect(h.text()).toContain('写入结果未知');
      expect(h.text()).not.toContain('已自动备份');
      expect(h.text()).not.toContain('当前档未改动');
      expect(h.root.querySelector('[data-testid=banner-verify]')).not.toBeNull();
      h.click('[data-action=backup-download]');
      expect(h.downloads).toHaveLength(2);
      expect(h.downloads[1]!.text).toBe(h.downloads[0]!.text);

      // 核对：目标槽已是替换档 → 采纳；横幅与下载入口仍在。
      fault.heal();
      h.click('[data-action=save-reconcile]');
      expect(h.game.status().mode).toBe('writer');
      expect(h.state().machine.bets.apple ?? 0).toBe(0);
      expect(h.root.querySelector('[data-testid=banner-replace-backup]')).not.toBeNull();
      h.click('[data-action=backup-download]');
      expect(h.downloads).toHaveLength(3);
      expect(h.downloads[2]!.text).toBe(h.downloads[0]!.text);

      // 两次轮换保存后两槽都不再是旧档。
      openMachine(h);
      h.click('[data-action=bet-inc][data-arg=bell]');
      h.click('[data-action=bet-inc][data-arg=bell]');
      slotsLackOld(h, old);

      // 下载文件原样粘贴导入即可恢复，无需手工拆包。
      replace(h, 'import', h.downloads[0]!.text);
      expect(h.state()).toEqual(old);
      h.click('[data-action=backup-dismiss]');
      expect(h.root.querySelector('[data-testid=banner-replace-backup]')).toBeNull();
    });

    it(`${name}：回读只坏一次时核对立即采纳替换档，仍下载并保留横幅`, async () => {
      const { h, exported, old } = await playedGame();
      backupRejectedThenReadbackFails(h.storage, false);
      replace(h, how, exported);
      expect(h.game.status().mode).toBe('writer');
      expect(h.downloads).toHaveLength(1);
      expect(h.root.querySelector('[data-testid=banner-replace-backup]')).not.toBeNull();
      expect(h.text()).not.toContain('已自动备份');
      expect(h.text()).not.toContain('当前档未改动');
      h.storage.onWrite = null;
      expect(h.game.importSave(h.downloads[0]!.text).ok).toBe(true);
      expect(h.state()).toEqual(old);
    });
  }

  it('结果未知但备份键已写入：同样下载并保留横幅，存储中的备份经两次轮换仍可导入恢复', async () => {
    const { h, exported, old } = await playedGame();
    // 备份键可写；槽写入落盘后下一次槽读取抛错一次。
    h.storage.onWrite = (k) => {
      if (SLOT_KEYS.has(k)) {
        h.storage.onRead = (rk, stored) => {
          if (!SLOT_KEYS.has(rk)) return stored;
          h.storage.onRead = null;
          throw new Error('readback failed');
        };
      }
      return 'ok';
    };
    replace(h, 'import', exported);
    expect(h.downloads).toHaveLength(1);
    expect(h.root.querySelector('[data-testid=banner-replace-backup]')?.getAttribute('data-reason')).toBe('unknown');
    const [key] = backupKeys(h.storage);
    expect(key).toBeDefined();
    h.storage.onWrite = null;
    openMachine(h);
    h.click('[data-action=bet-inc][data-arg=bell]');
    h.click('[data-action=bet-inc][data-arg=bell]');
    slotsLackOld(h, old);
    expect(h.game.importSave(h.storage.peek(key!)!).ok).toBe(true);
    expect(h.state()).toEqual(old);
  });
});

describe('P0 导入接受备份／原文包', () => {
  function twoSaves(): { storage: MemoryStorage; first: GameState; second: GameState } {
    const storage = new MemoryStorage();
    const sm = saveManager(storage);
    const first = newState();
    const second = { ...first, machine: { ...first.machine, bets: { apple: 1 } } } as GameState;
    sm.save(first, { writerId: 'x', writerGeneration: 1 });
    sm.save(second, { writerId: 'x', writerGeneration: 1 });
    return { storage, first, second };
  }

  it('fmo-backup／fmo-raw：取保存序号最大的有效槽；最新槽损坏时取另一槽', () => {
    const { storage, first, second } = twoSaves();
    const sm = saveManager(storage);
    const pack = JSON.parse(sm.backupCurrent().text) as Record<string, unknown>;
    const pick = (p: unknown): GameState | null => {
      const d = sm.validateImport(JSON.stringify(p));
      return d.ok ? d.state : null;
    };
    expect(pick(pack)).toEqual(second);
    expect(pick({ ...pack, kind: 'fmo-raw' })).toEqual(second);
    const latest = (pack.slotB as string | null) === storage.peek(SAVE_KEYS.slotB) ? 'slotB' : 'slotA';
    expect(pick({ ...pack, [latest]: 'torn' })).toEqual(first);
  });

  it('包内没有可加载槽：明确失败，不改动当前档', async () => {
    const h = await mount();
    const before = h.state();
    const r = h.game.importSave(JSON.stringify({ kind: 'fmo-backup', slotA: 'torn', slotB: null, head: null }));
    expect(r).toMatchObject({ ok: false, outcome: 'not-started', backup: null });
    expect(h.state()).toEqual(before);
  });
});

describe('P1 check-dist 只放行真实开始标签上的 SVG xmlns 属性', () => {
  const NS = 'http://www.w3.org/2000/svg';
  it('正例：SVG／HTML 开始标签上的 xmlns 声明（含自闭合、多属性、单引号）', () => {
    expect(externalRefs('a.svg', `<?xml version="1.0"?><svg width="4" xmlns="${NS}" viewBox="0 0 4 4"><g/></svg>`)).toEqual([]);
    expect(externalRefs('index.html', `<body><svg class="i" xmlns='${NS}'/></body>`)).toEqual([]);
    expect(externalRefs('index.html', `<script>var a = 1;</script><svg xmlns="${NS}"></svg>`)).toEqual([]);
  });
  it('反例：HTML script／style／注释／文本中的同一地址', () => {
    expect(externalRefs('index.html', `<script>const xmlns="${NS}";fetch(xmlns);</script>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<script type="module">el.setAttribute('x', 1); const s = '<svg xmlns="${NS}">';</script>`)).toEqual([NS]);
    expect(externalRefs('a.svg', `<svg xmlns="${NS}"><script>fetch(" xmlns='${NS}'")</script></svg>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<style>.a{background:url("${NS}")}</style>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<!-- <svg xmlns="${NS}"> -->`)).toEqual([NS]);
    expect(externalRefs('index.html', `<p>xmlns="${NS}"</p>`)).toEqual([NS]);
  });
  it('反例：src／href／fetch 与非 xmlns 属性', () => {
    expect(externalRefs('index.html', `<img src="${NS}">`)).toEqual([NS]);
    expect(externalRefs('a.svg', `<svg xmlns="${NS}"><a href="${NS}"/></svg>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<svg xmlns="${NS}" onload="fetch('${NS}')"></svg>`)).toEqual([NS]);
    expect(externalRefs('index.html', `<div title="xmlns='${NS}'"></div>`)).toEqual([NS]);
    expect(externalRefs('a.js', `fetch("${NS}")`)).toEqual([NS]);
  });
});
