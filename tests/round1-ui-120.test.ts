// @vitest-environment happy-dom
// Round 1 作者回归：完整合法合成档 → 正式 decode/load → Game/UI；不是自然生成或 Orca。
import { describe, expect, it } from 'vitest';
import { checkInvariants, creditBalance, currentModifiers, upgradePlan } from '../src/domain';
import { historicalInitialState as createInitialState } from './helpers';
import { buildEnvelope, decodeEnvelope, SAVE_KEYS } from '../src/persistence/envelope';
import { MemoryStorage } from '../src/persistence/storage';
import { fractionText } from '../src/ui/format';
import { bundledLegacyConfigs, newState, sampleConfig, SEED } from './helpers';
import { withItems } from './t4-helpers';
import { saveManager } from './t5-helpers';
import { mount, openMachine } from './t6-helpers';

const config = sampleConfig();

describe('#120 Round 1 S1/S2 [happy-dom＋真实加载＋合成前态]', () => {
  it('S1：合法 e4/schema8 极大分母可加载导出，非零余分在读模型及 UI 精确显示', async () => {
    const state = newState(config);
    state.machine.credit = { value: { num: 1, den: Number.MAX_SAFE_INTEGER } };
    expect(checkInvariants(state, config)).toEqual([]);
    const text = JSON.stringify(buildEnvelope(state, { seq: 7, savedAt: 1, gameVersion: 'round1-boundary', writer: { writerId: 'seed', writerGeneration: 1 } }));
    const decoded = decodeEnvelope(text, { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(decoded).toMatchObject({ ok: true, migratedFrom: null, configSteps: [] });
    if (!decoded.ok) throw new Error(decoded.detail);
    expect(decoded.state).toEqual(state);
    const storage = new MemoryStorage();
    storage.put(SAVE_KEYS.slotA, text);
    const saves = saveManager(storage);
    expect(saves.validateImport(text)).toMatchObject({ ok: true, state });
    const loaded = saves.load({ writeBackups: true });
    expect(loaded.kind).toBe('ok');
    expect(saves.rawSlots().slotA).toBe(text);
    expect(saves.rawSlots().slotB).toBeNull();
    const h = await mount({ config, storage });
    expect(h.game.status().mode).toBe('writer');
    expect(h.state().machine.credit).toEqual(state.machine.credit);
    const balance = creditBalance(h.state(), config)!;
    expect(balance).toMatchObject({ whole: 0, refundable: 0, residue: state.machine.credit.value });
    expect.soft(fractionText(balance.fraction)).toBe('1/900719925474099100');
    openMachine(h);
    expect.soft(h.text('[data-testid=credit-fraction]')).toBe('1/900719925474099100');
    const rawBeforeExport = saves.rawSlots();
    const exported = saves.exportText(h.state(), { writerId: 'export', writerGeneration: 2 });
    const again = decodeEnvelope(exported, { config, legacyConfigs: bundledLegacyConfigs(config) });
    expect(again).toMatchObject({ ok: true, state: { machine: { credit: state.machine.credit } } });
    expect(saves.rawSlots()).toEqual(rawBeforeExport);
    h.game.close();
  });

  it('S2：真实教程实例初始、安装、逐级升级、卸下再装均按实例效果提示', async () => {
    const initial = createInitialState({ sessionId: 'tutorial-round1', config, seed: SEED, createdOn: '2026-10-25' });
    const id = initial.flags.tutorialItemId!;
    const materials = config.upgrades!.edges.filter(e => e.pathId === 'recycler').flatMap(e => e.recipe.flatMap(r => Array.from({ length: r.qty }, () => ({ defId: r.itemId }))));
    const state = withItems(initial, config, materials);
    expect(checkInvariants(state, config)).toEqual([]);
    const h = await mount({ config, state });
    h.app.navigate('workshop');
    expect(h.text('[data-testid=tutorial-spare]')).toContain('未安装');
    expect(h.game.dispatch({ type: 'InstallComponent', itemId: id, slotId: 'slot_1' }).ok).toBe(true);
    expect(h.text('[data-testid=tutorial-spare]')).toContain('×1.03');
    for (const [level, factor] of [[2, '1.04'], [3, '1.05']] as const) {
      const plan = upgradePlan(h.state(), config, id)!;
      expect(h.game.dispatch({ type: 'UpgradeComponent', itemId: id, materialIds: plan.materialIds! }).ok).toBe(true);
      expect(h.state().inventory.items[id]).toMatchObject({ source: { kind: 'tutorial' }, upgrade: { pathId: 'recycler', level } });
      expect(currentModifiers(h.state(), config).recycle).toEqual({ num: level === 2 ? 10400 : 10500, den: 10000 });
      expect.soft(h.text('[data-testid=tutorial-spare]')).toContain(`×${factor}`);
      expect.soft(h.text('[data-testid=tutorial-spare]')).not.toContain('×1.03');
    }
    expect(h.game.dispatch({ type: 'UninstallComponent', slotId: 'slot_1' }).ok).toBe(true);
    expect(h.text('[data-testid=tutorial-spare]')).toContain('未安装');
    expect(h.text('[data-testid=tutorial-spare]')).not.toContain('已安装');
    expect(h.state().inventory.items[id]!.upgrade!.level).toBe(3);
    expect(h.game.dispatch({ type: 'InstallComponent', itemId: id, slotId: 'slot_1' }).ok).toBe(true);
    expect.soft(h.text('[data-testid=tutorial-spare]')).toContain('×1.05');
    h.game.close();
  });
});
