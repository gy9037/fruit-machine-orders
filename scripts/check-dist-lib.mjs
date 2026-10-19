// check-dist 的判定逻辑（供脚本与测试共用）。
// 只放行 SVG／HTML 中真实开始标签上的命名空间声明属性 xmlns="http://www.w3.org/2000/svg"（浏览器不会请求它）；
// 同一地址出现在 script／style／注释／文本、src／href／url()／JS 字符串／fetch 等任何其他位置都视为外部引用。

const SVG_NS = 'http://www.w3.org/2000/svg';
const URL_PATTERN = /https?:\/\/[^\s"'`)<>]+/g;
/** 内容不是标记的区域：注释、CDATA、script／style 元素正文。 */
const OPAQUE = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|(<(script|style)\b[^>]*>)[\s\S]*?(?:<\/\2\s*>|$)/gi;
const START_TAG = /<[A-Za-z][^\s/>]*((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
const ATTRIBUTE = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|[^\s"'=<>`]+))?/g;

/** 把不透明区域换成等长空格（保留 script／style 开始标签本身），使下标与原文对齐。 */
function maskOpaque(text) {
  return text.replace(OPAQUE, (m, open) => (open ? open + ' '.repeat(m.length - open.length) : ' '.repeat(m.length)));
}

/** 标记文件中真实开始标签上 xmlns="SVG_NS" 属性值的起始下标。 */
function xmlnsValueIndexes(text) {
  const out = new Set();
  for (const tag of maskOpaque(text).matchAll(START_TAG)) {
    const attrs = tag[1];
    const attrsStart = tag.index + tag[0].indexOf(attrs);
    for (const a of attrs.matchAll(ATTRIBUTE)) {
      const value = a[2] ?? a[3];
      if (a[1].toLowerCase() !== 'xmlns' || value !== SVG_NS) continue;
      // 引号内值的位置：属性片段末尾是 `值"` 或 `值'`。
      out.add(attrsStart + a.index + a[0].length - 1 - value.length);
    }
  }
  return out;
}

/** 返回文件中的外部引用（http(s) 地址）；file 用于判断文件类型。 */
export function externalRefs(file, text) {
  const allowed = /\.(svg|html?)$/i.test(file) ? xmlnsValueIndexes(text) : new Set();
  const hits = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    if (match[0] === SVG_NS && allowed.has(match.index)) continue;
    hits.push(match[0]);
  }
  return hits;
}
