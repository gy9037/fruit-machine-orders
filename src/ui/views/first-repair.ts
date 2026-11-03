import { firstRepairView, repairSalePreview, REPAIR_PARTS, tutorialPhase, tutorialProgress, tutorialSale, tutorialState } from '../../domain';
import type { CommandBody } from '../../app/game';
import { trial } from '../ctx';
import type { Ctx } from '../ctx';
import type { PageId } from '../ctx';
import { esc, itemName, money, qualityBadge } from '../format';
import { itemVisual, knownItemVisual } from '../item-visual';

interface RepairGoal { text: string; progress: number; page: PageId; selector: string; control: string }

/** 首修可见标签只按真实阶段与已消耗原件计数，不用引导到达数伪造进度。 */
function tutorialPhaseLabel(ctx: Ctx): string {
  const s = ctx.state;
  const f = s === null ? null : tutorialState(s);
  const phase = s === null ? null : tutorialPhase(s);
  if (f === null || phase === null) return '';
  const tracksDrive = f.parts.drive.origin !== null;
  const repaired = (tracksDrive && f.parts.drive.holding.status === 'consumed' ? 1 : 0) + (f.parts.power.holding.status === 'consumed' ? 1 : 0);
  const total = tracksDrive ? 2 : 1;
  // #147：数字是“已修几件/共几件”，后面写当前缺哪一件；不再把“供电 1/2”读成供电装了一半。
  switch (phase) {
    case 'install-drive': return `修理机器 · 已修 ${repaired}/${total} · 待装运转`;
    case 'buy-box': case 'search': case 'install-power': return `修理机器 · 已修 ${repaired}/${total} · 缺供电`;
    case 'spin': return '试机';
    case 'sell': return '第一笔生意';
    case 'done': return '修理机器已完成';
  }
}

/** 只给文案与真实控件选择器，不生成任何临时动作按钮。 */
function repairGoalV2(ctx: Ctx): RepairGoal | null {
  const s = ctx.state;
  if (!s) return null;
  const f = tutorialState(s);
  if (f === null) return null;
  const phase = tutorialPhase(s);
  if (phase === null || phase === 'done') return null;
  const progress = tutorialProgress(s);
  const goal = (text: string, selector: string, page: PageId): RepairGoal => ({ text, selector, page, control: '', progress });
  if (ctx.block) return goal(ctx.block, '.first-repair h2', 'machine');
  const power = firstRepairView(s).parts.find(p => p.role === 'power');
  switch (phase) {
    case 'install-drive':
      return goal('还有些问题，需要拆开看看：去店里的“机台改装”工作台，把教学旧马达装进机芯修理位', '[data-testid=ws-repair-cand-drive]', 'workshop');
    case 'buy-box':
      return goal('供电还缺一件：去杂货铺淘货，买 12 币旧货箱', '[data-testid=shop-browse]', 'shop');
    case 'search':
      return goal('旧货箱已买：到搜箱页继续，整箱揭晓后供电配件与可分隔零件盒入库', '[data-testid=inventory-search]', 'search');
    case 'install-power':
      return power?.reclaim
        ? goal('供电配件在杂货铺保管：按原实收取回同一件，再到改装台修好水果机', '[data-testid=repair-reclaim-power]', 'workshop')
        : goal('供电配件已入库：到“机台改装”工作台的待装零件里选中它，装进机芯修理位', '[data-testid=ws-repair-cand-power]', 'workshop');
    case 'spin':
      return goal('水果机已修好：去投币口投 1 币，押苹果 1 分，按启动试机', '[data-testid=machine-coin-slot]', 'machine');
    case 'sell':
      return goal('苹果已入库：点“去库存”散卖 20 个，完成第一笔生意', '[data-testid=quick-inventory]', 'inventory');
  }
}

