// 仓库导航容器（Issue #58）。只提供库存／搜箱／箱子商店三个子入口；
// 不复制库存、不新建结算，也不在这里启动搜索。子页仍由原视图输出。
// 从场景仓库门进入时 warehouseFlow=true：子页多一个“返回仓库”，最终关闭仍由 drawer 回到场景仓库门。

import type { Ctx } from '../ctx';
import { esc } from '../format';

/** 子页页头：只在从仓库进入时显示；直接快捷键进入保持原返回语义。 */
export function warehouseBack(ctx: Ctx): string {
  return ctx.ui.warehouseFlow
    ? '<button type="button" data-action="nav" data-arg="warehouse" data-key="back-warehouse" data-testid="back-warehouse">返回仓库</button>'
    : '';
}

function searchStatus(ctx: Ctx): string {
  const box = ctx.state?.boxes ?? null;
  if (box === null) return '没有进行中的箱子';
  if (box.status === 'opening') {
    const total = Math.max(1, ctx.config.boxes.openMs);
    const pct = Math.min(100, Math.floor((ctx.state?.timers.boxOpenElapsedMs ?? 0) / total * 100));
    return `开箱中 ${pct}%`;
  }
  return `已揭晓 ${box.revealIndex}/${box.entries.length}`;
}

export function renderWarehouse(ctx: Ctx): string {
  const box = ctx.state?.boxes ?? null;
  const search = searchStatus(ctx);
  return `<div class="warehouse-hub" data-testid="warehouse-hub">
    <div class="page-head"><h1 tabindex="-1">仓库</h1><button type="button" data-action="nav" data-arg="scene">返回场景</button></div>
    <p class="warehouse-lead">仓库只做入口：库存、搜箱和箱子商店仍由原来的页面与命令负责。这里不保存第二份库存，也不会因为进门就开始搜箱。</p>
    <div class="warehouse-grid">
      <button type="button" class="warehouse-door" data-action="nav" data-arg="inventory" data-key="wh-inventory" data-testid="hs-inventory" aria-label="打开库存">
        <span class="wh-index">01</span>
        <b>库存</b>
        <span class="wh-desc">水果、杂物与组件</span>
        <span class="wh-go">查看库存</span>
      </button>
      <button type="button" class="warehouse-door" data-action="nav" data-arg="search" data-key="wh-search" data-testid="hs-search" aria-label="打开搜箱${box === null ? '' : `：${esc(search)}`}">
        <span class="wh-index">02</span>
        <b>搜箱</b>
        <span class="wh-desc">${esc(search)}</span>
        <span class="wh-go">${box === null ? '去箱子商店' : '继续搜箱'}</span>
      </button>
      <button type="button" class="warehouse-door" data-action="nav" data-arg="shop" data-key="wh-shop" data-testid="hs-shop" aria-label="打开箱子商店">
        <span class="wh-index">03</span>
        <b>箱子商店</b>
        <span class="wh-desc">购买后进入搜箱</span>
        <span class="wh-go">挑一只箱子</span>
      </button>
    </div>
    <p class="warehouse-note">搜箱的暂停、恢复和购买后进入沿用原逻辑；履约计时只在真实搜箱期间暂停。</p>
  </div>`;
}
