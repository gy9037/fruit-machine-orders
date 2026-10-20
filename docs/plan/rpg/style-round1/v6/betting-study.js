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
  document.querySelector('#plate').src=`panel-plate-${variant.value}.png`;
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
      <div class="machine-stamp">金果乐园<small>1987</small></div>
      <div class="credit credit-wallet"><small>可用金币</small><strong>${esc(credits[1])}</strong></div>
    </div>
    <div class="screen-frame"><div class="lamp-grid">${lamps}
      <div class="center-art">
        <div class="print-title"><em>金果乐园</em><b>水果机</b></div>
        <div class="fruit-print">${icon('orange')}${icon('watermelon')}${icon('apple')}</div>
        <div class="status-display"><strong>${esc(mainText)}</strong><span>${esc(subText)}</span></div>
      </div>
    </div></div>
    <div class="cost-strip"><span>八项分别押分 · 押中对应图案计奖</span><b>本次扣款 <strong>${esc(cost)}</strong> 币</b></div>
    <div class="function-row">${presets}<button class="function-key clear-key" ${clear.disabled?'disabled':''}>清空</button><button class="function-key start-key" data-testid="spin" ${spin.disabled?'disabled':''}>启动<span>扣款 ${esc(cost)} 币</span></button></div>
    <div class="bet-row">${bets}</div>`;
  const inventory=source.querySelector('.mc-fruits').outerHTML;
  const total=source.querySelector('.mc-inv-line').textContent;
  const brief=stateSelect.value==='result'?`${mainText} · ${subText}`:stateSelect.value==='running'?'正在跑灯，停灯后显示结果。':'尚无开奖记录';
  document.querySelector('#stock-note').innerHTML=`
    <div class="paper-clip" aria-hidden="true"></div><span class="note-kicker">荣记 · 随手记</span><h2>存货速览</h2>${inventory}<p class="inventory-total">${esc(total)}</p>
    <div class="last-result"><small>本局结果</small><p>${esc(brief)}</p></div>
    <p class="note-foot">详细结算与库存操作<br>从下方入口展开</p>`;
  document.querySelector('#stock-note').hidden=variant.value==='a';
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
