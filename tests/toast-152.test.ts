// @vitest-environment happy-dom
import {describe,it,expect} from 'vitest';
import {mountPublicContract as mount} from './t6-helpers';
import {v2Repaired} from './first-repair-helpers';
import {settle} from './t5-helpers';
import {tutorialPhase, ORDER_WARNING_MS} from '../src/domain';
import {newState, sampleConfig} from './helpers';

describe('#152 feedback lifetime',()=>{
 it('ignores an already scheduled blur retry after a higher-priority message replaces it',async()=>{
  const h=await mount();h.app.ui.toasts=[];h.queue.length=0;
  h.app.toast('ok','等待阅读');
  h.root.querySelector<HTMLButtonElement>('[data-action=toast-dismiss]')!.focus();
  h.queue.shift()!();
  h.root.querySelector<HTMLButtonElement>('[data-action=nav]')!.focus();
  const retry=h.queue.shift()!;
  h.app.toast('error','新错误');retry();
  expect(h.text('.toast')).toContain('新错误');
  expect(h.app.ui.toasts.some(t=>t.text==='等待阅读')).toBe(true);
  expect(h.queue).toHaveLength(1);
  h.app.dispose();h.queue.shift()!();
  expect(h.text('.toast')).toContain('新错误');
 });
 it('shows a still-active real deadline after the blocking error is closed',async()=>{
  const h=await mount({state:newState()}),orderId=h.state().orders.offered[0]!;
  expect(h.game.dispatch({type:'AcceptOrder',orderId}).ok).toBe(true);
  expect(h.game.dispatch({type:'SellFruit',fruitId:'apple',qty:1000000}).ok).toBe(false);
  h.advance(h.state().orders.byId[orderId]!.durationMs-ORDER_WARNING_MS);await settle();
  expect(h.text('[role=alert]')).toContain('操作未生效');
  h.click('[data-action=toast-dismiss]');
  expect(h.text('.toast')).toContain('即将超时');
 });
 it('resumes an expired focused message on blur, drains once, and ignores callbacks after disposal',async()=>{
  const h=await mount();h.app.ui.toasts=[];h.queue.length=0;
  h.app.toast('ok','第一条结果');h.app.toast('ok','第二条结果');await settle();
  h.root.querySelector<HTMLButtonElement>('[data-action=toast-dismiss]')!.focus();
  const expires=h.queue.shift()!;expires();
  expect(h.text('.toast')).toContain('第一条结果');
  for(let i=0;i<5;i++)h.app.render();
  expect(h.queue).toHaveLength(0);
  h.root.querySelector<HTMLButtonElement>('[data-action=nav]')!.focus();
  expect(h.queue).toHaveLength(1);
  h.queue.shift()!();
  expect(h.text('.toast')).toContain('第二条结果');
  expires();
  expect(h.text('.toast')).toContain('第二条结果');
  h.queue.shift()!();expect(h.root.querySelector('.toast')).toBeNull();
  h.app.toast('error','保留到dispose');const stale=h.queue.splice(0);
  h.app.dispose();for(const fn of stale)fn();
  expect(h.app.ui.toasts.some(t=>t.text==='保留到dispose')).toBe(true);
 });
 for(const outcome of ['deliver','cancel','expire','session'] as const)it(`retires a real deadline behind errors when the order ends: ${outcome}`,async()=>{
  const config=sampleConfig(),state=newState(config);
  for(const fruit of config.fruits)state.inventory.fruits[fruit.id]=10000;
  const h=await mount({config,state}),orderId=h.state().orders.offered[0]!;
  expect(h.game.dispatch({type:'AcceptOrder',orderId}).ok).toBe(true);
  h.advance(h.state().orders.byId[orderId]!.durationMs-ORDER_WARNING_MS);await settle();
  expect(h.app.ui.toasts.some(t=>t.text.includes('即将超时'))).toBe(true);
  expect(h.game.dispatch({type:'SellFruit',fruitId:'apple',qty:1000000}).ok).toBe(false);await settle();
  expect(h.text('[role=alert]')).toContain('操作未生效');
  if(outcome==='deliver')expect(h.game.dispatch({type:'DeliverOrder',orderId}).ok).toBe(true);
  if(outcome==='cancel')expect(h.game.dispatch({type:'CancelOrder',orderId}).ok).toBe(true);
  if(outcome==='expire')h.advance(ORDER_WARNING_MS);
  if(outcome==='session')expect(h.game.startNewGame({confirmed:true}).ok).toBe(true);
  await settle();expect(h.app.ui.toasts.some(t=>t.text.includes('即将超时'))).toBe(false);
  const shown:string[]=[];
  while(h.root.querySelector('[data-action=toast-dismiss]')){shown.push(h.text('.toast'));h.click('[data-action=toast-dismiss]');}
  expect(shown.join('\n')).not.toContain('即将超时');
  if(outcome!=='session')expect(shown.join('\n')).toContain({deliver:'预定交付',cancel:'预定已取消',expire:'已超时'}[outcome]);
 });
 it('retires the teaching sale instruction immediately after the real sale',async()=>{
  const h=await mount({state:v2Repaired(),guide:true});
  expect(h.game.dispatch({type:'InsertCoins',amountMinor:100}).ok).toBe(true);
  expect(h.game.dispatch({type:'SetBet',symbolId:'apple',amount:1}).ok).toBe(true);
  expect(h.game.dispatch({type:'StartSpin'}).ok).toBe(true);
  expect(h.game.dispatch({type:'CompleteSpin',spinId:h.state().machine.pendingSpin!.spinId}).ok).toBe(true);
  await settle();
  expect(h.app.ui.toasts.some(t=>t.text.includes('接着去库存出售'))).toBe(true);
  expect(h.game.dispatch({type:'SellFruit',fruitId:'apple',qty:20}).ok).toBe(true);
  await settle();
  expect(tutorialPhase(h.state())).toBe('done');
  expect(h.app.ui.toasts.some(t=>t.text.includes('接着去库存出售'))).toBe(false);
  expect(h.app.ui.toasts.some(t=>t.text.includes('出售 苹果 20'))).toBe(true);
 });
 it('does not silently discard an error when more feedback arrives',async()=>{
  const h=await mount();h.app.ui.toasts=[];
  h.app.toast('error','需要处理的错误');
  for(let i=0;i<6;i++)h.app.toast('ok',`结果 ${i}`);
  await settle();
  expect(h.app.ui.toasts.some(t=>t.text==='需要处理的错误')).toBe(true);
  expect(h.root.querySelectorAll('.toast')).toHaveLength(1);
  expect(h.text('[role=alert]')).toContain('需要处理的错误');
 });
 it('preempted feedback keeps its own reading time and closing advances keyboard focus',async()=>{
  const h=await mount();h.app.ui.toasts=[];
  h.app.toast('ok','第一条结果');await settle();
  const previousTimers=h.queue.splice(0);
  h.root.querySelector<HTMLButtonElement>('[data-action=toast-dismiss]')!.focus();
  h.app.toast('error','优先处理错误');await settle();
  expect(document.activeElement).toBe(h.root.querySelector('[data-action=toast-dismiss]'));
  for(const f of previousTimers)f();await settle();
  expect(h.text('.toast')).toContain('优先处理错误');
  expect(h.app.ui.toasts.some(t=>t.text==='第一条结果')).toBe(true);
  const close=h.root.querySelector<HTMLButtonElement>('[data-action=toast-dismiss]')!;close.focus();close.click();
  expect(h.text('.toast')).toContain('第一条结果');
  expect(document.activeElement).toBe(h.root.querySelector('[data-action=toast-dismiss]'));
  h.click('[data-action=toast-dismiss]');
  expect(h.root.querySelector('.toast')).toBeNull();
  expect(document.activeElement?.tagName).not.toBe('BODY');
 });
 it('shows a time-sensitive warning ahead of ordinary feedback without losing the latter',async()=>{
  const h=await mount();h.app.ui.toasts=[];
  h.app.toast('ok','普通结果');await settle();
  h.app.toast('warn','来客已离开');await settle();
  h.app.toast('warn','订单即将到期',true);await settle();
  expect(h.text('.toast')).toContain('订单即将到期');
  h.click('[data-action=toast-dismiss]');
  expect(h.text('.toast')).toContain('来客已离开');
  h.click('[data-action=toast-dismiss]');
  expect(h.text('.toast')).toContain('普通结果');
 });

});
