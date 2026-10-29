// #141 R8：`?fresh=1` 清档入口只清本 origin 的 fmo:* 键，并在重载前去掉参数。
import { describe, expect, it } from 'vitest';
import { freshResetTarget, isAppStorageKey } from '../src/app/fresh';

describe('#141 R8 清档入口', () => {
  it('fresh=1 返回去掉参数的同地址，保留其他查询参数与哈希', () => {
    expect(freshResetTarget('http://127.0.0.1:18772/?fresh=1')).toBe('http://127.0.0.1:18772/');
    expect(freshResetTarget('http://127.0.0.1:18772/?fresh=1&x=2#/page')).toBe('http://127.0.0.1:18772/?x=2#/page');
  });

  it('没有 fresh=1 或不是 fresh=1 时不清档', () => {
    expect(freshResetTarget('http://127.0.0.1:18772/')).toBeNull();
    expect(freshResetTarget('http://127.0.0.1:18772/?fresh=0')).toBeNull();
    expect(freshResetTarget('http://127.0.0.1:18772/?fresh')).toBeNull();
  });

  it('只匹配本应用的存储键', () => {
    for (const key of ['fmo:v1:slotA', 'fmo:v1:slotB', 'fmo:v1:ui', 'fmo:v1:guide', 'fmo:v1:head']) expect(isAppStorageKey(key)).toBe(true);
    for (const key of ['other:v1:slotA', 'fmox', 'fmo', '']) expect(isAppStorageKey(key)).toBe(false);
  });
});
