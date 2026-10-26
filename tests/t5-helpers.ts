// T5 测试共用：可注入的 LockManager／BroadcastChannel mock、确定性随机源、存档预置与多标签 Game 工厂。
import { Game } from '../src/app/game';
import type { ChannelFactory, ChannelLike, LockManagerLike } from '../src/app/writer';
import type { GameConfig, GameState } from '../src/domain';
import type { WriterIdentity } from '../src/persistence/envelope';
import { SaveManager } from '../src/persistence/saves';
import { MemoryStorage } from '../src/persistence/storage';
import { bundledLegacyConfigs, sampleConfig } from './helpers';

/** 与 Web Locks exclusive + ifAvailable 语义一致：已被持有时回调收到 null；回调返回的 Promise 结束才释放。 */
export class MockLockManager implements LockManagerLike {
  private readonly held = new Map<string, symbol>();
  requests = 0;

  request(name: string, options: { mode: 'exclusive'; ifAvailable: boolean }, callback: (lock: unknown) => unknown): Promise<unknown> {
    this.requests++;
    if (this.held.has(name)) return Promise.resolve().then(() => callback(null));
    const token = Symbol(name);
    this.held.set(name, token);
    return Promise.resolve()
      .then(() => callback({ name, mode: options.mode }))
      .finally(() => {
        if (this.held.get(name) === token) this.held.delete(name);
      });
  }

  isHeld(name = 'fmo:writer'): boolean {
    return this.held.has(name);
  }

  /** 标签崩溃／关闭：浏览器回收该标签持有的锁。 */
  crash(name = 'fmo:writer'): void {
    this.held.delete(name);
  }
}

/** 同源标签间的广播：异步投递给除发送者外的成员；paused 时丢弃（模拟写者无响应）。 */
export class ChannelHub {
  private readonly members = new Map<string, Set<{ fn: ((m: unknown) => void) | null }>>();
  paused = false;

  factory(): ChannelFactory {
    return (name): ChannelLike => {
      const set = this.members.get(name) ?? new Set();
      this.members.set(name, set);
      const entry: { fn: ((m: unknown) => void) | null } = { fn: null };
      set.add(entry);
      return {
        post: (m) => {
          if (this.paused) return;
          for (const other of set) if (other !== entry) setTimeout(() => other.fn?.(structuredClone(m)), 0);
        },
        listen: (fn) => {
          entry.fn = fn;
        },
        close: () => set.delete(entry),
      };
    };
  }
}

/** 确定性 getRandomValues（xorshift32），按标签名区分。 */
export function fakeRandom(seed: string): Pick<Crypto, 'getRandomValues'> {
  let x = 2166136261;
  for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 16777619) >>> 0;
  return {
    getRandomValues<T extends ArrayBufferView | null>(array: T): T {
      if (array instanceof Uint32Array) {
        for (let i = 0; i < array.length; i++) {
          x ^= x << 13;
          x ^= x >>> 17;
          x ^= x << 5;
          x >>>= 0;
          array[i] = x || 1;
        }
      }
      return array;
    },
  };
}

export const wall = (): number => 1_760_000_000_000;

/** 与浏览器接线一致：随包旧配置可用于四果规则迁移（#103）。 */
export function saveManager(storage: MemoryStorage, config: GameConfig = sampleConfig(), now: () => number = wall): SaveManager {
  return new SaveManager({ storage, config, legacyConfigs: bundledLegacyConfigs(config), gameVersion: 'test', now });
}

/** 直接把状态写入双槽（模拟此前已保存的进度）。 */
export function seedStorage(storage: MemoryStorage, state: GameState, writer: WriterIdentity = { writerId: 'seed', writerGeneration: 1 }, config = sampleConfig()): void {
  const r = saveManager(storage, config).save(state, writer);
  if (r.outcome !== 'committed') throw new Error(`seed 失败：${JSON.stringify(r)}`);
}

export interface TabOptions {
  storage: MemoryStorage;
  locks: LockManagerLike | null;
  hub?: ChannelHub;
  config?: GameConfig;
  tabId: string;
  /** 注入的单调时钟（命令前结清帧间时间）。 */
  now?: () => number;
  today?: () => string;
  /** 存档墙钟（备份键名与 savedAt）；默认固定值。 */
  wallClock?: () => number;
  /** 默认 true；false 模拟生产构建（不在提交前跑不变量断言）。 */
  assertInvariants?: boolean;
}

export function makeTab({ storage, locks, hub, config = sampleConfig(), tabId, now, today, wallClock, assertInvariants = true }: TabOptions): Game {
  return new Game({
    config,
    saves: saveManager(storage, config, wallClock),
    locks,
    channel: hub?.factory() ?? null,
    random: fakeRandom(tabId),
    tabId,
    assertInvariants,
    takeoverTimeoutMs: 50,
    sleep: () => new Promise((resolve) => setTimeout(resolve, 0)),
    ...(now ? { now } : {}),
    ...(today ? { today } : {}),
  });
}

/** 让 setTimeout(0) 投递与锁释放的微任务全部完成。 */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
