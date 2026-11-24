// Compare real arrival rhythms to traces captured from unchanged 30b466ba, not a reimplementation of scheduling.
import { describe, expect, it } from 'vitest';
import { CoinQueue } from '../src/ui/coin-queue';
import { c2CoinState, c2RenderedCoinState } from '../src/ui/coin-c2';
import oracle from './fixtures/coin-queue-30b466ba.json';

describe('#218 restore baseline appearances and individual C2 motion',()=>{
  for(const scenario of oracle.cases) it(scenario.name+' first appearances/releases equal fixed baseline; waiting never moves right',()=>{
    const q=new CoinQueue(),seen=new Set<string>(),previous=new Map<string,number>();
    const first:Array<{id:string;at:number;born:number;release:number;slot:number}>=[];let event=0;
    for(let now=0;now<=20000;now++) {
      while(event<scenario.events.length&&scenario.events[event]!.at===now) {
        const e=scenario.events[event++]!;q.enqueue(e.id,1,now);
      }
      const visuals=q.visuals(now);expect(visuals.length).toBeLessThanOrEqual(8);
      for(const v of visuals) {
        if(!seen.has(v.id)){seen.add(v.id);first.push({id:v.id,at:now,born:v.born,release:v.release,slot:v.slot});}
        const s=c2RenderedCoinState(v.localMs,v.slot,v.position)!;
        if(now<v.release) {
          if(previous.has(v.id))expect(s.x).toBeLessThanOrEqual(previous.get(v.id)!+1e-9);
          previous.set(v.id,s.x);
        } else {
          expect(v.position).toBe(0);
          expect({...s,i:0,release:280,fallAt:860}).toEqual(c2CoinState(now-v.release+280,0,0));
        }
      }
      const state=q.snapshot();expect(state.accepted).toBe(state.completed+state.visible+state.pending);
    }
    expect(first).toEqual(scenario.firstVisible);expect(q.snapshot()).toEqual(scenario.final);
    if(scenario.events.length===8)expect(first.map(v=>v.at)).toEqual(scenario.events.map(e=>e.at));
  });

  it('single coin is the original every millisecond and ends at1280ms',()=>{
    const q=new CoinQueue();q.enqueue('single',1,0);
    for(let now=0;now<1280;now++){const v=q.visuals(now)[0]!;expect(c2RenderedCoinState(v.localMs,v.slot,v.position)).toEqual(c2CoinState(now,0,0));}
    expect(q.visuals(1280)).toEqual([]);expect(q.snapshot().completed).toBe(1);
  });
});
