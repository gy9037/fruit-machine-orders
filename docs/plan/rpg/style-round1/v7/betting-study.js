const stage=document.querySelector('#stage'),viewport=document.querySelector('.viewport');
const variant=document.querySelector('#variant'),stateSelect=document.querySelector('#state');
const data=window.V5_SNAPSHOTS;
const order=['bar','seven','star','watermelon','bell','papaya','orange','apple'];
const names={bar:'BAR',seven:'双七',star:'双子星',watermelon:'西瓜',bell:'铃铛',papaya:'木瓜',orange:'橘子',apple:'苹果'};
const params=new URLSearchParams(location.search);
if(['a','b'].includes(params.get('variant')))variant.value=params.get('variant');
if(['ready','running','result'].includes(params.get('state')))stateSelect.value=params.get('state');
let currentSource;
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function icon(id,extra=''){
  const index=order.indexOf(id);
  return `<span class="symbol ${extra}" data-symbol="${id}" style="--sx:${(index%4)*100/3}%;--sy:${index<4?0:100}%" aria-hidden="true"></span>`;
}
function ring(i){
  if(i<=6)return [1,i+1];
  if(i<=11)return [i-5,7];
  if(i<=18)return [7,7-(i-12)];
  return [7-(i-18),1];
}
function render(){
  document.documentElement.dataset.variant=variant.value;
  document.documentElement.dataset.state=stateSelect.value;
  const source=document.createElement('div');
  source.innerHTML=data.states[stateSelect.value].replaceAll('src="ui-assets/','src="../v5/ui-assets/');
  currentSource=source;
  const credits=[...source.querySelectorAll('.mc-credit b')].map(el=>el.textContent.trim());
  const mainText=source.querySelector('.display-big').textContent;
  const subText=source.querySelector('.display-small').textContent;
  const lamps=data.cells.map(cell=>{
    const [row,col]=ring(cell.index);
    const old=source.querySelector(`[data-key="lamp-${cell.index}"]`);
    return `<div class="lamp ${old.classList.contains('lamp-hit')?'hit':''} ${old.classList.contains('running')?'running':''}" data-cell="${cell.index}" data-symbol="${cell.symbolId}" data-multiplier="${cell.multiplier}" style="grid-row:${row};grid-column:${col}" role="img" aria-label="${esc(old.getAttribute('aria-label'))}">
      ${icon(cell.symbolId)}<b class="multiplier">×${cell.multiplier}</b>${old.classList.contains('lamp-hit')?'<span class="hit-label">中</span>':''}
    </div>`;
  }).join('');
  const presets=[...source.querySelectorAll('.mc-presets button')].map((el,i)=>`<button class="function-key function-${i}" data-preset="${el.dataset.arg}" ${el.disabled?'disabled':''}>${esc(el.textContent)}</button>`).join('');
  const spin=source.querySelector('.spin-btn'),clear=source.querySelector('[data-testid="bets-clear"]');
  const bets=order.map(id=>{
    const old=source.querySelector(`[data-testid="bet-${id}"]`);
    const input=old.querySelector('input'),count=input.value;
    const multipliers=[...new Set(data.cells.filter(c=>c.symbolId===id).map(c=>c.multiplier))].sort((a,b)=>a-b);
    return `<div class="bet-slot" data-bet-id="${id}" data-amount="${count}">
      <div class="bet-meter" aria-label="${names[id]}押分 ${count}">${String(count).padStart(2,'0')}</div>
      <button class="bet-key" type="button" aria-label="${names[id]}下注" ${input.disabled?'disabled':''}>
        ${icon(id)}<span class="bet-name">${names[id]}</span><span class="bet-multipliers">×${multipliers.join('/')}</span>
      </button>
    </div>`;
  }).join('');
  const cost=source.querySelector('[data-testid="spin-cost"]').textContent;
  const costLine=source.querySelector('.cost-text p').textContent;
  document.querySelector('#machine').innerHTML=`
    <div class="credits">
      <div class="credit credit-bets"><small>押分合计</small><strong>${esc(credits[0])}</strong></div>
      <div class="machine-stamp">金果<small>乐园</small></div>
      <div class="credit credit-wallet"><small>可用金币</small><strong>${esc(credits[1])}</strong></div>
    </div>
    <div class="screen-frame"><div class="lamp-grid">${lamps}
      <div class="center-art">
        <div class="print-title"><em>金果乐园</em><b>水果机</b></div>
        <div class="fruit-print">${icon('orange')}${icon('watermelon')}${icon('apple')}</div>
        <div class="status-display"><strong>${esc(mainText)}</strong><span>${esc(subText)}</span></div>
      </div>
    </div></div>
    <div class="function-row">${presets}<button class="function-key clear-key" ${clear.disabled?'disabled':''}>清空</button><button class="function-key start-key" data-testid="spin" ${spin.disabled?'disabled':''}>启动<span>扣款 ${esc(cost)} 币</span></button></div>
    <div class="bet-row">${bets}</div>`;
  const inventory=source.querySelector('.mc-fruits').cloneNode(true);
  inventory.querySelectorAll('li').forEach(li=>{
    const name=li.querySelector('span:not(.fruit-chip)').textContent;
    const id=Object.keys(names).find(id=>names[id]===name);
    const old=li.querySelector('img');
    if(old&&id)old.outerHTML=icon(id,'inventory-symbol');
  });
  const total=source.querySelector('.mc-inv-line').textContent;
  const last=data.result,hit=last.base[0];
  const fruit=data.symbols.find(s=>s.id===hit.symbolId).fruitId;
  const fruitName=source.querySelector(`[data-testid="bet-${hit.symbolId}"] .bet-info b`).textContent;
  const quantity=last.fruitGrant[fruit];
  const record=stateSelect.value==='result'
    ? `<div class="draw-entry"><div class="draw-icon">${icon(hit.symbolId)}</div><div class="draw-main"><span class="entry-index">第 ${Number(last.spinId.split('_')[1])} 次抽取 · 第 ${hit.cellIndex+1} 格</span><strong>${esc(mainText)}</strong><span>押中 ${hit.bet} 注 · 本局扣款 ${last.cost/100} 币</span></div><div class="draw-gain"><b>+${quantity}</b><span>${esc(fruitName)} / 个</span></div></div><div class="log-total"><span>水果已入库</span><span>余额 <b>${esc(credits[1])}</b> 币</span></div>`
    : `<div class="log-empty"><span class="empty-mark">${stateSelect.value==='running'?'···':'—'}</span><strong>${stateSelect.value==='running'?'正在抽取':'还没有抽取记录'}</strong><span>${stateSelect.value==='running'?'停灯后，结果会记在这里。':'完成一次抽取后，在这里查看结果。'}</span></div>`;
  document.querySelector('#ledger').innerHTML=`
    <section class="log-panel"><div class="panel-head"><h2>抽取日志</h2><span>${stateSelect.value==='result'?'最近 1 次':'本次记录'}</span></div>${record}</section>
    <section class="stock-panel"><div class="panel-head"><h2>水果库存</h2><span>单位 / 个</span></div>${inventory.outerHTML}<p class="inventory-total">${esc(total)}</p></section>`;
  stage.dataset.costLine=costLine;
  const url=new URL(location.href);url.searchParams.set('variant',variant.value);url.searchParams.set('state',stateSelect.value);
  history.replaceState(null,'',url);
}
function fit(){const scale=Math.min(1,viewport.clientWidth/1280);stage.style.transform=`scale(${scale})`;viewport.style.height=`${800*scale}px`;}
function showDetail(kind){
  let html='';
  if(kind==='inventory')html='<h2>存货 · 示例快照</h2>'+currentSource.querySelector('.mc-inventory').outerHTML;
  else if(kind==='settlement')html='<h2>本局明细 · 示例快照</h2>'+currentSource.querySelector('.cost-text').outerHTML+currentSource.querySelector('.mc-record-body').outerHTML;
  else html='<h2>下注图案与倍率</h2><p>各图案分别押分，停在已押图案才计奖。倍率不代表命中概率。</p><ul>'+order.map(id=>`<li>${names[id]}：${[...new Set(data.cells.filter(c=>c.symbolId===id).map(c=>c.multiplier))].sort((a,b)=>a-b).map(m=>'×'+m).join(' / ')}</li>`).join('')+'</ul><p>参考图只用于外观与布局；此处倍率来自现有项目配置。</p>';
  document.querySelector('#detail-body').innerHTML=html;
  document.querySelector('#detail-body').querySelectorAll('button').forEach(el=>el.remove());
  document.querySelector('#detail').showModal();
}
variant.addEventListener('change',render);stateSelect.addEventListener('change',render);
document.querySelectorAll('[data-detail]').forEach(el=>el.addEventListener('click',()=>showDetail(el.dataset.detail)));
document.querySelector('.close-dialog').addEventListener('click',()=>document.querySelector('#detail').close());
new ResizeObserver(fit).observe(viewport);
render();fit();
