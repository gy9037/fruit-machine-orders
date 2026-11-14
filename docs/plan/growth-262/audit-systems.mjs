// Offline design model only. Does not import or mutate game saves/configuration.
// node docs/plan/growth-262/audit-systems.mjs > docs/plan/growth-262/systems.audit.json
import fs from 'node:fs';
import crypto from 'node:crypto';
const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const configText = read('../../../config/m1.config.json');
const proposalText = read('systems.proposal.json');
const p = JSON.parse(configText).params, s = JSON.parse(proposalText);
const baselineText = read('../economy-83/baseline.json');
const baseline = JSON.parse(baselineText);
const cells = p.SLOT_TABLE, symbols = Object.keys(p.SYMBOL_REWARD_MAP);
const sum = a => a.reduce((x,y)=>x+y,0);
const assert = (v,m) => { if(!v) throw Error(m); };
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
assert(baseline.inputSha256['config/m1.config.json']===sha(configText),'baseline config identity');
assert(s.train.routeDirection==='clockwise','model supports clockwise train routes only');
assert(p.SCORE_VALUE_MINOR===p.BET_COIN_MINOR,'model supports equal payout and wager unit only');
const existingLuck = Object.fromEntries(Object.entries(p.PROFILE_TABLE).map(([k,d])=>[k,sum(cells.map((c,i)=>c.luck?d.slot_weights[i]:0))/sum(d.slot_weights)]));
const round = n => +n.toFixed(9);
const weights = s.train.routeStartWeights;
const routes = cells.map((_,i)=>Array.from({length:s.train.lamps},(_,j)=>(i+j)%cells.length));
assert(weights.length===cells.length && weights.every(x=>Number.isInteger(x)&&x>0),'start weights');
const trainEv = Object.fromEntries(symbols.map(symbol=>[symbol, sum(routes.map((r,i)=>weights[i]*sum(r.map(j=>cells[j].symbol===symbol?cells[j].multiplier:0))))/sum(weights)]));
const branch=s.train.switchable.outcomeWeights;
const branchTotal=sum(Object.values(branch));
const trainShare=branch.train/branchTotal;
assert(Math.abs(trainShare-s.train.switchable.trainGivenLuck)<1e-12,'train branch consistency');
assert(['eat','gift1','gift2','gift3','train'].every(k=>Number.isInteger(branch[k])&&branch[k]>0),'all current LUCK outcomes retained');
// The non-train branch retains the existing 0/1/2/3 relative distribution.
const oldCounts=p.LUCK_AWARDS.gift_count_weights;
for(const [n,key] of [['0','eat'],['1','gift1'],['2','gift2'],['3','gift3']]) assert(Math.abs(branch[key]/(branchTotal-branch.train)-oldCounts[n]/sum(Object.values(oldCounts)))<1e-12,'relative gift distribution');
const oldGiftRows=baseline.machine.find(x=>x.profile==='baseline').symbols;
const oldGiftConditional=Object.fromEntries(oldGiftRows.map(x=>[x.symbol,x.giftRtp/existingLuck.baseline]));
// Both LUCK cells have identical gift weights and equal main mass in this model.
const luckIndices=cells.flatMap((c,i)=>c.luck?[i]:[]);
assert(luckIndices.length===2&&p.LUCK_AWARDS.gift_weights[p.LUCK_AWARDS.profile][luckIndices[0]]===p.LUCK_AWARDS.gift_weights[p.LUCK_AWARDS.profile][luckIndices[1]],'symmetric conditional gifts');
const luckEv=Object.fromEntries(symbols.map(k=>[k,trainShare*trainEv[k]+(1-trainShare)*oldGiftConditional[k]]));
const profileRows = [];
const modeWeights = {};
for(const [profile,target] of Object.entries(s.train.switchable.profileTargets)) {
  // Choose min/max-paying ordinary cells of each symbol. Mix their total mass
  // to meet 94% ordinary-stop probability and the target EV for EVERY symbol.
  const needed = Object.fromEntries(symbols.map(k=>[k,target-s.train.switchable.luckProbability*luckEv[k]]));
  const min = Object.fromEntries(symbols.map(k=>[k,Math.min(...cells.filter(c=>c.symbol===k).map(c=>c.multiplier))]));
  const max = Object.fromEntries(symbols.map(k=>[k,Math.max(...cells.filter(c=>c.symbol===k).map(c=>c.multiplier))]));
  const minMass = sum(symbols.map(k=>needed[k]/max[k]));
  const maxMass = sum(symbols.map(k=>needed[k]/min[k]));
  const t = (1-s.train.switchable.luckProbability-minMass)/(maxMass-minMass);
  assert(t>=0&&t<=1&&Object.values(needed).every(x=>x>=0),'feasible train profile');
  const probs = cells.map(c=> {
    if(c.luck) return s.train.switchable.luckProbability/2;
    const siblings = cells.filter(x=>x.symbol===c.symbol&&x.multiplier===c.multiplier).length;
    const lo = c.multiplier===min[c.symbol] ? t*needed[c.symbol]/min[c.symbol]/siblings : 0;
    const hi = c.multiplier===max[c.symbol] ? (1-t)*needed[c.symbol]/max[c.symbol]/siblings : 0;
    return lo+hi;
  });
  // Integer weights; largest remainders preserve exactly one million total.
  const integer = probs.map(x=>Math.floor(x*1e6));
  const fractions = probs.map((x,i)=>({i,f:x*1e6-integer[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
  const missing=1e6-sum(integer);
  for(let j=0;j<missing;j++) integer[fractions[j].i]++;
  assert(sum(integer)===1e6,'integer profile mass');
  modeWeights[profile]=integer;
  const luckMass=sum(cells.map((c,i)=>c.luck?integer[i]/1e6:0));
  profileRows.push({profile,weights:integer,symbols:symbols.map(symbol=>{
    const main=sum(cells.map((c,i)=>c.symbol===symbol?integer[i]/1e6*c.multiplier:0));
    const total=main+luckMass*luckEv[symbol];
    assert(Math.abs(total-target)<0.0002 && total<s.train.rtpCap,'train RTP');
    return {symbol,mainRtp:round(main),trainRtp:round(luckMass*trainShare*trainEv[symbol]),giftRtp:round(luckMass*(1-trainShare)*oldGiftConditional[symbol]),totalRtp:round(total)};
  })});
}
// Transparent cash sensitivity, not a full business simulation: all generated
// apple value is sold immediately; a chosen share receives 1.4x channel price.
// Fractional fruit is liquidated in this abstraction (optimistic). No boxes,
// materials, bonds, offer failures, daily cap clocks, or milestone prerequisites.
let seed=2620313;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
function pick(w){let n=rand()*sum(w);for(let i=0;i<w.length;i++){n-=w[i];if(n<0)return i;}return w.length-1;}
function drawApple(){
 const main=pick(modeWeights.baseline);
 const value=i=>cells[i].symbol==='apple'?cells[i].multiplier:0;
 if(!cells[main].luck)return value(main);
 const keys=Object.keys(branch),kind=keys[pick(Object.values(branch))];
 if(kind==='train')return sum(routes[pick(weights)].map(value));
 const count=kind==='eat'?0:Number(kind.slice(4));
 const available=[...p.LUCK_AWARDS.gift_weights[p.LUCK_AWARDS.profile]];available[main]=0;
 let payout=0;for(let n=0;n<count;n++){const i=pick(available);available[i]=0;payout+=value(i);}return payout;
}
const scenarios=[];
for(const premiumShare of [0,0.5,1]) for(const subsidy of [0,63,478]) {
 const endings=[],productions=[];let stopped=0;seed=2620313;
 for(let run=0;run<3000;run++) {
  // Cash pays upgrade + campaign fee. Gifts consume the first generated fruit;
  // their inventory value NEVER directly debits cash.
  // Fixed upfront cost tests pressure, not the legal timing of upgrade/actions.
  let cash=80-s.upgrade.coinCost-s.campaign.feeCoins+subsidy,fruit=0;
  let giftValueRemaining=s.campaign.slots*s.campaign.referrerGiftAppleQty*p.FRUIT_PRICES.apple/p.MONEY_SCALE;
  for(let spin=0;spin<200;spin++){if(cash<1){stopped++;break;}cash-=1;const out=drawApple();fruit+=out;const gift=Math.min(out,giftValueRemaining);giftValueRemaining-=gift;cash+=(out-gift)*(1+0.4*premiumShare);}
  endings.push(cash);productions.push(fruit);
 }
 endings.sort((a,b)=>a-b);
 scenarios.push({premiumShare,upfrontSubsidyCoins:subsidy,runs:3000,maxSpins:200,meanEndingCoins:round(sum(endings)/endings.length),p10:round(endings[300]),p50:round(endings[1500]),p90:round(endings[2700]),stoppedBefore200SpinsFraction:stopped/3000,meanProducedValue:round(sum(productions)/productions.length)});
}
const c=s.campaign;
const apple=p.FRUIT_PRICES.apple/p.MONEY_SCALE;
const base=c.firstBasketAppleQty*apple,normal=base*c.normalPriceBp/10000,paid=normal*(1-c.discountBp/10000),gift=c.referrerGiftAppleQty*apple;
const conversionRows=[0,1,2,3].map(n=>({paidNewBuyers:n,revenue:round(n*paid),basketBaseValue:round(n*base),giftBaseCost:round(n*gift),discountForegone:round(n*(normal-paid)),advertisingFee:c.feeCoins,marginOverFruitBase:round(n*(paid-base-gift)-c.feeCoins)}));
const result={proposalId:s.id,referenceCommit:s.referenceCommit,inputSha256:{config:sha(configText),proposal:sha(proposalText),baseline:sha(baselineText)},train:{conditionalTrainValue:trainEv,conditionalMixedLuckValue:luckEv,recommended:profileRows,mainLuckProbability:s.train.switchable.luckProbability,trainGivenLuck:trainShare,trainProbabilityPerSpin:s.train.switchable.luckProbability*trainShare,probabilitySeenIn100Spins:1-(1-s.train.switchable.luckProbability*trainShare)**100,noComponentOnly:true},campaign:{basketBase:base,normalPrice:normal,discountedPaid:paid,giftBaseCost:gift,initialCoinFee:c.feeCoins,appleReservation:c.slots*c.referrerGiftAppleQty,conversionRows},dailyRewardCeilings:s.dailies.rewardCoinsByStage.map(x=>x*s.dailies.maxCards),stress:{seed:2620313,scenarios,subsidyDefinitions:{0:'No reward injection',63:'Upper sensitivity: beginner 24 + pre-R4 stages 30 + one day tasks 9, all granted upfront',478:'Same upper sensitivity + legacy lifetime 415, all granted upfront'},caveats:['Not stage-completion time/probability or real customer demand.','Immediate liquidation, fractional fruit and upfront rewards overestimate liquidity; 1.4x is only the highest price scenario in this model.','Cash costs charged upfront; first 1.5 base-value fruit reserved for gifts instead of sold. Upgrade/campaign legality and real timing are not simulated.','Does not pay R4 reward before its own threshold. Does not simulate plugin acquisition or loadout legality.','The existing daily repair 20 and other subsidies are excluded, not removed from production.']},remaining:['Full 3-slot component combinations and integer bet-cost/recycle rounding need production gate integration.','Recipe/box paths, actual order needs, finite demand, pause/reload and archive migration need author integration simulation.','A, fee 2, 12-hour demand/new fulfillment, first-demand protection accepted; other probability/budget inputs are pilot candidates. No runtime change or release.']};
console.log(JSON.stringify(result,null,2));
