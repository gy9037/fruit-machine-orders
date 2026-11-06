/** #221 R60 runtime candidates on the supplied 1586×992 CONTACT canvas.
 * These two independent registrations follow the reported seat/floor defects;
 * they do not edit the supplied pose, stool, geometry file or business state.
 * All other guests retain their supplied registration. Not user approval.
 */
const CANDIDATES: Readonly<Record<string, { readonly scale: number; readonly x: number; readonly y: number }>> = {
  lao_chen: { scale: 1.08, x: -28, y: -53 },
  liang_shu: { scale: 1.02, x: -16, y: -10 },
};
const UNCHANGED = { scale: 1, x: 0, y: 0 } as const;

export function guestContactMatrix(key: string): string {
  const { scale, x, y } = Object.hasOwn(CANDIDATES, key) ? CANDIDATES[key]! : UNCHANGED;
  return `matrix(${scale},0,0,${scale},${x},${y})`;
}

/** The image, its independent shadow and native-button hit clip share this matrix. */
export function guestContactStyle(key: string): string {
  return `transform:${guestContactMatrix(key)};transform-origin:0 0`;
}
