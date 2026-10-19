// 存储适配器接口、Web Storage 包装与内存实现（docs/plan/06-tech.md §8.1）。
// 内存实现可注入写入失败、写入结果未知、回读失败与回读内容篡改，供 L5 存档测试使用。

export type StorageWriteResult = { ok: true } | { ok: false; error: string };

export interface StorageAdapter {
  /** 读取失败（如存储不可访问）时抛错；调用方据此判断“结果不确定”。 */
  read(key: string): string | null;
  /** 明确失败（配额等）返回 ok:false；抛错表示结果未知。 */
  write(key: string, value: string): StorageWriteResult;
  remove(key: string): void;
  keys(): string[];
}

/** 写入钩子返回值：ok 正常；fail 不写并返回失败；throw 不写并抛错；throw-after-write 写入后抛错（结果未知但已落盘）。 */
export type WriteFault = 'ok' | 'fail' | 'throw' | 'throw-after-write';

export interface MemoryStorageOptions {
  /** 测试用：模拟配额已满或写入失败（返回 ok:false）。 */
  failWrites?: boolean;
  /** 测试用：模拟写入结果未知（write 抛错）。 */
  throwOnWrite?: boolean;
}

export class MemoryStorage implements StorageAdapter {
  private readonly data = new Map<string, string>();
  failWrites: boolean;
  throwOnWrite: boolean;
  writes = 0;
  /** 按键注入写入故障；未设置时按 failWrites／throwOnWrite。 */
  onWrite: ((key: string, value: string) => WriteFault) | null = null;
  /** 按键改写或阻断读取（抛错）；参数为实际存储的内容。 */
  onRead: ((key: string, stored: string | null) => string | null) | null = null;

  constructor(options: MemoryStorageOptions = {}) {
    this.failWrites = options.failWrites ?? false;
    this.throwOnWrite = options.throwOnWrite ?? false;
  }

  read(key: string): string | null {
    const stored = this.data.get(key) ?? null;
    return this.onRead === null ? stored : this.onRead(key, stored);
  }

  write(key: string, value: string): StorageWriteResult {
    const fault: WriteFault = this.onWrite?.(key, value) ?? (this.throwOnWrite ? 'throw' : this.failWrites ? 'fail' : 'ok');
    if (fault === 'throw') throw new Error('memory storage write outcome unknown');
    if (fault === 'fail') return { ok: false, error: 'memory storage write disabled' };
    this.writes++;
    this.data.set(key, value);
    if (fault === 'throw-after-write') throw new Error('memory storage write outcome unknown');
    return { ok: true };
  }

  remove(key: string): void {
    this.data.delete(key);
  }

  keys(): string[] {
    return [...this.data.keys()];
  }

  /** 测试用：绕过钩子直接放置原文（模拟损坏或旧版本存档）。 */
  put(key: string, value: string): void {
    this.data.set(key, value);
  }

  /** 测试用：绕过钩子读取原文。 */
  peek(key: string): string | null {
    return this.data.get(key) ?? null;
  }
}

/** 浏览器 localStorage／sessionStorage 包装。setItem 抛错（配额满、隐私模式）视为明确失败：单键写入原子，抛错时未写入。 */
export function webStorageAdapter(storage: Storage): StorageAdapter {
  return {
    read: (key) => storage.getItem(key),
    write(key, value) {
      try {
        storage.setItem(key, value);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    remove: (key) => storage.removeItem(key),
    keys() {
      const out: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k !== null) out.push(k);
      }
      return out;
    },
  };
}
