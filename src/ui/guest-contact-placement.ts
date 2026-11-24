/** #221: per-person R60 registration candidates on the supplied CONTACT canvas.
 * Uniform scale only. Stool stays in its supplied world registration; front regions
 * are traced against its alpha in a LOCAL ignored geometry file, never a new pose.
 */
export const STOOL_CONTACT_REGISTRATION = [1.0058475537880625,0,0,1.0035674850045455,8.497113478013695,-5.9960454147444135] as const;
export const GUEST_CONTACT_CANDIDATE = 'r8-stool-1';
const CANDIDATES: Readonly<Record<string, { scale: number; x: number; y: number; front: string }>> = {
  lao_chen: { scale: 1.045, x: -18, y: -23, front: 'M90 756L220 774L232 790L244 978L208 982L208 900L107 888L109 873L209 884L309 860L314 882L238 905L237 790L90 775Z' },
  liang_shu: { scale: 1.005, x: -8, y: 2, front: 'M204 777L242 773L247 977L207 983L208 903L108 889L111 875L211 885L309 861L314 882L239 904Z' },
  xiao_man: { scale: 1, x: -3, y: 4, front: 'M92 753L223 772L239 786L247 979L207 982L208 904L107 890L108 874L210 884L308 860L314 880L237 905L235 790L92 776Z' },
  wan_li: { scale: .99, x: 1, y: 7, front: 'M92 754L224 772L240 786L246 979L207 982L208 903L107 889L110 875L210 886L309 862L314 880L239 904L235 790L92 775Z' },
  a_fen: { scale: 1, x: -5, y: 6, front: 'M92 755L222 773L239 788L246 979L207 982L208 903L108 889L110 875L210 886L309 860L314 882L238 904L235 791L92 776Z' },
  a_qin: { scale: 1.015, x: -6, y: -7, front: 'M91 756L183 769L190 789L111 779L106 881L202 895L205 912L105 895L93 959L77 958L87 783Z M209 925L245 923L247 979L207 983Z M107 874L211 885L309 861L314 881L238 904L108 889Z' },
  zhou_bo: { scale: 1, x: -3, y: 1, front: 'M92 754L223 772L239 787L246 979L207 982L208 903L108 889L110 875L211 885L309 861L314 881L238 904L235 790L92 775Z' },
  a_hai: { scale: 1.01, x: -6, y: -5, front: 'M92 755L223 773L239 788L246 979L207 982L208 904L108 890L110 875L211 886L309 860L314 881L239 905L235 791L92 776Z' },
};
const UNCHANGED = { scale: 1, x: 0, y: 0 };
export function guestContactMatrix(key: string): string {
  const { scale, x, y } = Object.hasOwn(CANDIDATES, key) ? CANDIDATES[key]! : UNCHANGED;
  return `matrix(${scale},0,0,${scale},${x},${y})`;
}
export function guestContactStyle(key: string): string {
  return `transform:${guestContactMatrix(key)};transform-origin:0 0`;
}
/** Only authored front-region selection; the local generator intersects actual stool alpha. */
export function guestStoolRegion(key: string): string | null {
  return Object.hasOwn(CANDIDATES, key) ? CANDIDATES[key]!.front : null;
}
