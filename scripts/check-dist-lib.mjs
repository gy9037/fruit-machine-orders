// check-dist 的判定逻辑（供脚本与测试共用）。
// 只放行 SVG／HTML 中真实开始标签上的命名空间声明属性 xmlns="http://www.w3.org/2000/svg"（浏览器不会请求它）；
// 同一地址出现在 script／style／注释／文本、src／href／url()／JS 字符串／fetch 等任何其他位置都视为外部引用。
import { inflateSync } from 'node:zlib';

const SVG_NS = 'http://www.w3.org/2000/svg';
const URL_PATTERN = /https?:\/\/[^\s"'`)<>]+/g;
/** 内容不是标记的区域：注释、CDATA、script／style 元素正文。 */
const OPAQUE = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|(<(script|style)\b[^>]*>)[\s\S]*?(?:<\/\2\s*>|$)/gi;
const START_TAG = /<[A-Za-z][^\s/>]*((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
const ATTRIBUTE = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|[^\s"'=<>`]+))?/g;

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// 保守识别上限，不是素材有效性标准；超限保留原扫描，不获得元数据例外。
const MAX_PNG_RAW_BYTES = 64 * 1024 * 1024;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 只识别一个保守 PNG 子集：8-bit RGB/RGBA、非交错、IHDR/caBX/连续IDAT/IEND。
 * W3C PNG3 §5/§11；C2PA 2.2 A.3.2 定义 caBX 为不参与像素显示的附属清单块。
 * 只返回该块的数据范围；不认证 C2PA 签名，也不忽略其他字节或 PNG 变体。
 * 任一检查不满足返回 null，调用方仍扫描整个原文件。
 */
function pngMetadataRange(bytes) {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let offset = 8, rawSize = 0, rowSize = 0, height = 0, metadata = null, ended = false;
  const idats = [];
  while (offset < bytes.length) {
    if (bytes.length - offset < 12) return null;
    const length = bytes.readUInt32BE(offset), start = offset + 8, end = start + length;
    if (length > 0x7fffffff || end + 4 > bytes.length) return null;
    const type = bytes.toString('latin1', offset + 4, start);
    if (crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return null;
    if (offset === 8 && type !== 'IHDR') return null;
    if (type === 'IHDR') {
      if (offset !== 8 || length !== 13) return null;
      const width = bytes.readUInt32BE(start);
      height = bytes.readUInt32BE(start + 4);
      const color = bytes[start + 9];
      if (!width || !height || width > 0x7fffffff || height > 0x7fffffff ||
          bytes[start + 8] !== 8 || (color !== 2 && color !== 6) ||
          bytes[start + 10] !== 0 || bytes[start + 11] !== 0 || bytes[start + 12] !== 0) return null;
      rowSize = 1 + width * (color === 2 ? 3 : 4);
      rawSize = rowSize * height;
      if (!Number.isSafeInteger(rawSize) || rawSize > MAX_PNG_RAW_BYTES) return null;
    } else if (type === 'caBX') {
      if (metadata !== null || idats.length || !length) return null;
      metadata = [start, end];
    } else if (type === 'IDAT') {
      idats.push(bytes.subarray(start, end));
    } else if (type === 'IEND') {
      if (length !== 0 || !idats.length || end + 4 !== bytes.length) return null;
      ended = true;
    } else return null;
    offset = end + 4;
  }
  if (!ended || metadata === null || !/https?:\/\//.test(bytes.toString('utf8', ...metadata))) return null;
  // 只有确有待豁免 URL 才解压；限额、精确长度、输入消耗量与行过滤值同时核对。
  try {
    const compressed = Buffer.concat(idats);
    const decoded = inflateSync(compressed, { maxOutputLength: rawSize, info: true });
    if (decoded.buffer.length !== rawSize || decoded.engine.bytesWritten !== compressed.length) return null;
    for (let y = 0; y < height; y++) if (decoded.buffer[y * rowSize] > 4) return null;
  } catch {
    return null;
  }
  return metadata;
}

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
export function externalRefs(file, input) {
  let text;
  if (typeof input === 'string') text = input;
  else {
    const bytes = Buffer.from(input);
    text = bytes.toString('utf8');
    if (/\.png$/i.test(file) && /https?:\/\//.test(text)) {
      const metadata = pngMetadataRange(bytes);
      // 只改本次扫描的副本；原文件/调用方字节不变。
      if (metadata !== null) text = bytes.fill(32, ...metadata).toString('utf8');
    }
  }
  const allowed = /\.(svg|html?)$/i.test(file) ? xmlnsValueIndexes(text) : new Set();
  const hits = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    if (match[0] === SVG_NS && allowed.has(match.index)) continue;
    hits.push(match[0]);
  }
  return hits;
}
