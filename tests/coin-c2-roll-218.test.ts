// Actual rendered states, including active pushes: a waiting-only check missed R6's scattered coins.
import { describe, expect, it } from 'vitest';
import { CoinQueue } from '../src/ui/coin-queue';
import { c2CoinState, c2RenderedCoinState } from '../src/ui/coin-c2';

function rendered(q: CoinQueue, now: number) {
  return q.visuals(now).map(v => ({v, s:c2RenderedCoinState(v.localMs,v.slot,v.position)!}));
}

describe('#218 complete tight roll, not just waiting positions', () => {
  it('isolated single coin is exactly the original every millisecond, including its 1280ms lifetime', () => {
    const q=new CoinQueue();q.enqueue('one',1,0);
    for(let now=0;now<1280;now++) expect(rendered(q,now)[0]!.s).toEqual(c2CoinState(now,0,0));
    expect(rendered(q,1280)).toEqual([]);expect(q.snapshot().completed).toBe(1);
  });

  for(const interval of [0,40,120,180,400]) it(`8 real clicks ${interval}ms apart: no separated horizontal coins; original push/rim/fall; no backwards waiting`,()=>{
    const q=new CoinQueue();const old=new Map<string,number>();let index=0;
    for(let now=0;now<=16000;now++) {
      while(index<8 && now===index*interval) {q.enqueue(`click-${index}`,1,now);index++;}
      const coins=rendered(q,now);
      expect(coins.length).toBeLessThanOrEqual(8);
      const xs=coins.filter(({s})=>!s.falling).map(({s})=>s.x).sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i++) expect(xs[i]!-xs[i-1]!).toBeLessThan(80);
      for(const {v,s} of coins) {
        const key=`${v.id}:${v.born}:${v.slot}`;
        if(now<v.release) {
          if(old.has(key)) expect(s.x).toBeLessThanOrEqual(old.get(key)!+1e-9);
          old.set(key,s.x);
        } else {
          const t=now-v.release+280;
          expect({...s,i:0,release:280,fallAt:860}).toEqual(c2CoinState(t,0,0));
        }
      }
      const s=q.snapshot();expect(s.accepted).toBe(s.completed+s.visible+s.pending);
    }
    expect(q.snapshot()).toEqual({accepted:8,completed:8,visible:0,pending:0,busy:false});
  });

  it('25-coin waves wait for complete old wave, preserve FIFO and complete all, with no new scattered replenishment',()=>{
    const q=new CoinQueue();q.enqueue('batch',25,0);const seen=new Set<string>();let waves=0;
    for(let now=0;now<12000;now+=2) {
      const coins=rendered(q,now);
      for(const {v} of coins) {const key=`${v.born}:${v.slot}`;if(!seen.has(key)){seen.add(key);if(v.slot===0)waves++;}}
      const xs=coins.filter(({s})=>!s.falling).map(({s})=>s.x).sort((a,b)=>a-b);
      for(let i=1;i<xs.length;i++) expect(xs[i]!-xs[i-1]!).toBeLessThan(80);
      if(coins.length) expect(new Set(coins.map(({v})=>v.born)).size).toBe(1);
      expect(coins.length).toBeLessThanOrEqual(8);
    }
    expect(waves).toBe(4);expect(seen.size).toBe(25);
    expect(q.snapshot()).toEqual({accepted:25,completed:25,visible:0,pending:0,busy:false});
  });

  it('image-readiness shift preserves the collection window and exactly the original single playback',()=>{
    const q=new CoinQueue();q.enqueue('first',1,0);q.shift(1000);
    q.enqueue('second',1,1100);
    expect(q.snapshot()).toMatchObject({visible:2,pending:0});
    expect(q.visuals(1100).map(v=>v.release)).toEqual([1380,1392]);
    q.enqueue('locked',1,1220);
    expect(q.snapshot()).toMatchObject({visible:2,pending:1});
    expect(q.visuals(2392)[0]).toMatchObject({id:'locked',born:2392,release:2672});
    q.clear();q.enqueue('new',1,3000);
    expect(rendered(q,3000)[0]!.s).toEqual(c2CoinState(0,0,0));
  });
});
