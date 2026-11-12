/** #221 梁叔私有分层包的结构。文件与 SHA-256 由构建插件核对；这里只判断几何是否可画。 */

export const LIANG_CANVAS = [1586, 992] as const;
export const LIANG_SITTING = 'sitting-fixed';
export const LIANG_EMPTY = 'empty-inferred';

export interface LiangLayer {
  id: string;
  file: string;
  x: number;
  y: number;
  width: number;
  height: number;
  order: number;
  /** 在 layers 数组中的原下标。同 order 时靠它保持先后。 */
  index: number;
  states: readonly string[];
  /** 构建后的图片地址。几何检查阶段还没有。 */
  url?: string;
}

export interface LiangPack {
  /** CSS matrix(a,b,c,d,e,f)，对应 screenshot_to_R18_matrix。 */
  matrix: readonly [number, number, number, number, number, number];
  /** 截图坐标下的人物外轮廓；没给时为 null，命中改用人物层矩形。 */
  hitPath: string | null;
  layers: readonly LiangLayer[];
}

export type LiangPackResult = { ok: true; pack: LiangPack } | { ok: false; message: string };

const PATH = /^[MLHVCSQTAZmlhvcsqtaz0-9.\s,\-]+$/;
const REQUIRED = [LIANG_SITTING, LIANG_EMPTY] as const;

function fail(message: string): LiangPackResult {
  return { ok: false, message: `梁叔分层资源包不合格：${message}` };
}

function layerFail(id: string, message: string): LiangPackResult {
  return fail(`层 ${id}：${message}`);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 名字带 comparison 的状态只作对照，不能当作要画的状态。一层仍可同时属于坐姿或空凳。 */
export function isComparisonState(state: string): boolean {
  return state.includes('comparison');
}

function isPersonName(name: string): boolean {
  return /liang|visible|person/i.test(name);
}

function isStoolOrShadowName(name: string): boolean {
  return /shadow|stool|occlusion|wood|bench/i.test(name);
}

/**
 * 人物层：属于坐姿、不属于空凳。优先认 id／文件名里的梁叔、visible、person；
 * 其余排除影子、凳子、遮挡和木件。对照状态本身永不入选。
 */
export function isPersonLayer(layer: LiangLayer): boolean {
  if (!layer.states.includes(LIANG_SITTING) || layer.states.includes(LIANG_EMPTY)) return false;
  const name = `${layer.id} ${layer.file}`;
  if (/shadow/i.test(name)) return false;
  if (isPersonName(name)) return true;
  return !isStoolOrShadowName(name);
}

export function layersForState(pack: LiangPack, state: typeof LIANG_SITTING | typeof LIANG_EMPTY): LiangLayer[] {
  return pack.layers.filter((layer) => layer.states.includes(state));
}

export function personLayers(pack: LiangPack): LiangLayer[] {
  const named = pack.layers.filter((layer) => isPersonLayer(layer) && isPersonName(`${layer.id} ${layer.file}`));
  if (named.length > 0) return named;
  return pack.layers.filter(isPersonLayer);
}

export function layerRole(layer: LiangLayer): 'person' | 'shadow' | 'stool' {
  if (isPersonLayer(layer)) return 'person';
  if (/shadow/i.test(`${layer.id} ${layer.file}`)) return 'shadow';
  return 'stool';
}

/** 截图坐标人物外轮廓。没给路径时用人物层的并集矩形。 */
export function liangHitPath(pack: LiangPack): string {
  if (pack.hitPath !== null) return pack.hitPath;
  const people = personLayers(pack);
  const source = people.length > 0 ? people : layersForState(pack, LIANG_SITTING);
  const x = Math.min(...source.map((layer) => layer.x));
  const y = Math.min(...source.map((layer) => layer.y));
  const right = Math.max(...source.map((layer) => layer.x + layer.width));
  const bottom = Math.max(...source.map((layer) => layer.y + layer.height));
  return `M${x} ${y}H${right}V${bottom}H${x}Z`;
}

/** CSS matrix(a,b,c,d,e,f)：x′=a·x+c·y+e，y′=b·x+d·y+f。含斜切，不能收成缩放加平移。 */
export function liangMatrixCss(pack: LiangPack): string {
  return `matrix(${pack.matrix.join(',')})`;
}

export function liangSpaceStyle(pack: LiangPack): string {
  return `position:absolute;left:0;top:0;width:${LIANG_CANVAS[0]}px;height:${LIANG_CANVAS[1]}px;transform-origin:0 0;transform:${liangMatrixCss(pack)}`;
}

function readMatrix(raw: unknown): LiangPack['matrix'] | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const rows = raw.map((row) => (Array.isArray(row) ? row : null));
  if (rows.some((row) => row === null || row.length !== 3 || row.some((n) => !finite(n)))) return null;
  const grid = rows as number[][];
  const bottom = grid[2];
  if (bottom === undefined || bottom[0] !== 0 || bottom[1] !== 0 || bottom[2] !== 1) return null;
  const top = grid[0];
  const mid = grid[1];
  if (top === undefined || mid === undefined) return null;
  return [top[0]!, mid[0]!, top[1]!, mid[1]!, top[2]!, mid[2]!];
}

