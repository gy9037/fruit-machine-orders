// #190（PR #303 私图验收）：私图下店铺订单便笺（手机）用 H5 轮廓命中。改前按钮铺满 1586×992 再按路径裁切，
// DOM 框就是整张场景，「便笺中心」落在仓库热点上（四种窗口 19×19 采样仅 1/361 命中便笺，Playwright 点中心超时）。
// 公开构建没有私有轮廓几何，这里用虚构几何（仓库盖住场景中心、手机为八边形）和真实的 sceneContourMarkup、stage.css，
// 在真浏览器里按四种窗口核对：每层裁切都从场景原点铺满 1586×992、便笺中心点命中谁、19×19 采样、
// 轮廓内外（含遮挡组）的命中、Playwright 直接点便笺是否进入。MUTATE_CLIP=1 时故意把裁切层缩小，应当失败。
// 用法：node scripts/capture-contour-center.mjs
// Playwright 用 PLAYWRIGHT_MODULE；浏览器可用 CHROME_PATH。断言失败时退出码非 0。
import { createServer } from 'vite';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WINDOWS = [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
];
// 虚构几何：仓库是盖住场景中心 (793,496) 的大块；手机在 R21 手机层的框内，八边形，外接框 596–658 × 450–532。
const WAREHOUSE = { id: 'warehouse', assetId: 'fake-warehouse', d: 'M700 100L1000 100L1000 700L700 700Z', anchor: [850, 400] };
// 手机另带一组遮挡（右下角被桌面物件挡住），走与私图相同的嵌套裁切。路径都是场景绝对坐标，离原点很远。
const PHONE_OCCLUDER = 'M640 515L670 515L670 545L640 545Z';
const PHONE = { id: 'phone', assetId: 'fake-phone', d: 'M596 470L616 450L638 450L658 470L658 512L638 532L616 532L596 512Z', anchor: [627, 491], occlusionComponents: [[PHONE_OCCLUDER]] };
// MUTATE_CLIP=1：故意让裁切层不铺满场景（只为证明本脚本能抓到「裁切参考盒不是场景原点」这类错误）。
const MUTATE = process.env.MUTATE_CLIP === '1';

async function loadPlaywright() {
  const spec = process.env.PLAYWRIGHT_MODULE || 'playwright';
  const mod = await import(spec.startsWith('/') ? pathToFileURL(spec).href : spec);
  return mod.chromium ? mod : mod.default;
}

const server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
let markup;
try {
  const m = await server.ssrLoadModule('/src/ui/scene-contours.ts');
  const button = (id, testid, label) => `<button type="button" class="sc-hotspot art-hotspot art-${id}" style="left:1px;top:1px;width:1px;height:1px" data-action="nav" data-testid="${testid}" aria-label="${label}"><span class="sc-hit-tag">${label}</span></button>`;
  markup = m.sceneContourMarkup(WAREHOUSE, button('warehouse', 'hs-warehouse', '仓库'), 'data:,')
    + m.sceneContourMarkup(PHONE, button('phone', 'scene-order-note', '手机'), 'data:,');
} finally {
  await server.close();
}
const stageCss = readFileSync(resolve(root, 'src/ui/stage.css'), 'utf8');

