// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { CoinC2Renderer } from '../src/ui/coin-c2';
import { CoinQueue } from '../src/ui/coin-queue';

it('#218图片未就绪时刷新、统计和继续投币都不能提前完成未画币；就绪后完整播放全部成功币',async()=>{
  const noop=()=>{};
  const context={clearRect:noop,save:noop,restore:noop,scale:noop,translate:noop,rotate:noop,beginPath:noop,ellipse:noop,fill:noop,clip:noop,drawImage:noop};
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.spyOn(window,'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window,'cancelAnimationFrame').mockImplementation(noop);
  const create=document.createElement.bind(document),images:HTMLImageElement[]=[];
  const stage=create('div');document.body.append(stage);let now=0;
  vi.spyOn(document,'createElement').mockImplementation(((tag:string,options?:ElementCreationOptions)=>{
    const element=create(tag,options);if(tag==='img')images.push(element as HTMLImageElement);return element;
  }) as typeof document.createElement);
  const r=new CoinC2Renderer({stage,assets:{tray:'/test-tray.png',token:'/test-token.png'},now:()=>now});
  try {
    r.enqueue('first',25,0);now=2000;r.refresh();
    expect(r.stats()).toMatchObject({accepted:25,completed:0,visible:8,pending:17});
    r.enqueue('later',1,2000);r.refresh();
    expect(r.stats()).toMatchObject({accepted:26,completed:0,visible:8,pending:18});
    expect(stage.dataset.c2Ready).not.toBe('1');expect(images).toHaveLength(2);
    for(const image of images)image.dispatchEvent(new Event('load'));
    for(let n=0;n<5;n++)await Promise.resolve();
    expect(stage.dataset.c2Ready).toBe('1');expect(r.stats().completed).toBe(0);
    for(now=2000;now<=14000;now+=2)r.stats();
    expect(r.stats()).toEqual({accepted:26,completed:26,pending:0,visible:0,busy:false});
  } finally {r.dispose();stage.remove();vi.restoreAllMocks();}
});

describe('#218图片冻结不改变真实成功序列',()=>{
  it('真实停顿超过800ms的事件仍恢复原240ms间隔，尽管视觉出生时间冻结',()=>{
    const q=new CoinQueue();q.enqueue('nine',9,0,0);q.enqueue('new-sequence',2,2000,0);
    const seen=new Map<string,number>();
    for(let now=0;now<=10000;now+=2)for(const v of q.visuals(now))seen.set(`${v.id}:${v.slot}:${v.born}`,v.release);
    const releases=[...seen.values()].sort((a,b)=>a-b);
    expect(releases).toHaveLength(11);expect(releases[10]!-releases[9]!).toBe(240);
    expect(q.snapshot().completed).toBe(11);
  });
});
