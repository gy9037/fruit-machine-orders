// @vitest-environment happy-dom
import {describe,it,expect} from 'vitest';
import {mount} from './t6-helpers';
import {v2Repaired} from './first-repair-helpers';
import {settle} from './t5-helpers';
import {tutorialPhase} from '../src/domain';

describe('#152 feedback lifetime',()=>{
 it('retires the teaching sale instruction immediately after the real sale',async()=>{
  const h=await mount({state:v2Repaired(),guide:true});
  expect(h.game.dispatch({type:'InsertCoins',amountMinor:100}).ok).toBe(true);
  expect(h.game.dispatch({type:'SetBet',symbolId:'apple',amount:1}).ok).toBe(true);
  expect(h.game.dispatch({type:'StartSpin'}).ok).toBe(true);
  expect(h.game.dispatch({type:'CompleteSpin',spinId:h.state().machine.pendingSpin!.spinId}).ok).toBe(true);
  await settle();
  expect(h.app.ui.toasts.some(t=>t.text.includes('接着去库存散卖'))).toBe(true);
  expect(h.game.dispatch({type:'SellFruit',fruitId:'apple',qty:20}).ok).toBe(true);
  await settle();
  expect(tutorialPhase(h.state())).toBe('done');
  expect(h.app.ui.toasts.some(t=>t.text.includes('接着去库存散卖'))).toBe(false);
  expect(h.app.ui.toasts.some(t=>t.text.includes('散卖 苹果 20'))).toBe(true);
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
