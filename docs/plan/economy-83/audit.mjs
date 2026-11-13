// Read-only numerical baseline. No game config or save is written.
// Run with Node >= 22.18: node docs/plan/economy-83/audit.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CATALOG_DATA } from '../../../src/domain/catalog/data.ts';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = p => fs.readFileSync(root + p, 'utf8');
const config = JSON.parse(read('config/m1.config.json'));
const p = config.params;
const moneyScale = p.MONEY_SCALE;
const payoutPerBet = p.SCORE_VALUE_MINOR / p.BET_COIN_MINOR;
if (![moneyScale, p.SCORE_VALUE_MINOR, p.BET_COIN_MINOR].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Invalid currency units');
const tasks = JSON.parse(read('src/domain/config/tasks.json')).tasks;
const ratio = r => r.num / r.den;
const sum = a => a.reduce((x,y) => x+y,0);
const cells = p.SLOT_TABLE;
const gifts = p.LUCK_AWARDS.gift_weights[p.LUCK_AWARDS.profile];
const counts = Object.entries(p.LUCK_AWARDS.gift_count_weights).map(([n,w])=>[Number(n),w]);
const countTotal = sum(counts.map(x=>x[1]));
const assert = (ok,msg) => {if (!ok) throw new Error(msg);};
const round = n => Number(n.toFixed(10));
// Enumerate the actual weighted draws without replacement. A second LUCK consumes
// only its own gift; it has zero payout and does not recurse into another award.
function distribution(weights, symbol) {
  const result = new Map();
  const add = (value,prob) => result.set(value,(result.get(value)||0)+prob);
  const value = i => cells[i].symbol === symbol ? cells[i].multiplier : 0;
  const total = sum(weights);
  for(let main=0;main<cells.length;main++) {
    const mass = weights[main]/total;
    if(!cells[main].luck) {add(value(main),mass);continue;}
    function draw(left, used, payout, probability) {
      if(left===0) {add(payout,probability);return;}
      const available = gifts.map((w,i)=>used.has(i)?0:w);
      const denominator = sum(available);
      for(let i=0;i<cells.length;i++) if(available[i]>0) {
        draw(left-1,new Set([...used,i]),payout+value(i),probability*available[i]/denominator);
      }
    }
    for(const [n,w] of counts) draw(n,new Set([main]),0,mass*w/countTotal);
  }
  assert(Math.abs(sum([...result.values()])-1)<1e-10,`probability mass ${symbol}`);
  return result;
}
const machine = Object.entries(p.PROFILE_TABLE).map(([profile,def])=>({
  profile, giftProfile:p.LUCK_AWARDS.profile,
  symbols:Object.keys(p.SYMBOL_REWARD_MAP).map(symbol=>{
    const d=distribution(def.slot_weights,symbol);
    const rtp=sum([...d].map(([v,prob])=>v*prob));
    const main=sum(cells.map((c,i)=>c.symbol===symbol?def.slot_weights[i]*c.multiplier:0))/sum(def.slot_weights);
    const hit=1-(d.get(0)||0);
    return {symbol,mainRtp:round(main*payoutPerBet),giftRtp:round((rtp-main)*payoutPerBet),totalRtp:round(rtp*payoutPerBet),hitProbability:round(hit),twentySpinsNoPayout:round((1-hit)**20)};
  })
}));
const boxes = p.BOX_TYPES.map(box=>{
  const probs=CATALOG_DATA.items.map(i=>ratio(i.drop[box.id]));
  assert(Math.abs(sum(probs)-1)<1e-12,`box mass ${box.id}`);
  const countWeights=Object.entries(box.counts).map(([n,w])=>[Number(n),w]);
  const total=sum(countWeights.map(x=>x[1]));
  const expectedItems=sum(countWeights.map(([n,w])=>n*w/total));
  const base=sum(CATALOG_DATA.items.map((i,j)=>i.basePriceMinor*probs[j]))*expectedItems/moneyScale;
  assert(CATALOG_DATA.items.every(i => (i.basePriceMinor*p.LOW_PRICE_SALE.num) % p.LOW_PRICE_SALE.den === 0), 'Current sale rule rejects fractional minor-unit prices');
  const low=sum(CATALOG_DATA.items.map((i,j)=>(i.basePriceMinor*p.LOW_PRICE_SALE.num/p.LOW_PRICE_SALE.den)*probs[j]))*expectedItems/moneyScale;
  const enh=sum(CATALOG_DATA.items.map((i,j)=>i.origin==='enhancement'?probs[j]:0));
  const atLeastOneEnh=sum(countWeights.map(([n,w])=>w/total*(1-(1-enh)**n)));
  return {id:box.id,priceCoins:box.price/moneyScale,expectedItems,expectedBaseValueCoins:round(base),expectedImmediateSaleCoins:round(low),immediateSaleReturn:round(low/(box.price/moneyScale)),probabilityAnyEnhancement:round(atLeastOneEnh),expectedBoxesToAnyEnhancement:round(1/atLeastOneEnh)};
});
const taskRewards=Object.fromEntries(['beginner','daily','lifetime'].map(category=>[category,sum(tasks.filter(t=>t.category===category).map(t=>t.rewardCoins))]));
const orders=p.ORDER_TIERS.filter(t=>t.weight>0).map(t=>{
 const base=sum(Object.entries(t.needs).map(([f,n])=>p.FRUIT_PRICES[f]*n));
 return {id:t.id,probability:t.weight/sum(p.ORDER_TIERS.map(t=>t.weight)),baseValueCoins:base/moneyScale,rewardCoins:Math.floor(base*t.reward_bp/10000)/moneyScale,bondCoins:Math.floor(base*t.bond_bp/10000)/moneyScale,deadlineSeconds:t.deadline_seconds};
});
const inputs=['config/m1.config.json','src/domain/config/tasks.json','src/domain/catalog/data.ts','src/domain/rtp.ts','src/domain/tasks.ts','src/domain/customers.ts'];
const result={
 referenceCommit:'02e14cc0734c49696e99d8985d27fceab64adbe7',configVersion:config.version,
 identityNotice:'referenceCommit is the source baseline, not a claim about current HEAD. inputSha256 identifies the exact inputs of this run.',
 inputSha256:Object.fromEntries(inputs.map(path=>[path,crypto.createHash('sha256').update(read(path)).digest('hex')])),
 method:'Independent weighted-path enumeration with floating-point mass checks; no sampling or game saves. One-point bet, no components, value before fruit integer rounding with carried remainder.',
 machine,boxes,orders,taskRewards,
 dailySpinRewards:sum(tasks.filter(t=>t.category==='daily'&&t.metric==='spins').map(t=>t.rewardCoins)),
 assumptions:[
 'LUCK gift profile remains baseline even when the main-stop profile differs.',
 'RTP is payout value / bet cost; not cash profit, order income, task income or daily repair income.',
 'Twenty-spin no-payout means twenty independent fixed-symbol bets with enough funds; other selected symbols are absent.',
 'Box calculations apply to ordinary random catalog boxes, not the fixed tutorial repair box.',
 'Fruit payouts are valued at base price and point payouts at face value; neither is net profit.',
 'Box sale values assume every drawn item is sold immediately at the standing 60% price. They exclude use value, tasks and limited buyback.',
 'Any enhancement is not necessarily a desired or legally installable enhancement; expected boxes assume independent affordable purchases.',
 'Task totals require every threshold reached and manually claimed. Daily total is a ceiling, not expected income per session.',
 'Customer supply, five regulars, recipes, all loadouts, bankruptcy tails and full-loop natural pacing remain unmeasured.',
 'The historical 2026-10-19 economy simulator uses obsolete rules and is not reused as current evidence.'
 ]
};
console.log(JSON.stringify(result,null,2));