/** 一条可操作目标；原动作准入与失败原因仍由trial和领域负责。 */
export function repairGoal(ctx: Ctx): RepairGoal | null {
  const s = ctx.state;
  if (!s || s.firstRepair.mode !== 'required') return null;
  if (s.firstRepair.version === 2) return repairGoalV2(ctx);
  const v = firstRepairView(s);
  if (v.completed) return null;
  const progress = v.parts.filter(p => p.status === 'consumed').length;
  const goal = (text: string, selector: string, page: PageId = 'machine', control = ''): RepairGoal => ({ text, selector, page, progress, control });
  const blocked = (text: string) => goal(text, '.first-repair h2');
  if (ctx.block) return blocked(ctx.block);
  const commandGoal = (body: CommandBody, text: string, name: string, arg = '') => {
    const selector = `[data-testid=${name}${arg ? `-${arg}` : ''}]`;
    const result = trial(ctx, body);
    if (result.ok) return goal(text, selector, 'machine', action(ctx, body, name, text, arg));
    if (result.code === 'E_INSUFFICIENT_FUNDS' && trial(ctx, { type: 'WithdrawCoins' }).ok) {
      return goal('钱包不足，先退回机台可退余额，再继续当前开台准备操作', '[data-testid=repair-withdraw]', 'machine', action(ctx, { type: 'WithdrawCoins' }, 'repair-withdraw', '先退回机台可退余额'));
    }
    return blocked(result.reason);
  };
  if (s.boxes) return goal('继续搜箱，整箱揭晓后材料才入库', 'h1', 'search', '<button type="button" data-action="nav" data-arg="search" data-testid="repair-search">继续搜箱</button>');
  if (s.firstRepair.calibration.status === 'pending') return commandGoal({ type: 'CompleteCalibration', calibrationId: s.firstRepair.calibration.snapshot.id }, '完成已保存校准', 'repair-complete');
  const part = v.parts.find(p => p.status !== 'consumed');
  if (part?.reclaim) return commandGoal(part.reclaim, `按原实收取回${part.label}原件`, 'repair-reclaim', part.role);
  if (part?.repair) return commandGoal(part.repair, `用仓库原件修好${part.label}`, 'repair-part', part.role);
  if (!v.boxBought) return commandGoal({ type: 'BuyFirstRepairBox' }, '购买教学旧货箱 · 12币', 'repair-box');
  if (!v.complete) return goal('核对开台准备原件位置，继续完成修理', '.first-repair h2');
  const calibration = trial(ctx, { type: 'StartCalibration' });
  if (!s.firstRepair.teachingInsert || (!calibration.ok && calibration.code === 'E_INSUFFICIENT_CREDITS')) return commandGoal({ type: 'InsertCoins', amountMinor: 100 }, '向水果机投入1币，可退回；满足条件后确认校准', 'repair-insert');
  if (!calibration.ok) return blocked(calibration.reason);
  return commandGoal({ type: 'StartCalibration' }, '确认首次校准 · 消耗水果机1币', 'repair-calibrate');
}

export function renderRepairGoal(ctx: Ctx): string {
  const goal = repairGoal(ctx);
  if (!goal) return '';
  const v2 = ctx.state !== null && ctx.state.firstRepair.mode === 'required' && ctx.state.firstRepair.version === 2;
  const label = v2 ? tutorialPhaseLabel(ctx) : `开台准备 ${goal.progress}/3`;
  return `<aside class="repair-goal" data-testid="repair-goal" data-repair-progress="${goal.progress}" aria-label="当前${v2 ? '修理机器' : '开台准备'}目标"><span>${label}</span>
    <strong>${esc(goal.text)}</strong></aside>`;
}

function action(ctx: Ctx, body: CommandBody, name: string, label: string, arg = ''): string {
  const t = trial(ctx, body);
  return `<button type="button" data-action="${name}" data-arg="${esc(arg)}" data-testid="${name}${arg ? `-${esc(arg)}` : ''}"${t.ok ? '' : ' disabled'}>${esc(label)}</button>${t.ok ? '' : `<p class="reason">${esc(t.reason)}</p>`}`;
}

/** #147：修理页不再放一次性修理键；指向与普通组件相同的真实安装路径。 */
function repairHowTo(_ctx: Ctx): string {
  return '<p class="repair-howto" data-testid="repair-howto">去“待装零件”选中这件 → 点机柜顶部“机芯修理位” → 确认安装。</p>';
}

function detailOf(ctx: Ctx, status: string, location: string): string {
  return status === 'unissued' ? '旧货箱尚未购买' : status === 'consumed' ? '原件已消耗，修理完成' : location === 'custody' ? '原件在杂货铺保管' : location === 'box' ? '已揭晓，等待整箱入库' : '原件在仓库';
}

