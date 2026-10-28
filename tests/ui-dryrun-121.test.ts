// @vitest-environment happy-dom
// #121 UI 试算身份耗尽：lastCommandSeq=MAX 时 dryRun 无法构造安全的新身份，应直接给容量提示（当前操作无法提交，可导出原档），
// 不让合成的 MAX+1 进入领域身份校验而显示“命令序号无效”。领域对外来非法 meta 仍拒 E_INVALID_SEQ；MAX−1 仍可试算并提交合法 MAX。
// 入口：真实渲染的水果机启动禁用原因与 App.act（toast），不直接调用 game.dispatch。
import { describe, expect, it } from 'vitest';
import { apply, checkInvariants } from '../src/domain';
import type { Command, DomainEvent, GameState } from '../src/domain';
import { dryRun } from '../src/ui/ctx';
import { rejectText } from '../src/ui/format';
import { newState, sampleConfig } from './helpers';
import { mount, openMachine } from './t6-helpers';
import type { Harness } from './t6-helpers';

const M = Number.MAX_SAFE_INTEGER;
const config = sampleConfig();
const CAPACITY = '当前操作无法提交，可导出原档';

/** 合法前置档：只改 lastCommandSeq，账本清空、期初等于现金。 */
function withLastSeq(lastCommandSeq: number): GameState {
  const s = newState();
  const out: GameState = { ...s, lastCommandSeq, ledger: [], ledgerOpeningCash: s.wallet.cash };
  expect(checkInvariants(out, config)).toEqual([]);
  return out;
}

const lastToast = (h: Harness): { kind: string; text: string } | undefined =>
  (h.app as unknown as { ui: { toasts: Array<{ kind: string; text: string }> } }).ui.toasts.at(-1);

describe('#121 UI dryRun 身份耗尽 [单元]', () => {
  it('lastCommandSeq=M：dryRun 返回容量耗尽，不进入领域身份错误；M−1 照常试算', () => {
    const full = withLastSeq(M);
    expect(dryRun(full, config, { type: 'Noop' })).toEqual({ ok: false, reason: rejectText('E_COUNTER_EXHAUSTED'), code: 'E_COUNTER_EXHAUSTED' });
    expect(dryRun(withLastSeq(M - 1), config, { type: 'Noop' })).toMatchObject({ ok: true });
  });

  it('领域对外来非法 meta 仍为 E_INVALID_SEQ（不全局改写身份错误）', () => {
    const full = withLastSeq(M);
    const cmd = { type: 'Noop', meta: { sessionId: full.sessionId, seq: M + 1 } } as Command;
    expect(apply(full, cmd, { config })).toMatchObject({ ok: false, reason: 'E_INVALID_SEQ', stage: 'identity' });
  });
});

describe('#121 UI dryRun 身份耗尽 [真实渲染入口]', () => {
  it('水果机启动禁用原因与 App.act：显示容量提示而非“命令序号无效”；存储、事件、身份与状态都不动', async () => {
    const start = withLastSeq(M);
    const h = await mount({ state: start });
    const events: DomainEvent[] = [];
    h.game.subscribe((_s, es) => events.push(...es));
    const writes = h.storage.writes;
    const before = h.state();

    openMachine(h);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(true);
    const reason = h.text('[data-testid=spin-reason]');
    expect(reason).toContain(CAPACITY);
    expect(reason).not.toContain(rejectText('E_INVALID_SEQ'));

    expect(h.app.act({ type: 'SetBet', symbolId: 'apple', amount: 1 })).toBe(false);
    expect(lastToast(h)).toMatchObject({ kind: 'error', text: expect.stringContaining(CAPACITY) });
    expect(h.state()).toBe(before);
    expect(h.state().lastCommandSeq).toBe(M);
    expect(h.state().processedCommands).toEqual(start.processedCommands);
    expect(h.storage.writes).toBe(writes);
    expect(events).toEqual([]);
    expect(h.game.status().mode).toBe('writer');
    expect(h.game.exportSave()).not.toBeNull();
  });

  it('对照 lastCommandSeq=M−1：可提交合法身份 M（SetBet 生效），之后同一入口转为容量提示', async () => {
    // 挂载时 App 自动提交 StartCustomerFlow 占用一个身份：从 M−2 起，挂载后恰为 M−1。
    const h = await mount({ state: withLastSeq(M - 2) });
    expect(h.state().lastCommandSeq).toBe(M - 1);
    openMachine(h);
    expect(h.text('[data-testid=spin-reason]')).not.toContain(CAPACITY);
    expect(h.app.act({ type: 'SetBet', symbolId: 'apple', amount: 1 })).toBe(true);
    expect(h.state().lastCommandSeq).toBe(M);
    expect(h.state().machine.bets.apple).toBe(1);
    expect(h.text('[data-testid=spin-reason]')).toContain(CAPACITY);
    expect(h.root.querySelector<HTMLButtonElement>('[data-testid=spin]')!.disabled).toBe(true);
  });
});
