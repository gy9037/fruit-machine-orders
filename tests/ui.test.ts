// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { boot } from '../src/app/bootstrap';
import { render, renderSession } from '../src/ui/render';

describe('占位页面', () => {
  it('配置有效时显示骨架标题', () => {
    const root = document.createElement('div');
    render(root, boot());
    expect(root.querySelector('h1')?.textContent).toBe('M1 工程骨架');
    expect(root.textContent).toContain('尚无游戏逻辑');
    expect(root.textContent).toContain('样例配置');
    expect(root.textContent).not.toContain('m1@');
  });

  it('配置无效时显示错误且不启动', () => {
    const root = document.createElement('div');
    render(root, { ok: false, errors: ['params.START_CASH: 缺失，it_000002 / H1-OUTLINE-RECEPTION'] });
    expect(root.querySelector('.status.error')?.textContent).toContain('游戏未启动');
    expect(root.textContent).not.toMatch(/START_CASH|it_000002|H1-OUTLINE-RECEPTION/);
  });

  it('存档状态行：写者／只读／单槽恢复提示', () => {
    const root = document.createElement('div');
    render(root, boot());
    const base = { readonlyReason: null, notices: [], lastSave: null, lastError: null, headWarning: null, slots: null, corruptBackupKey: null, legacyBackupKey: null, fruitMigrationUnsaved: false, legacyBackups: [] };
    renderSession(root, { ...base, mode: 'writer' });
    expect(root.querySelector('[data-testid="session"]')?.textContent).toContain('本页可写');
    renderSession(root, { ...base, mode: 'readonly', readonlyReason: 'other-tab', notices: ['backup-slot-used'] });
    const line = root.querySelector('[data-testid="session"]');
    expect(line?.textContent).toContain('只读');
    expect(line?.textContent).toContain('可能损失最近一次保存');
    expect(root.querySelectorAll('[data-testid="session"]')).toHaveLength(1);
  });
});

