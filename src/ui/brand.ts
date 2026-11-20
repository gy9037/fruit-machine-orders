// #276 对外游戏名。店名「荣记修理铺」不在这里，场景招牌和开场旁白继续用原来的字。
// 英文正式名未定，不在这里翻译。

export const GAME_TITLE = '这台水果机不对劲';

/** 浏览器标签。index.html 的 <title> 写同一句，测试核对两边一致。 */
export const DOCUMENT_TITLE = `${GAME_TITLE} · 试玩版`;

export const BRAND_TAGLINE = '荣记修理铺的故事';

/** 标题卡停留，然后淡出。减少动态时只停留、不淡出。 */
export const BRAND_HOLD_MS = 2500;
export const BRAND_FADE_MS = 400;

const NOBRAND_PARAM = 'nobrand';

export function brandSuppressed(href: string): boolean {
  try {
    return new URL(href).searchParams.get(NOBRAND_PARAM) === '1';
  } catch {
    return false;
  }
}

/** 加载占位：游戏名在上，进度句在下。配置错误不走这里。 */
export function bootMarkup(): string {
  return `<div class="boot-screen"><h1 class="boot-title">${GAME_TITLE}</h1><p class="boot">正在加载进度…</p></div>`;
}

export interface BrandClock {
  href: string;
  setTimeout: (fn: () => void, ms: number) => unknown;
  matchMedia: (query: string) => { matches: boolean };
}

function reducedMotion(clock: BrandClock): boolean {
  return clock.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * 进店标题卡，挂在 document.body，不放进 #app。
 * 不接点击、不接键盘、不抢焦点；卡本身对读屏隐藏，另用一条 status 报一次游戏名。
 * `?nobrand=1` 不挂（截图脚本用）。返回卡元素；被抑制或已经挂过则返回 null。
 */
export function mountBrandCard(doc: Document = document, clock?: Partial<BrandClock>): HTMLElement | null {
  const view = doc.defaultView;
  const href = clock?.href ?? view?.location?.href ?? '';
  if (brandSuppressed(href)) return null;
  if (doc.querySelector('.brand-card') !== null) return null;

  const schedule = clock?.setTimeout ?? (view ? view.setTimeout.bind(view) : null);
  const media = clock?.matchMedia ?? (view ? view.matchMedia.bind(view) : null);
  if (schedule === null || media === null) return null;
  const live: BrandClock = { href, setTimeout: schedule, matchMedia: media };

  const card = doc.createElement('div');
  card.className = 'brand-card';
  card.setAttribute('aria-hidden', 'true');
  const title = doc.createElement('p');
  title.className = 'brand-card-title';
  title.dataset.brandTitle = GAME_TITLE;
  title.textContent = GAME_TITLE;
  const sub = doc.createElement('p');
  sub.className = 'brand-card-sub';
  sub.textContent = BRAND_TAGLINE;
  card.append(title, sub);

  const status = doc.createElement('div');
  status.className = 'brand-status';
  status.setAttribute('role', 'status');
  status.textContent = GAME_TITLE;

  doc.body.append(card, status);

  const removeCard = (): void => {
    card.remove();
    status.remove();
  };
  schedule(() => {
    if (reducedMotion(live)) {
      removeCard();
      return;
    }
    card.classList.add('is-leaving');
    schedule(removeCard, BRAND_FADE_MS);
  }, BRAND_HOLD_MS);
  return card;
}
