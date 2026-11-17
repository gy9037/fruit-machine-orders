// 真画面的场景热点是盖满舞台的按钮，可点范围在 clip-path 里。
// 外接矩形只解析 path 数字；页面坐标用按钮可视宽度 / 布局宽度换算。
// createClipBounds 的函数体是自包含的，截图脚本把它原样放进页面，和这里是同一份算法。

export interface PageRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PathBounds { minX: number; minY: number; maxX: number; maxY: number }

export interface MachineHit { source: 'scene-machine' | 'hs-machine clip-path'; rect: PageRect }

export function createClipBounds() {
  /** 忽略命令字母，把数字按 x、y 成对取最小最大。 */
  function pathNumberBounds(d: string): PathBounds | null {
    const nums = d.match(/-?(?:\d+\.\d+|\d+|\.\d+)(?:[eE][-+]?\d+)?/g);
    if (nums === null || nums.length < 2) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = Number(nums[i]);
      const y = Number(nums[i + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    return { minX, minY, maxX, maxY };
  }

  /** 从计算样式或行内样式取出 path() 里的 d。 */
  function readClipPath(el: Element): string | null {
    const view = el.ownerDocument.defaultView;
    const computed = view === null ? '' : view.getComputedStyle(el).clipPath;
    const inline = el.getAttribute('style') ?? '';
    for (const raw of [computed, inline]) {
      if (raw === '' || raw === 'none') continue;
      const quoted = raw.match(/path\(\s*(?:evenodd\s*,\s*)?(['"])([\s\S]*?)\1\s*\)/i);
      if (quoted?.[2]) return quoted[2];
      const plain = raw.match(/path\(\s*(?:evenodd\s*,\s*)?([^)]+)\)/i);
      if (plain?.[1]) return plain[1].trim();
    }
    return null;
  }

  /** 本地 path 外接矩形乘上 width/offsetWidth，再加上按钮左上角。 */
  function scaledPathRect(
    box: { left: number; top: number; width: number },
    offsetWidth: number,
    bounds: PathBounds,
  ): PageRect | null {
    if (offsetWidth < 1 || box.width < 1) return null;
    const scale = box.width / offsetWidth;
    const left = box.left + bounds.minX * scale;
    const top = box.top + bounds.minY * scale;
    const right = box.left + bounds.maxX * scale;
    const bottom = box.top + bounds.maxY * scale;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  /** 有 clip-path 时用外接矩形；没有时用元素自己的矩形（灰盒热点）。 */
  function hotspotPageRect(el: HTMLElement): PageRect | null {
    const box = el.getBoundingClientRect();
    const d = readClipPath(el);
    const bounds = d === null ? null : pathNumberBounds(d);
    if (bounds !== null) return scaledPathRect(box, el.offsetWidth, bounds);
    if (box.width < 2 || box.height < 2) return null;
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
  }

  /** 灰盒用 scene-machine；真画面没有它时，用 hs-machine 的 clip-path 外接矩形。 */
  function machinePageRect(root: ParentNode): MachineHit | null {
    const scene = root.querySelector<HTMLElement>('[data-testid=scene-machine]');
    if (scene !== null) {
      const box = scene.getBoundingClientRect();
      if (box.width > 2 && box.height > 2) {
        return {
          source: 'scene-machine',
          rect: { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height },
        };
      }
    }
    const hit = root.querySelector<HTMLElement>('[data-testid=hs-machine]');
    if (hit === null) return null;
    const d = readClipPath(hit);
    const bounds = d === null ? null : pathNumberBounds(d);
    if (bounds === null) return null;
    const rect = scaledPathRect(hit.getBoundingClientRect(), hit.offsetWidth, bounds);
    if (rect === null || rect.width < 2 || rect.height < 2) return null;
    return { source: 'hs-machine clip-path', rect };
  }

  return { pathNumberBounds, readClipPath, scaledPathRect, hotspotPageRect, machinePageRect };
}

const bounds = createClipBounds();
export const pathNumberBounds = bounds.pathNumberBounds;
export const readClipPath = bounds.readClipPath;
export const scaledPathRect = bounds.scaledPathRect;
export const hotspotPageRect = bounds.hotspotPageRect;
export const machinePageRect = bounds.machinePageRect;
