// #209 第一阶段完成提示。只说达成事实，不写产出、售出或资金。
// 「知道了」和「回看」的点击接线在 app.ts，这一批不改那个文件。
// 回看用勾选框记住开关：任务页的「回看」和卡片上的「关闭」都是它的 label，未接线也能打开。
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
    ? `<label for="growth-stage-review-R4" class="growth-stage-close" data-action="growth-stage-review" data-stage="R4" data-testid="growth-stage-review-close">${esc(COPY.close)}</label>`
    : `<button type="button" class="growth-stage-ack" data-action="growth-stage-ack" data-stage="R4" data-testid="growth-stage-ack">${esc(COPY.ack)}</button>`;
  return `<aside class="growth-stage-notice${review ? ' is-review' : ' is-live'}" data-testid="${review ? 'growth-stage-notice-review' : 'growth-stage-notice'}" data-stage="R4" data-review="${review ? 'true' : 'false'}" role="status">
    <h4 data-testid="${review ? 'growth-stage-notice-review-title' : 'growth-stage-notice-title'}">${esc(title)}</h4>
    <p class="growth-stage-notice-body" data-testid="${review ? 'growth-stage-notice-review-body' : 'growth-stage-notice-body'}">${esc(notice.body)}</p>
    <p class="growth-stage-notice-hook" data-testid="${review ? 'growth-stage-notice-review-hook' : 'growth-stage-notice-hook'}">${esc(notice.hook)}</p>
    <div class="growth-stage-notice-actions">${ack}${claim}</div>
  </aside>`;
}

/** 挂在成长摘要旁边。stageR4 已写入且还没看过时才有。 */
export function renderLiveStageNotice(ctx: Ctx): string {
  if (ctx.state === null) return '';
  const notice = stageNoticeFor(ctx.state);
  if (!notice.visible) return '';
  return card(notice, false);
}

/** 任务页 R4 那一行的「回看」。不改存档。 */
export function renderStageReviewButton(ctx: Ctx): string {
  if (ctx.state?.growth.stageR4 === null || ctx.state === null) return '';
  const checked = ctx.ui?.growthStageReview ? ' checked' : '';
  return `<span class="growth-stage-review-host"><input type="checkbox" id="growth-stage-review-R4" class="growth-stage-review-toggle" data-testid="growth-stage-review-toggle"${checked} tabindex="-1"><label for="growth-stage-review-R4" class="task-link growth-stage-review" data-action="growth-stage-review" data-stage="R4" data-testid="growth-stage-review">${esc(COPY.review)}</label></span>`;
}

/** 回看卡。放在任务弹层里、滚动区外面，避免被列表裁掉。 */
export function renderStageNoticeReview(ctx: Ctx): string {
  if (ctx.state?.growth.stageR4 === null || ctx.state === null) return '';
  return card(stageNoticeFor(ctx.state), true);
}
