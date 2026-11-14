import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const read = p => fs.readFileSync(new URL(p, import.meta.url),'utf8');
const proposalText = read('./retail-goals.proposal.json');
const p = JSON.parse(proposalText);
const base = JSON.parse(read('../economy-83/baseline.json'));
const configText = read('../../../config/m1.config.json');
const config = JSON.parse(configText);
assert.equal(crypto.createHash('sha256').update(configText).digest('hex'), base.inputSha256['config/m1.config.json'], 'Baseline config drift');
assert.equal(p.status,'mechanisms-accepted-parameters-pilot-not-production');
assert.equal(p.sourceBaseline,base.referenceCommit);
assert.equal(p.parameters.displayMoneyScale,config.params.MONEY_SCALE);
assert.equal(new Set(p.tasks.map(t=>t.id)).size,p.tasks.length);
for (const t of p.tasks) {
  assert(p.stages.some(s=>s.id===t.stage));
  assert(Number.isSafeInteger(t.target) && t.target>0);
  assert.equal(t.rewardCoins,0);
}
const walk=(id,path=[])=>{
  assert(!path.includes(id),'Circular stage prerequisite');
  const stage=p.stages.find(s=>s.id===id);assert(stage);
  for(const prev of stage.prerequisites)walk(prev,[...path,id]);
};
p.stages.forEach(s=>walk(s.id));
assert(!p.stages.find(s=>s.id==='R3').prerequisites.includes('R2'));
const q=p.parameters;
assert(p.stages.find(s=>s.id==='R1').condition.includes('anyDistinct('+q.r1RequiredDistinctActions+','));
assert(q.r1RequiredDistinctActions<=p.tasks.filter(t=>t.stage==='R1').length);
for (const [id,key] of [['r4-produce','r4ProducedValueMinor'],['r4-sell','r4SoldValueMinor'],['r4-flow','r4MinFlowRatioBp'],['r4-funds','r4AvailableFundsMinor']]) {
  assert.equal(p.tasks.find(t=>t.id===id).target,q[key],id+' target drift');
}
const results=p.examples.map(c=>{
  const x=c.input;
  const result=c.kind==='R1'
    ? x.tutorialFactsComplete && new Set(x.actions.filter(id=>p.tasks.some(t=>t.id===id && t.stage==='R1'))).size>=q.r1RequiredDistinctActions
    : x.prerequisites && x.activeMs>=q.r4WindowActiveMs
      && x.produced>=q.r4ProducedValueMinor && x.sold>=q.r4SoldValueMinor
      && x.sold*10000>=x.produced*q.r4MinFlowRatioBp
      && x.walletSpendable+x.redeemableCredit-x.paymentReserved>=q.r4AvailableFundsMinor;
  assert.equal(result,c.expected,c.name);
  return {name:c.name,result};
});
const rtp=base.machine.find(m=>m.profile==='baseline').symbols.find(s=>s.symbol==='apple').totalRtp;
const scale=config.params.MONEY_SCALE;
const output={
  proposalSha256:crypto.createHash('sha256').update(proposalText).digest('hex'),
  referenceCommit:base.referenceCommit,
  checks:results,
  tasks:p.tasks.length,
  stageRewardCoins:p.stages.reduce((s,x)=>s+x.rewardCoins,0),
  preR4StageRewardCoins:p.stages.filter(s=>s.id!=='R4').reduce((n,s)=>n+s.rewardCoins,0),
  r4:{
    windowActiveMinutes:q.r4WindowActiveMs/60000,
    producedValueCoins:q.r4ProducedValueMinor/scale,
    soldValueCoins:q.r4SoldValueMinor/scale,
    availableFundsCoins:q.r4AvailableFundsMinor/scale,
    allAppleEquivalentQty:q.r4ProducedValueMinor/config.params.FRUIT_PRICES.apple,
    targetAtMeanAppleOnlyOnePointSpins:Math.ceil(q.r4ProducedValueMinor/scale/rtp),
    expectedValueCostCoins:q.r4ProducedValueMinor/scale/rtp,
    illustrativeSalesIncomeAt140Percent:q.r4SoldValueMinor/scale*1.4,
    illustrativeCashDeltaBeforeOtherCosts:q.r4SoldValueMinor/scale*1.4-q.r4ProducedValueMinor/scale/rtp
  },
  caveats:[
    'This validates a design contract and illustrative arithmetic, not production reducers or natural gameplay.',
    'No empirical stage completion time, quantile, profit, fire-train RTP, acquisition or churn simulation is claimed.',
    'Mean-output wager cost is a ratio of expected values, not expected stopping time; order demand and affordability are not guaranteed.',
    'All-apple quantity is a unit illustration, not an apple-only order strategy.',
    'walletSpendable is already net of order bonds; paymentReserved is activity cash obligation only, subtracted once.',
    'Stage total excludes existing beginner/daily/legacy entitlements and their possible overlap in funding.',
    'No proposed values are loaded by the game.'
  ]
};
fs.writeFileSync(new URL('./retail-goals.audit.json',import.meta.url),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(output,null,2));
