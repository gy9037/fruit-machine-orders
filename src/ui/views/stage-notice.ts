// #209 第一阶段完成提示。只说达成事实，不写产出、售出或资金。
// 「知道了」提交 AcknowledgeGrowthStage。「回看 / 关闭」只翻界面开关，不发命令。
import { GROWTH_STAGE_NOTICE_COPY, stageNoticeFor } from '../../domain/growth';
import type { StageNotice } from '../../domain/growth';
import type { Ctx } from '../ctx';
import { esc } from '../format';

const COPY = GROWTH_STAGE_NOTICE_COPY;

function card(notice: StageNotice, review: boolean): string {
  const title = review ? `${notice.title}${COPY.reviewMark}` : notice.title;
  const claim = !review && notice.rewardPending
    ? `<button type="button" class="growth-stage-claim" data-action="growth-go" data-arg="growth" data-testid="growth-stage-claim">${esc(COPY.claim)}</button>`
    : '';
  const ack = review
    ? `<button type="button" class="growth-stage-close" data-action="growth-stage-review" data-stage="R4" data-testid="growth-stage-review-close">${esc(COPY.close)}</button>`
    : `<button type="button" class="growth-stage-ack" data-action="growth-stage-ack" data-stage="R4" data-testid="growth-stage-ack">${esc(COPY.ack)}</button>`;
  const key = review ? ' data-key="growth-stage-review"' : '';
  return `<aside class="growth-stage-notice${review ? ' is-review' : ' is-live'}"${key} data-testid="${review ? 'growth-stage-notice-review' : 'growth-stage-notice'}" data-stage="R4" data-review="${review ? 'true' : 'false'}" role="status">
    <h4 data-testid="${review ? 'growth-stage-notice-review-title' : 'growth-stage-notice-title'}">${esc(title)}</h4>
    <p class="growth-stage-notice-body" data-testid="${review ? 'growth-stage-notice-review-body' : 'growth-stage-notice-body'}">${esc(notice.body)}</p>
    <p class="growth-stage-notice-hook" data-testid="${review ? 'growth-stage-notice-review-hook' : 'growth-stage-notice-hook'}">${esc(notice.hook)}</p>
    <div class="growth-stage-notice-actions">${ack}${claim}</div>
  </aside>`;
}

/** 挂在成长摘要旁边。stageR4 已写入且还没看过时才有。离开店铺的抽屉页不渲染，避免压在弹层后面。 */
export function renderLiveStageNotice(ctx: Ctx): string {
  if (ctx.state === null) return '';
  if (ctx.ui?.page !== undefined && ctx.ui.page !== 'scene') return '';
  const notice = stageNoticeFor(ctx.state);
  if (!notice.visible) return '';
  return card(notice, false);
}

/** 任务页 R4 那一行的「回看」。不改存档。 */
export function renderStageReviewButton(ctx: Ctx): string {
  if (ctx.state?.growth.stageR4 === null || ctx.state === null) return '';
  const pressed = ctx.ui?.growthStageReview === true;
  return `<button type="button" class="task-link growth-stage-review" data-action="growth-stage-review" data-stage="R4" data-testid="growth-stage-review" aria-pressed="${pressed ? 'true' : 'false'}">${esc(COPY.review)}</button>`;
}

/** 回看卡。只在界面开关打开时放进任务弹层。 */
export function renderStageNoticeReview(ctx: Ctx): string {
  if (ctx.state?.growth.stageR4 === null || ctx.state === null || ctx.ui?.growthStageReview !== true) return '';
  return card(stageNoticeFor(ctx.state), true);
}
