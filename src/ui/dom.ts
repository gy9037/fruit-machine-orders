// 最小 DOM 同步：把新 HTML 就地合并到现有节点，保留元素身份（焦点、按下中的点击、滚动位置）。
// 计时每 250ms 刷新一次画面；整块替换会吞掉点击并丢失焦点，因此逐节点比对属性与文本。
// 同一父节点下带 data-key 的子元素按键匹配；聚焦中的输入框不覆盖其值；data-keep 子树不改动。

function sameNode(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType !== Node.ELEMENT_NODE) return true;
  const ea = a as Element;
  const eb = b as Element;
  return ea.tagName === eb.tagName && ea.getAttribute('data-key') === eb.getAttribute('data-key');
}

function syncAttributes(from: Element, to: Element): void {
  // details 的展开是浏览器持有的局部阅读状态，经营计时重绘不能把它合上。
  for (const attr of [...from.attributes]) {
    if (from.tagName === 'DETAILS' && attr.name === 'open') continue;
    if (!to.hasAttribute(attr.name)) from.removeAttribute(attr.name);
  }
  for (const attr of [...to.attributes]) if (from.getAttribute(attr.name) !== attr.value) from.setAttribute(attr.name, attr.value);
}

function syncFormState(from: Element, to: Element): void {
  if (from instanceof HTMLInputElement && to instanceof HTMLInputElement) {
    if (from.type === 'checkbox' || from.type === 'radio') {
      from.checked = to.hasAttribute('checked');
    } else if (from.type !== 'file' && from.ownerDocument.activeElement !== from) {
      const next = to.getAttribute('value') ?? '';
      if (from.value !== next) from.value = next;
    }
  }
}

function morphNode(from: Node, to: Node): void {
  if (from.nodeType === Node.TEXT_NODE || from.nodeType === Node.COMMENT_NODE) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue;
    return;
  }
  const fe = from as Element;
  const te = to as Element;
  syncAttributes(fe, te);
  syncFormState(fe, te);
  if (fe.hasAttribute('data-keep')) return;
  morphChildren(fe, te);
}

export function morphChildren(from: Element, to: Element): void {
  const next = [...to.childNodes];
  let cursor: ChildNode | null = from.firstChild;
  for (const target of next) {
    let match: ChildNode | null = null;
    const key = target.nodeType === Node.ELEMENT_NODE ? (target as Element).getAttribute('data-key') : null;
    if (key !== null) {
      for (let n: ChildNode | null = cursor; n !== null; n = n.nextSibling) {
        if (sameNode(n, target)) {
          match = n;
          break;
        }
      }
    } else if (cursor !== null && sameNode(cursor, target)) {
      match = cursor;
    }
    if (match === null) {
      from.insertBefore(target.cloneNode(true), cursor);
      continue;
    }
    if (match !== cursor) from.insertBefore(match, cursor);
    morphNode(match, target);
    cursor = match.nextSibling;
  }
  while (cursor !== null) {
    const rest: ChildNode | null = cursor.nextSibling;
    from.removeChild(cursor);
    cursor = rest;
  }
}

const parser = (doc: Document): HTMLTemplateElement => doc.createElement('template');

/** 把 html 合并为 el 的内容。 */
export function patch(el: Element, html: string): void {
  const tpl = parser(el.ownerDocument);
  tpl.innerHTML = html;
  const holder = el.ownerDocument.createElement(el.tagName);
  holder.append(tpl.content);
  morphChildren(el, holder);
}

export const FOCUSABLE = 'button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
