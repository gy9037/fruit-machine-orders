// 存储适配器接口与内存实现。localStorage 实现、信封、双槽与迁移在 T5（docs/plan/06-tech.md §8）。

export type StorageWriteResult = { ok: true } | { ok: false; error: string };

export interface StorageAdapter {
  read(key: string): string | null;
  write(key: string, value: string): StorageWriteResult;
  remove(key: string): void;
  keys(): string[];
}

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

  constructor(options: MemoryStorageOptions = {}) {
    this.failWrites = options.failWrites ?? false;
    this.throwOnWrite = options.throwOnWrite ?? false;
  }

  read(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  write(key: string, value: string): StorageWriteResult {
    if (this.throwOnWrite) throw new Error('memory storage write outcome unknown');
    if (this.failWrites) return { ok: false, error: 'memory storage write disabled' };
    this.writes++;
    this.data.set(key, value);
    return { ok: true };
  }

  remove(key: string): void {
    this.data.delete(key);
  }

  keys(): string[] {
    return [...this.data.keys()];
  }
}