/** 首修教程：运转旧马达 + 供电两行；0/2 起按阶段显示真实进度、教学首抽与第一笔生意。 */
function renderRepairV2(ctx: Ctx, opts: { openHistory?: boolean; allowRepair?: boolean }): string {
  const s = ctx.state!;
  const goal = repairGoal(ctx);
  const v = firstRepairView(s);
  const progress = tutorialProgress(s);
  const sold = tutorialSale(s);
  const drive = v.parts.find(p => p.role === 'drive');
  const power = v.parts.find(p => p.role === 'power');
  if (power === undefined) return '';
  const driveArt = drive?.origin == null ? '' : knownItemVisual(drive.origin.defId, drive.origin.quality, 'material', 48);
  const driveRow = drive === undefined ? '' : `<li data-testid="repair-row-drive" data-repair-status="${drive.status}"><h3>运转</h3><div class="repair-art">${driveArt}</div>
    <p>所需：${esc(itemName(ctx.config, REPAIR_PARTS.drive.defId))}（${qualityBadge(REPAIR_PARTS.drive.quality)}）</p><p>${esc(detailOf(ctx, drive.status, drive.location))}${drive.origin ? ` · ${esc(drive.origin.itemId)}` : ''}</p>
    ${drive.repair && opts.allowRepair === true ? repairHowTo(ctx) : ''}</li>`;
  const powerArt = power.origin === null ? itemVisual({ kind: 'unknown', size: 48 }) : knownItemVisual(power.origin.defId, power.origin.quality, 'material', 48);
  const requirement = `${esc(itemName(ctx.config, REPAIR_PARTS.power.defId))}（${qualityBadge(REPAIR_PARTS.power.quality)}）`;
  // 供电还不可装时给同位的真实禁用键：引导能贴住这一行，并把“为什么”读给玩家。
  const powerMissingReason = power.hidden
    ? '供电配件还在箱里，先到搜箱页揭晓'
    : power.location === 'box'
      ? '供电配件还在箱里，先到搜箱页揭晓'
      : power.origin === null
        ? '供电还缺一件：先回店铺，出门去杂货铺买旧货箱'
        : '供电配件现在还装不上，先看看本行原因';
  const powerPlaceholder = power.status !== 'consumed' && power.repair === null && power.reclaim === null
    ? `<p class="reason" data-testid="repair-power-missing">${esc(powerMissingReason)}</p>`
    : '';
  const powerRow = `<li data-testid="repair-row-power" data-repair-status="${power.status}"${powerPlaceholder === '' ? '' : ` aria-disabled="true" title="${esc(powerMissingReason)}"`}><h3>供电</h3><div class="repair-art">${powerArt}</div>
    <p>所需：${requirement}</p><p>${esc(detailOf(ctx, power.status, power.location))}${power.origin ? ` · ${esc(power.origin.itemId)}` : ''}</p>
    ${power.repair && opts.allowRepair === true ? repairHowTo(ctx) : ''}
    ${power.reclaim && opts.allowRepair === true ? action(ctx, power.reclaim, 'repair-reclaim', `原物取回 ${money(power.reclaimMinor!, ctx.scale)} 币`, 'power') : ''}
    ${opts.allowRepair === true ? powerPlaceholder : ''}</li>`;
  // 先装运转件，再发现供电缺件：install-drive 阶段只留“待检查”，不提前显示红色缺件。
  const hidePower = tutorialPhase(s) === 'install-drive';
  const powerDisplay = hidePower
    ? '<li data-testid="repair-row-power" data-repair-status="pending"><h3>供电</h3><p class="muted">待检查：先装好运转旧马达，再确认供电。</p></li>'
    : powerRow;
  const box = hidePower
    ? ''
    : v.boxBought
      ? `<p>旧货箱已购${v.boxCompleted ? '，供电配件与可分隔零件盒已整箱入库' : '，搜箱进行中；到搜箱页继续揭晓'}。</p>`
      : '<p>12 币旧货箱在杂货铺“淘货”页；箱子里固定有一件供电配件和一件可分隔零件盒，只此一次。</p>';
  const spin = s.firstRepair.mode === 'required' && s.firstRepair.version === 2 ? s.firstRepair.teachingSpin : null;
  const trialRecord = spin === null
    ? '<p>教学首抽尚未开始：修好后投 1 币、只押苹果 1 分、按启动，固定苹果 20。</p>'
    : spin.complete === null
      ? '<p>教学首抽已启动，等待停灯入库；结果固定苹果 20。</p>'
      : `<p data-testid="tutorial-spin-done">教学首抽已入库：1 分 → 苹果 20（真实投币、押分、跑灯与停格，不是校准确认）。当前可用 ${v.availableWhole} 苹果。</p><button type="button" data-action="repair-story"${v.fruitLanded ? '' : ' disabled'}>查看06 · 真苹果</button>`;
  const saleRecord = sold === null
    ? ''
    : `<p data-testid="tutorial-sale-done">第一笔生意已完成：散卖 ${sold.qty} 个苹果，到账 ${money(sold.amountMinor, ctx.scale)} 币。</p>`;
  const driveDone = drive === undefined || drive.status === 'consumed';
  const intro = v.complete ? '这台水果机已经修好，可以投币试机。' : driveDone ? '这台水果机还缺一件供电配件。' : '这台水果机先缺一件运转旧马达。';
  const body = `<h2>修理机器</h2><p class="repair-explain">维修＝修好坏件；改装＝换更好的件。${intro}</p>
    <ul class="repair-parts">${driveRow}${powerDisplay}</ul>${box}${trialRecord}${saleRecord}
    <p class="muted">教程只买这一次旧货箱；正常经营后箱子随机产出。</p>`;
  const title = sold !== null ? '修理机器已完成' : tutorialPhaseLabel(ctx);
  if (sold !== null) {
    return `<details class="first-repair repair-history" data-testid="first-repair"${opts.openHistory === true ? ' open' : ''}><summary>${title} · 教学首抽与第一笔生意</summary><div class="repair-details">${body}</div></details>`;
  }
  return `<section class="first-repair repair-current" data-testid="first-repair" data-repair-progress="${progress}"><h2>${title}</h2><p>${esc(goal?.text ?? '按提示继续修理机器')}</p><details class="repair-history"${opts.openHistory === true ? ' open' : ''}><summary aria-label="查看运转旧马达、供电配件与试机记录">修理机器详情</summary><div class="repair-details">${body}</div></details></section>`;
}

