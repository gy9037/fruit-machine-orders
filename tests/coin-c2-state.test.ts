// C2 状态曲线：中段放入 → 贴槽推进 → 入口加速下落；只测几何/阶段，不触 DOM。
import { CoinQueue } from '../src/ui/coin-queue';
import { describe, expect, it } from 'vitest';
import { c2CoinState, c2RenderedCoinState, c2WaitingX } from '../src/ui/coin-c2';

describe('C2 硬币状态曲线', () => {
  it('#218按先后紧贴成叠：两个队首紧挨后面币卷，补位不向右', () => {
    const xs=Array.from({length:8},(_,i)=>c2WaitingX(i));
    expect(xs).toEqual([1000,1022,1100,1111,1122,1133,1144,1155]);
    const width=394*470/1266;
    for(let rank=1;rank<8;rank++) {
      expect(c2WaitingX(rank-1)).toBeLessThanOrEqual(c2WaitingX(rank));
      expect(xs[rank]!-xs[rank-1]!).toBeLessThan(width); // overlapping contact, never scattered gaps
    }
    expect(xs[7]!-xs[0]!).toBeLessThan(2*width);
    expect(c2WaitingX(2)).toBeLessThanOrEqual(c2WaitingX(3)); // rejected R5 parity used to jump right 296
    for(let position=7;position>0;position-=.001) expect(c2WaitingX(position-.001)).toBeLessThanOrEqual(c2WaitingX(position));
  });

  it('#218单枚轨迹与时长逐毫秒不变；排队币只换等待x，原推进/口沿/下落不变', () => {
    for(let ms=0;ms<=1280;ms++) expect(c2RenderedCoinState(ms,0,0)).toEqual(c2CoinState(ms,0,0));
    for(let slot=0;slot<8;slot++) for(let position=0;position<8;position++) {
      for(const ms of [0,55,219,250,280+slot*240,500+slot*240,779+slot*240,800+slot*240,860+slot*240,1279+slot*240]) {
        const original=c2CoinState(ms,slot,position), rendered=c2RenderedCoinState(ms,slot,position);
        if(original===null) expect(rendered).toBeNull();
        else if(ms>=original.release||position===0) expect(rendered).toEqual(original);
        else expect({...rendered,x:original.x}).toEqual(original);
      }
    }
  });

  it('#218真实8币FIFO整段每2ms核查：每枚等待币补位x不增加，紧叠相邻，全部按原释放/结束时间完成', () => {
    const q=new CoinQueue();q.enqueue('eight',8,0);const previous=new Map<string,number>();
    for(let now=0;now<=3000;now+=2) {
      const waiting=q.visuals(now).filter(v=>now<v.release);
      const xs=waiting.map(v=>{
        const rendered=c2RenderedCoinState(v.localMs,v.slot,v.position)!;
        const key=v.id+':'+v.slot, last=previous.get(key);
        if(last!==undefined) expect(rendered.x).toBeLessThanOrEqual(last+1e-9);
        previous.set(key,rendered.x);return rendered.x;
      }).sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i++) expect(xs[i]!-xs[i-1]!).toBeLessThan(394*470/1266);
    }
    expect(q.snapshot()).toMatchObject({accepted:8,completed:8,pending:0,visible:0,busy:false});
  });
  it('首帧在中段上方放入，随后落到槽内等待', () => {
    const start = c2CoinState(0, 0)!;
    expect(start.phase).toBe('中段放入');
    expect(start.x).toBe(1000);
    expect(start.y).toBe(238);
    const settled = c2CoinState(280, 0)!;
    expect(settled.phase).toBe('贴槽推进');
    expect(settled.x).toBe(1000);
    expect(settled.y).toBe(368);
  });

  it('推进到真实入口前保持在槽内，进入口沿后才下落', () => {
    const beforeMouth = c2CoinState(779, 0)!;
    expect(beforeMouth.phase).toBe('贴槽推进');
    expect(beforeMouth.falling).toBe(false);
    expect(beforeMouth.x).toBeGreaterThan(255);
    const mouth = c2CoinState(800, 0)!;
    expect(mouth.phase).toBe('进入口沿');
    expect(mouth.falling).toBe(false);
    const falling = c2CoinState(860, 0)!;
    expect(falling.phase).toBe('加速下落');
    expect(falling.falling).toBe(true);
    expect(falling.y).toBeGreaterThan(368);
  });

  it('单枚在 1280ms 结束；叠放槽位按 240ms 递进', () => {
    expect(c2CoinState(1279, 0)).not.toBeNull();
    expect(c2CoinState(1280, 0)).toBeNull();
    const first = c2CoinState(280, 0)!;
    const second = c2CoinState(280, 1)!;
    expect(second.release - first.release).toBe(240);
    expect(second.x - first.x).toBe(110);
    expect(second.y).toBe(first.y);
    expect(second.angle).toBe(first.angle);
  });

  it('#218 复用的动画槽位不决定排队位置；离开队首后的入槽曲线与单币一致', () => {
    const waiting = c2CoinState(250, 0, 4)!;
    expect(waiting.x).toBe(1440);
    expect(waiting.y).toBe(368);
    expect(waiting.angle).toBe(2);
    const reused = c2CoinState(280 + 7 * 240 + 350, 7, 0)!;
    const first = c2CoinState(280 + 350, 0, 0)!;
    expect(reused.x).toBe(first.x);
    expect(reused.y).toBe(first.y);
    expect(reused.angle).toBe(first.angle);
  });
});
