// @vitest-environment happy-dom
import {describe,it,expect} from 'vitest';
import {sampleConfig} from './helpers';
import {withItems} from './t4-helpers';
import {withBuybackRows} from './shop-115-helpers';
import {mount,newState} from './t6-helpers';
import {instanceLabel} from '../src/ui/format';
import {renderPrologue,PROLOGUE_SHOTS} from '../src/ui/views/prologue';
const config=sampleConfig();
const junk=config.items.find(d=>d.kind==='junk')!;
const seed=withBuybackRows(withItems(newState(config),config,[{defId:'efficiency'},{defId:'efficiency',upgrade:{pathId:'efficiency',level:2}},{defId:junk.id},{defId:junk.id},{defId:'cable_tie'}]),config,['efficiency',junk.id],{pool:'compat'});
const deny=[...Object.keys(seed.inventory.items),...config.items.map(d=>d.id)];
function scan(root:HTMLElement){
 const text=(root.textContent??'')+[...root.querySelectorAll('[title],[aria-label],[alt]')].map(e=>['title','aria-label','alt'].map(a=>e.getAttribute(a)||'').join(' ')).join(' ');
 for(const id of deny)expect(text,`exposed ${id}`).not.toContain(id);
 expect(text).not.toMatch(/\b(?:V\d{2}[a-z]|it_\d+|bx_\d+|sp_\d+)\b/);
 return text;
}
function raw(h:Awaited<ReturnType<typeof mount>>){return h.storage.keys().sort().map(k=>[k,h.storage.peek(k)]);}
describe('#240 Actual drawer/detail/batch confirmations preserve internal records',()=>{
 for(const channel of ['inventory','buyback','lowprice'] as const)for(const kind of ['component','junk'] as const)it(`${channel} ${kind}: drawer/detail -> dialog -> batch -> cancel -> export -> confirm`,async()=>{
   const h=await mount({config,state:structuredClone(seed)});
   const defId=kind==='component'?'efficiency':junk.id;
   const first=Object.values(seed.inventory.items).find(i=>i.defId===defId)!;
   const before=structuredClone(h.state());const disk=raw(h);
   const enter=()=>{
    if(channel==='inventory'){
      h.app.navigate('inventory');h.click(`[data-testid=inv-tab-${kind==='component'?'components':'materials'}]`);
      h.click(`[data-action=inv-select][data-arg="${kind==='component'?first.id:defId}"]`);scan(h.root);
      h.click(`[data-action=lowprice-sell][data-arg="${defId}"]`);
    }else{
      h.app.navigate('shop');if(h.root.querySelector('[data-testid=back-shop-home]'))h.click('[data-testid=back-shop-home]');h.click(`[data-testid=shop-${channel}]`);
      h.click(`[data-action=shop-select][data-arg="${defId}"]`);scan(h.root);
      h.click(`[data-action=shop-detail-sell][data-arg="${defId}"]`);
    }
   };
   enter();scan(h.root);expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();
   h.click('[data-action=qty-inc]');scan(h.root);
   expect(h.root.querySelectorAll('.sale-items li').length).toBe(2);
   if(kind==='component')expect(scan(h.root)).toContain('Lv2');
   expect(h.root.querySelector(`[data-key="sale-${first.id}"]`)).not.toBeNull();
   h.click('[data-testid=dialog-cancel]');expect(h.state()).toEqual(before);expect(raw(h)).toEqual(disk);
   h.app.navigate('recovery');h.click('[data-action=export-save]');
   for(const id of Object.keys(before.inventory.items))expect(h.downloads.at(-1)!.text).toContain(id);
   enter();h.click('[data-action=qty-inc]');h.click('[data-testid=dialog-confirm]');scan(h.root);
   expect(Object.values(h.state().inventory.items).filter(i=>i.defId===defId)).toHaveLength(0);
   expect(h.state().wallet.cash).toBeGreaterThan(before.wallet.cash);
   h.app.dispose();
 });
 it('workshop component detail dialog keeps label and hides IDs',async()=>{
   const h=await mount({config,state:structuredClone(seed)});h.app.navigate('workshop');scan(h.root);
   for(const item of Object.values(seed.inventory.items).filter(i=>i.kind==='component')){
    h.click(`[data-action=ws-part-info][data-arg="${item.id}"]`);
    const text=scan(h.root);expect(text).toContain(instanceLabel(config,item));
    expect(h.root.querySelector('[data-testid=dialog]')).not.toBeNull();h.click('[data-testid=dialog-cancel]');
   }
 });
 it('all 19 caption/blank frames preserve only internal caption binding',()=>{
  for(const [shot,s] of PROLOGUE_SHOTS.entries())for(const [line,c] of s.captions.entries()){
    const root=document.createElement('div');root.innerHTML=renderPrologue({mode:'replay',phase:'play',shot,line,playing:true,pause:null},'none',true,{status:null,error:null,notice:null});scan(root);
    if(c.id)expect(root.querySelector('[data-line]')?.getAttribute('data-line')).toBe(c.id);
  }
 });
});
