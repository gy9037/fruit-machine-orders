// #279 返工：普通开机计入后，同一条成长条件只留一句记下；窄窗日常卡不断行由截图脚本测量。
import { describe, expect, it } from 'vitest';
import { createInitialState } from '../src/domain';
import { renderGrowthBoard } from '../src/ui/views/growth';
import type { Ctx } from '../src/ui/ctx';
import { sampleConfig } from './helpers';

const config = sampleConfig();

describe('#279 成长条件不重复写记下', () => {
  it('普通开机计入后只显示 1/1局 · 已记下，不再另写已记下一局', () => {
    const state = createInitialState({ sessionId: 'rw279', seed: [279, 1, 1, 1], config, createdOn: '2026-11-25' });
    state.growth.introDismissed = true;
    state.growth.r1Spin = { eventId: 'spin:1', seq: state.seq, businessMs: 0 };
    const html = renderGrowthBoard({ state, config, ui: { page: 'scene', taskTab: 'growth' } } as Ctx);
    const line = html.match(/data-growth-task="r1-spin"[\s\S]*?<\/li>/)?.[0] ?? '';
    const text = line.replace(/<[^>]+>/g, '');
    expect(text).toContain('1/1局 · 已记下');
    expect(line).toContain('class="growth-keep">已记下');
    expect(line).not.toContain('已记下一局');
  });
});