/** 单一原生消费者：改装与水果机共享真实进度、命令试算和所有权。 */
export function renderFirstRepair(ctx: Ctx, opts: { omitCurrentAction?: boolean; openHistory?: boolean; hideGoalAction?: boolean; allowRepair?: boolean } = {}): string {
  const s = ctx.state;
  if (!s) return '';
  if (s.firstRepair.mode === 'required' && s.firstRepair.version === 2) return renderRepairV2(ctx, opts);
  const v = firstRepairView(s);
  if (v.mode === 'legacy') return '<p data-testid="repair-legacy">历史水果机可继续经营；未领取本次三部位开台准备与20苹果校准。</p>';
  // 改装页把当前目标动作放在夹板主按钮位：纸内不再输出同一个命中区（每步只有一个可操作 DOM）。
  const goal = repairGoal(ctx);
  const suppressed = (name: string, arg = ''): boolean =>
    opts.hideGoalAction === true && goal !== null && goal.selector === `[data-testid=${name}${arg === '' ? '' : `-${arg}`}]`;
  const act = (name: string, body: CommandBody, label: string, arg = ''): string => (suppressed(name, arg) ? '' : action(ctx, body, name, label, arg));
  const rows = v.parts.map(p => {
    const detail = p.hidden ? '箱内尚未揭晓' : p.status === 'unissued' ? '旧货箱尚未购买' : p.status === 'consumed' ? '原件已消耗，维修完成' : p.location === 'custody' ? '原件在杂货铺保管' : p.location === 'box' ? '已揭晓，等待整箱入库' : '原件在仓库';
    const art = p.origin === null ? itemVisual({ kind: 'unknown', size: 48 }) : knownItemVisual(p.origin.defId, p.origin.quality, 'material', 48);
    const requirement = p.hidden ? '箱内尚未揭晓' : `${esc(itemName(ctx.config, REPAIR_PARTS[p.role].defId))}（${qualityBadge(REPAIR_PARTS[p.role].quality)}）`;
    return `<li data-testid="repair-row-${p.role}" data-repair-status="${p.status}"><h3>${esc(p.label)}</h3><div class="repair-art">${art}</div><p>所需：${requirement}</p><p>${detail}${p.origin ? ` · ${esc(p.origin.itemId)}` : ''}</p>
      ${p.repair ? act('repair-part', p.repair, `免费修理${p.label}（消耗原件）`, p.role) : ''}
      ${p.reclaim ? act('repair-reclaim', p.reclaim, `原物取回 ${money(p.reclaimMinor!, ctx.scale)} 币`, p.role) : ''}</li>`;
  }).join('');
  const box = v.boxBought ? `<p>教学旧货箱已购${v.boxCompleted ? '，两件已入库' : '，搜箱进行中'}。</p>${!v.boxCompleted && !suppressed('repair-search') ? '<button type="button" data-action="nav" data-arg="search" data-testid="repair-search">继续搜箱</button>' : ''}`
    : act('repair-box', { type: 'BuyFirstRepairBox' }, '购买教学旧货箱 · 12 币');
  const f = s.firstRepair;
  if (f.mode !== 'required' || f.version !== 1) return '';
  const c = f.calibration;
  const calibration = c.status === 'completed'
    ? `<p data-testid="calibration-completed">首次校准已提交：1币 → 20苹果（只发一次）。这是教学校准，不是正式开奖；接下来去水果机自己押分、按启动。当前可用 ${v.availableWhole} 苹果，经营已开放。</p><button type="button" data-action="repair-story"${v.fruitLanded ? '' : ' disabled'}>查看06 · 真苹果</button>${v.fruitLanded ? '' : '<p>苹果已用完；历史发放记录仍保留。</p>'}`
    : c.status === 'pending'
      ? `<p data-testid="calibration-pending">1币已从水果机扣除，20苹果尚待结算；不会再次扣款。</p>${act('repair-complete', { type: 'CompleteCalibration', calibrationId: c.snapshot.id }, '完成已保存校准')}`
      : `<p>三修 ${v.complete ? '3/3完成' : '尚未完成'}；教学投币${f.teachingInsert ? '已提交（退款不抹去此记录）' : '尚未提交'}。</p>
        ${act('repair-insert', { type: 'InsertCoins', amountMinor: 100 }, '真实投1币（可退）')}
        ${act('repair-withdraw', { type: 'WithdrawCoins' }, '退回机台可退余额')}
        ${act('repair-calibrate', { type: 'StartCalibration' }, '确认首次校准 · 消耗水果机1币')}`;
  const body = `<h2>05 · 三部位开台准备</h2><p>供电 → 运转 → 出果。原件可卖；按实际实收价取回同一件。首次校准入库后开放普通箱、增强安装与经营支出。</p><ul>${rows}</ul>${box}${calibration}<p data-testid="self-taste-disabled">07 自食尚未启用，不消耗苹果；可以继续经营。</p>`;
  if (v.completed) return `<details class="first-repair repair-history" data-testid="first-repair"${opts.openHistory === true ? ' open' : ''}><summary>开台准备已完成 · 校准记录与06</summary><div class="repair-details">${body}</div></details>`;
  const current = opts.omitCurrentAction === true ? '' : goal?.control ?? '';
  return `<section class="first-repair repair-current" data-testid="first-repair"><h2>开台准备 ${v.parts.filter(p => p.status === 'consumed').length}/3</h2><p>${esc(goal?.text ?? '核对开台准备进度')}</p>${current === '' ? '' : `<div class="repair-current-action">${current}</div>`}<details class="repair-history"${opts.openHistory === true ? ' open' : ''}><summary aria-label="查看部位、原件与校准详情">开台准备详情</summary><div class="repair-details">${body}</div></details></section>`;
}

