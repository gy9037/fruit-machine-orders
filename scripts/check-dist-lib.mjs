// check-dist 的判定逻辑（供脚本与测试共用）。
// 只放行 SVG／HTML 中真正的命名空间声明属性 xmlns="http://www.w3.org/2000/svg"（浏览器不会请求它）；
// 同一地址出现在 src／href／url()／JS 字符串／fetch 等任何其他位置都视为外部引用。

const SVG_NS = 'http://www.w3.org/2000/svg';
const URL_PATTERN = /https?:\/\/[^\s"'`)<>]+/g;

/** 该命中是否为标记文件中的 xmlns 属性值：前面紧接（空白）xmlns=" 或 xmlns='，后面紧接同一引号。 */
function isXmlnsAttribute(text, index, url) {
  if (url !== SVG_NS) return false;
  const quote = text[index - 1];
  if (quote !== '"' && quote !== "'") return false;
  if (text[index + url.length] !== quote) return false;
  return /\sxmlns\s*=\s*$/.test(text.slice(Math.max(0, index - 16), index - 1));
}

/** 返回文件中的外部引用（http(s) 地址）；file 用于判断文件类型。 */
export function externalRefs(file, text) {
  const markup = /\.(svg|html?)$/i.test(file);
  const hits = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    if (markup && isXmlnsAttribute(text, match.index, match[0])) continue;
    hits.push(match[0]);
  }
  return hits;
}
