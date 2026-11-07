import { describe, expect, it } from 'vitest';
import { guestContactMatrix, guestContactStyle } from '../src/ui/guest-contact-placement';

function place(key: string, [x, y]: [number, number]) {
  const m = guestContactMatrix(key).slice(7, -1).split(',').map(Number);
  return [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
}

describe('#221 independent CONTACT runtime candidates', () => {
  it('老陈保留凳面接触段，将前鞋下沿带回前景地面带；等比不拉长单独的腿', () => {
    // Approximate visible landmarks in the supplied canvas, not a shared hip anchor.
    const hip = place('lao_chen', [220, 750]), shoe = place('lao_chen', [400, 944]);
    expect(hip[0]).toBeGreaterThan(200); expect(hip[0]).toBeLessThan(220);
    expect(hip[1]).toBeGreaterThan(750); expect(hip[1]).toBeLessThan(762);
    expect(shoe[1]).toBeGreaterThan(962); expect(shoe[1]).toBeLessThan(974);
    expect((shoe[0]! - hip[0]!) / 180).toBeCloseTo((shoe[1]! - hip[1]!) / 194);
    expect(shoe[1]).toBeLessThan(992);
    expect(guestContactStyle('lao_chen')).toContain('transform-origin:0 0');
  });
  it('梁叔独立小幅向凳心/地面注册，不能继承老陈的变换', () => {
    const hip = place('liang_shu', [225, 744]), shoe = place('liang_shu', [450, 970]);
    expect(hip[0]).toBeGreaterThan(210); expect(hip[0]).toBeLessThan(220);
    expect(hip[1]).toBeGreaterThan(744); expect(hip[1]).toBeLessThan(754);
    expect(shoe[1]).toBeGreaterThan(976); expect(shoe[1]).toBeLessThan(984);
    expect((shoe[0]! - hip[0]!) / 225).toBeCloseTo((shoe[1]! - hip[1]!) / 226);
    expect(shoe[1]).toBeLessThan(992);
    expect(guestContactMatrix('liang_shu')).not.toBe(guestContactMatrix('lao_chen'));
  });
  it.each([
    ['xiao_man', [216,742], [420,962]], ['wan_li',[222,750],[420,970]],
    ['a_fen',[215,744],[420,962]], ['a_qin',[221,746],[410,962]],
    ['zhou_bo',[218,744],[420,968]], ['a_hai',[220,744],[420,962]],
  ] as const)('%s 使用独立候选注册；等比变换保持姿势，不套老陈坐标', (key, hip, shoe) => {
    const h = place(key, [...hip]), f = place(key, [...shoe]);
    expect(guestContactMatrix(key)).not.toBe(guestContactMatrix('lao_chen'));
    expect(h[0]).toBeGreaterThan(195); expect(h[0]).toBeLessThan(240);
    expect(h[1]).toBeGreaterThan(730); expect(h[1]).toBeLessThan(780);
    expect(f[1]).toBeGreaterThan(945); expect(f[1]).toBeLessThan(992);
  });
  it.each(['unknown', '__proto__', 'constructor'])('%s never inherits any real guest registration', key => {
    expect(place(key, [217,743])).toEqual([217,743]);
    expect(place(key, [410,962])).toEqual([410,962]);
  });
});