export function repairSaleNote(ctx: Ctx, ids: readonly string[], unitPrice: number | null): string {
  if (!ctx.state) return '';
  return repairSalePreview(ctx.state, ids, unitPrice).map(p => `<p data-testid="repair-sale-note">此原件用于${p.label}维修，本次实际到账 ${money(p.receivedMinor, ctx.scale)} 币；店内保留同一原物，随时按本次实收 ${money(p.receivedMinor, ctx.scale)} 币取回。售款不冻结，仍可继续卖出。</p>`).join('');
}

export function renderRepairCustody(ctx: Ctx): string {
  if (!ctx.state) return '';
  const v = firstRepairView(ctx.state);
  const held = v.parts.filter(p => p.reclaim !== null);
  if (v.mode === 'legacy' || held.length === 0) return '';
  return `<section data-testid="repair-custody"><h2>修理机器原件保管处</h2><p>不受本轮清单影响；取回不补额度、不重置轮次。</p>${held.length ? held.map(p => `<div data-key="custody-${esc(p.role)}"><div class="repair-art">${knownItemVisual(p.origin!.defId, p.origin!.quality, 'material', 48)}</div><p>${esc(itemName(ctx.config, p.origin!.defId))} · ${esc(p.origin!.itemId)} · 原实收 ${money(p.reclaimMinor!, ctx.scale)} 币</p>${action(ctx, p.reclaim!, 'repair-reclaim', '按原实收取回同一件', p.role)}</div>`).join('') : '<p>当前没有在店保管的修理机器原件。</p>'}</section>`;
}