let failed = 0;
function check(ok, message) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`);
  if (!ok) failed += 1;
}

const playwright = await loadPlaywright();
const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox'] });
try {
  for (const viewport of WINDOWS) {
    const tag = `${viewport.width}x${viewport.height}`;
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    const scale = Math.min(viewport.width / 1586, viewport.height / 992);
    await page.setContent(`<!doctype html><html><head><style>${stageCss}
      html,body{margin:0;overflow:hidden}
      .scene{position:absolute;left:0;top:0;width:1586px;height:992px;transform-origin:0 0;transform:scale(${scale})}
      .sc-hotspot{position:absolute;margin:0;padding:0;border:0;background:transparent;cursor:pointer}
      ${MUTATE ? '.scene-contour-clip{inset:auto!important;left:500px!important;top:400px!important;width:300px!important;height:200px!important}' : ''}
    </style></head><body><div class="scene scene-illustrated" data-testid="scene">${markup}</div></body></html>`);
    await page.evaluate(() => {
      window.__clicked = [];
      document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) window.__clicked.push(b.dataset.testid); });
    });
    const layers = await page.evaluate(() => {
      const scene = document.querySelector('[data-testid=scene]').getBoundingClientRect();
      const off = [...document.querySelectorAll('.scene-contour-target, .scene-contour-clip')].map((el) => {
        const r = el.getBoundingClientRect();
        return Math.max(Math.abs(r.left - scene.left), Math.abs(r.top - scene.top), Math.abs(r.width - scene.width), Math.abs(r.height - scene.height));
      });
      return { count: off.length, worst: Math.max(...off) };
    });
    check(layers.count >= 4 && layers.worst < 0.5, `${tag} ${layers.count} 层轮廓/裁切层都从场景原点铺满 1586×992（最大偏差 ${layers.worst.toFixed(2)}px）`);
    const r = await page.evaluate(({ phoneD, occD, scale }) => {
      const note = document.querySelector('[data-testid=scene-order-note]');
      const box = note.getBoundingClientRect();
      const who = (x, y) => {
        const el = document.elementFromPoint(x, y);
        const b = el?.closest('button');
        return b?.dataset.testid ?? el?.tagName.toLowerCase() ?? 'null';
      };
      const center = who(box.left + box.width / 2, box.top + box.height / 2);
      let grid = 0;
      for (let i = 0; i < 19; i += 1) for (let j = 0; j < 19; j += 1) {
        if (who(box.left + box.width * (i + 0.5) / 19, box.top + box.height * (j + 0.5) / 19) === 'scene-order-note') grid += 1;
      }
      // 轮廓内外：在场景坐标里判点是否在八边形内（离边 1px 以上），再换算成视口坐标取命中。
      const ctx = document.createElement('canvas').getContext('2d');
      const path = new Path2D(phoneD);
      const occ = new Path2D(occD);
      const inside = (x, y) => ctx.isPointInPath(path, x, y) && !ctx.isPointInPath(occ, x, y);
      let inCount = 0, insideHit = 0, outside = 0, outsideHit = 0;
      for (let x = 590; x <= 664; x += 2) for (let y = 444; y <= 538; y += 2) {
        const sx = x * scale, sy = y * scale;
        const inPath = inside(x, y);
        const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inside(x + dx, y + dy) !== inPath);
        if (near) continue;
        const hit = who(sx, sy) === 'scene-order-note';
        if (inPath) { inCount += 1; if (hit) insideHit += 1; } else { outside += 1; if (hit) outsideHit += 1; }
      }
      return { box: { l: box.left, t: box.top, w: box.width, h: box.height }, center, grid, inside: inCount, insideHit, outside, outsideHit };
    }, { phoneD: PHONE.d, occD: PHONE_OCCLUDER, scale });
    console.log(`${tag} 便笺框 ${JSON.stringify(r.box)}`);
    check(r.center === 'scene-order-note', `${tag} 便笺中心点命中 ${r.center}（应为 scene-order-note）`);
    check(r.grid >= 280, `${tag} 便笺框 19×19 采样命中便笺 ${r.grid}/361（八边形减去右下遮挡约占外接框 85%，目标 ≥280）`);
    check(r.insideHit === r.inside && r.inside > 0, `${tag} 轮廓内（扣除遮挡）${r.insideHit}/${r.inside} 点命中便笺`);
    check(r.outsideHit === 0, `${tag} 轮廓外或被遮挡处 ${r.outsideHit}/${r.outside} 点误中便笺（应为 0）`);
    let clicked = false;
    try {
      await page.locator('[data-testid=scene-order-note]').click({ timeout: 3000 });
      clicked = (await page.evaluate(() => window.__clicked)).includes('scene-order-note');
    } catch (error) {
      console.log(`${tag} 点击报错 ${String(error).split('\n')[0]}`);
    }
    check(clicked, `${tag} Playwright 直接点便笺（中心）进入的是便笺`);
    const whClick = await page.evaluate(() => {
      const wh = document.querySelector('[data-testid=hs-warehouse]').getBoundingClientRect();
      const el = document.elementFromPoint(wh.left + wh.width / 2, wh.top + wh.height / 2);
      return el?.closest('button')?.dataset.testid ?? 'null';
    });
    check(whClick === 'hs-warehouse', `${tag} 仓库中心点仍命中仓库（实际 ${whClick}）`);
    await page.close();
  }
} finally {
  await browser.close();
}
if (failed > 0) {
  console.log(`共 ${failed} 项断言失败`);
  process.exit(1);
}
console.log('全部断言通过');
