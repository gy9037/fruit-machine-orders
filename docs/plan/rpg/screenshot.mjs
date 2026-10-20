import { chromium } from '/Users/guoyong/AI开发项目/应用/浏览器自动化/node_modules/playwright/index.mjs';
import path from 'node:path';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('usage: node screenshot.mjs <input.html> <output.png>');
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
await page.goto(`file://${path.resolve(input)}`, { waitUntil: 'load' });
await page.evaluate(() => document.fonts?.ready);
await page.evaluate(() =>
  Promise.all(
    Array.from(document.images).map((img) =>
      img.complete ? Promise.resolve() : new Promise((resolve) => { img.onload = img.onerror = resolve; }),
    ),
  ),
);
await page.waitForTimeout(250);
await page.screenshot({ path: output, fullPage: true });
const box = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
await browser.close();
console.log(`${output} ${box.w}x${box.h}`);