/** 几何合格才返回包。文件是否存在、SHA-256 是否相符由构建插件另查。 */
export function inspectLiangPack(raw: unknown): LiangPackResult {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fail('placement.json 不是对象');
  const body = raw as Record<string, unknown>;
  const canvas = body.canvas;
  if (!Array.isArray(canvas) || canvas.length !== 2 || canvas[0] !== LIANG_CANVAS[0] || canvas[1] !== LIANG_CANVAS[1]) {
    return fail(`canvas 必须为 [${LIANG_CANVAS[0]}, ${LIANG_CANVAS[1]}]`);
  }
  const coords = body.scene_coordinates;
  if (coords === null || typeof coords !== 'object' || Array.isArray(coords)) return fail('缺少 scene_coordinates');
  const matrix = readMatrix((coords as Record<string, unknown>).screenshot_to_R18_matrix);
  if (matrix === null) return fail('screenshot_to_R18_matrix 必须是底行为 [0, 0, 1] 的 3×3 仿射矩阵');
  let hitPath: string | null = null;
  if (body.person_hit_path !== undefined && body.person_hit_path !== null && body.person_hit_path !== '') {
    if (typeof body.person_hit_path !== 'string' || !PATH.test(body.person_hit_path)) return fail('person_hit_path 不是可用的 SVG 路径');
    hitPath = body.person_hit_path;
  }
  if (!Array.isArray(body.layers)) return fail('layers 必须为数组');
  const layers: LiangLayer[] = [];
  for (let index = 0; index < body.layers.length; index += 1) {
    const item = body.layers[index];
    const id = item !== null && typeof item === 'object' && !Array.isArray(item) && typeof (item as { id?: unknown }).id === 'string' && (item as { id: string }).id !== ''
      ? (item as { id: string }).id
      : `#${index}`;
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return layerFail(id, '条目不是对象');
    const layer = item as Record<string, unknown>;
    const layerId = layer.id;
    const file = layer.file;
    const x = layer.x;
    const y = layer.y;
    const width = layer.width;
    const height = layer.height;
    const order = layer.order;
    const states = layer.states;
    if (typeof layerId !== 'string' || layerId === '') return layerFail(id, 'id 缺失');
    if (typeof file !== 'string' || file === '' || file.includes('..') || file.startsWith('/') || file.includes('\\')) {
      return layerFail(layerId, 'file 路径无效');
    }
    if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width <= 0 || height <= 0) {
      return layerFail(layerId, 'x、y、width、height 无效');
    }
    if (layer.scale !== 1) return layerFail(layerId, 'scale 必须为 1');
    if (layer.rotation !== 0) return layerFail(layerId, 'rotation 必须为 0');
    if (!finite(order)) return layerFail(layerId, 'order 无效');
    if (!Array.isArray(states) || states.some((state) => typeof state !== 'string' || state === '')) {
      return layerFail(layerId, 'states 无效');
    }
    if (typeof layer.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(layer.sha256)) return layerFail(layerId, 'sha256 无效');
    layers.push({
      id: layerId,
      file,
      x,
      y,
      width,
      height,
      order,
      index,
      states: states.filter((state): state is string => typeof state === 'string'),
    });
  }
  const ranked = [...layers].sort((a, b) => a.order - b.order || a.index - b.index);
  for (const state of REQUIRED) {
    if (!ranked.some((layer) => layer.states.includes(state))) return fail(`状态 ${state} 至少需要一层`);
  }
  return { ok: true, pack: { matrix, hitPath, layers: ranked } };
}
