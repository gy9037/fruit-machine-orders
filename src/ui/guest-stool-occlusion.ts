import { GUEST_CONTACT_CANDIDATE, STOOL_CONTACT_REGISTRATION, guestStoolRegion } from './guest-contact-placement';

interface OcclusionPack { candidate: string; stoolMatrix: number[]; canvas: [number, number]; entries: Array<{ customerKey: string; region: string; foregroundD: string }> }
const files = import.meta.glob('../../assets/plan-art/local-r25/h5/guest-stool-occlusion.json', { eager: true, import: 'default' }) as Record<string, OcclusionPack>;
const pack = Object.values(files)[0];
/** The same private alpha intersection is used for paint, native hit clipping and outline.
 * Public builds without the supplied art keep the existing complete figure fallback.
 */
export function guestStoolOcclusion(key: string): { foreground: string; visible: string } | null {
  const region = guestStoolRegion(key);
  if (region === null || !Array.isArray(pack?.entries) || pack.stoolMatrix?.join(',') !== STOOL_CONTACT_REGISTRATION.join(',')) return null;
  if (pack?.candidate !== GUEST_CONTACT_CANDIDATE || pack.canvas?.[0] !== 1586 || pack.canvas[1] !== 992) return null;
  const e = pack.entries?.find(e => e.customerKey === key && e.region === region);
  if (!e?.foregroundD || e.foregroundD.length > 150000 || !/^[MZHV0-9. ,\-]+$/.test(e.foregroundD)) return null;
  return { foreground: `clip-path:path('${e.foregroundD}')`, visible: `clip-path:path(evenodd, 'M0 0H1586V992H0Z${e.foregroundD}')` };
}
