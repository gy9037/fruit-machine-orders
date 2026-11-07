import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Private derived clipping must describe the exact original shipped in this build. */
export function checkGuestStoolSource(root: string): void {
  const geometry = join(root, 'assets/plan-art/local-r25/h5/guest-stool-occlusion.json');
  if (!existsSync(geometry)) return; // Public checkout has no private candidate geometry.
  const source = join(root, 'assets/plan-art/local-r25/stool161/STOOL-REGISTERED.png');
  const pack = JSON.parse(readFileSync(geometry, 'utf8')) as { sourceSha256?: string };
  if (!existsSync(source) || pack.sourceSha256 !== createHash('sha256').update(readFileSync(source)).digest('hex')) {
    throw Error('Guest stool geometry does not match the supplied stool; preserve originals and regenerate local candidate geometry.');
  }
}

export function guestStoolSource(root: string): Plugin {
  return { name: 'guest-stool-source', buildStart() { checkGuestStoolSource(root); } };
}
