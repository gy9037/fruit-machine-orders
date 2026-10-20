import { chromium } from '/Users/guoyong/AI开发项目/应用/浏览器自动化/node_modules/playwright/index.mjs';
import path from 'node:path';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: node screenshot-screen.mjs <input.html> [...]');
  process.exit(1);
}

const browser = await chromium.launch({ headless: true });
for (const file of files) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(`file://${path.resolve(file)}`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts?.ready);
  await page.evaluate(() =>
    Promise.all(
      Array.from(document.images).map((img) =>
        img.complete ? Promise.resolve() : new Promise((resolve) => { img.onload = img.onerror = resolve; }),
      ),
    ),
  );
  const output = file.replace(/\.html$/, '-screen.png');
  await page.locator('.screen').screenshot({ path: output });
  console.log(output);
  await page.close();
}
await browser.close();
