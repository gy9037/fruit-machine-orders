// 存档校验和：FNV-1a 32 位（十六进制 8 位）。只用于发现截断与意外损坏，不防篡改（docs/plan/06-tech.md §8.2）。

export function fnv1a32(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
