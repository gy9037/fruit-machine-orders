// #150 设计工作台几何只随本地资源进入候选，公开构建不携带私有轮廓。
const files = import.meta.glob('../../assets/plan-art/local-r25/workbench-glow.json', { import: 'default', eager: true }) as Record<string, unknown>;
export interface WorkbenchGeometry { spotD: string; hitD: string; revision: string }
export function workbenchGeometry(): WorkbenchGeometry | null {
  const v = Object.values(files)[0] as Partial<WorkbenchGeometry> | undefined;
  return v && typeof v.spotD === 'string' && typeof v.hitD === 'string' && typeof v.revision === 'string'
    ? { spotD: v.spotD, hitD: v.hitD, revision: v.revision } : null;
}
