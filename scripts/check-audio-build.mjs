// Technical artifact check only: no server/browser, activation, decoding or PCM evidence.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';

const dist = resolve(process.argv[2] ?? 'dist');
const html = readFileSync(resolve(dist, 'index.html'), 'utf8');
const entry = html.match(/<script[^>]+src="([^"]+)"/)?.[1];
assert(entry, 'built entry script');
const jsPath = resolve(dist, entry);
const code = readFileSync(jsPath, 'utf8');
// Bind to the actual App.newStory call, not a second manifest/validator implementation.
const binding = code.match(/(?:let|const) \w+=(\w+)\(this\.opts\.audio\?\.manifest\?\?(\w+)\)/);
assert(binding, 'actual App manifest validation call');
const sha256 = data => createHash('sha256').update(data).digest('hex');
const results = [];
for (const protocol of ['http:', 'https:']) for (const mount of ['/', '/preview/fruit/']) {
  const page = new URL(`${protocol}//audio-check.invalid${mount}index.html`);
  const moduleUrl = new URL(entry, page).href;
  const compiledAssets = [];
  class ObservedURL extends URL {
    constructor(input, base) {
      super(input, base);
      if (base === moduleUrl && /technical-(bed|cue)-.*\.wav$/.test(input)) compiledAssets.push({ input, base, href: this.href });
    }
  }
  const context = {
    URL: ObservedURL, location: { href: page.href },
    document: { createElement: () => ({ relList: { supports: () => true } }), getElementById: () => null },
  };
  // Execute the actual bundle with module URL substituted; the absent #app prevents boot.
  // All asset initializers + fixture + formal validator execute unchanged. No network API supplied.
  const result = runInNewContext(
    code.replaceAll('import.meta.url', JSON.stringify(moduleUrl)) +
    `;({manifest:${binding[2]},validation:${binding[1]}(${binding[2]})})`, context,
  );
  assert.equal(compiledAssets.length, 2, 'two real Vite URL initializers');
  const row = { page: page.href, moduleUrl, compiledAssets, manifest: result.manifest, validation: result.validation, assets: [] };
  results.push(row);
  for (const asset of result.manifest.assets) {
    const url = new URL(asset.url, page);
    const file = resolve(dist, decodeURIComponent(url.pathname.slice(mount.length)));
    row.assets.push({ id: asset.id, manifestUrl: asset.url, resolved: url.href, file: relative(dist, file), exists: existsSync(file), sha256: existsSync(file) ? sha256(readFileSync(file)) : null });
    assert.equal(url.origin, page.origin);
    assert(url.pathname.startsWith(mount));
    assert(!relative(dist, file).startsWith('..'));
    assert(existsSync(file), `asset exists: ${file}`);
    assert(compiledAssets.some(a => a.href === url.href), 'normalized URL resolves to exact Vite URL');
    assert.equal(sha256(readFileSync(file)), sha256(readFileSync(resolve(dist, '../assets/audio-fixtures', `${asset.id}.wav`))), 'build asset matches tracked public WAV');
  }
}
console.log(JSON.stringify({ dist, entry, bundleSha256: sha256(code), binding: binding[0], results }, null, 2));
assert(results.every(row => row.validation.ok), 'actual built manifest must pass formal validator');
