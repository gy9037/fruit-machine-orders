"""Render the read-only art checklist. No network, dependencies or game writes."""
from pathlib import Path
from html import escape as e
import json

HERE=Path(__file__).resolve().parent
d=json.loads((HERE/'checklist.json').read_text())
items=d['items']; by_id={x['id']:x for x in items}
next_item=by_id[d['nextTask']]
assert d['nextBrief']['id']==next_item['id'], 'Update nextBrief together with nextTask'
parents={'shared':'共用','scene':'主界面与人物','machine':'机台','warehouse':'仓库经营','workshop':'改装','phone':'手机与订单','destination':'外出目的地','search':'搜箱','operations':'经营流程整合'}
def join(xs):return '、'.join(xs) if xs else '无前置阻塞'
def link_task(i):return f'<a href="#{i}" class="task-link">{i} {e(by_id[i]["title"])}</a>'
def ul(xs):return '<ul>'+''.join('<li>'+e(x)+'</li>' for x in xs)+'</ul>'
def td(s):return e(str(s))
def source_url(s):
 if 'url' in s:return s['url']
 p=s.get('path','')
 if p=='checklist.json':return p
 p=(HERE/p).resolve()
 repo=HERE.parent.parent
 return 'https://github.com/gy9037/fruit-machine-orders/blob/'+d['baseCommit']+'/'+str(p.relative_to(repo))

css='''*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#f4f2e9;color:#21382f;font:16px/1.65 system-ui,-apple-system,sans-serif}main{max-width:1280px;margin:auto;padding:30px}h1{font-size:32px;line-height:1.3}h2{font-size:24px;margin:30px 0 12px}h3{font-size:19px}a{color:#236650;text-underline-offset:3px}p{max-width:1050px}.sub{color:#5c685e}.box,.baseline,.task,.next{border:1px solid #c6cec0;border-radius:10px;background:#fffdf7;padding:20px;margin:14px 0}.next{border-left:6px solid #2a7258;background:#e9f0e3}.stats{display:flex;flex-wrap:wrap;gap:12px}.badge{display:inline-block;padding:3px 10px;background:#e5ecdf;border-radius:5px;font-size:14px}.flow{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}.flow div{background:#264e40;color:#fff;padding:16px;border-radius:8px}.flow small{display:block;color:#e0e8d6;margin-top:8px}.toolbar{position:sticky;top:0;z-index:5;background:#f4f2e9f5;backdrop-filter:blur(8px);padding:14px 0;display:flex;gap:10px;flex-wrap:wrap;border-bottom:1px solid #c6cec0}input,select,button{font:inherit;min-height:44px;padding:8px 12px;border:1px solid #849985;border-radius:6px;background:#fffdf7;color:#21382f}input{flex:1;min-width:160px}button{cursor:pointer}button:hover{background:#e5ecdf}nav{display:flex;gap:14px;flex-wrap:wrap;margin:14px 0}.phase-head{margin-top:36px;padding-top:8px;border-top:2px solid #839b86}.phase-head p{color:#556751}.task{padding:0;scroll-margin-top:125px}.task summary{cursor:pointer;padding:16px 20px;display:flex;gap:10px;align-items:baseline;flex-wrap:wrap}.task summary strong{flex:1;min-width:200px}.task summary .status{color:#675126;background:#f4e9c6;padding:2px 8px;border-radius:5px;font-size:14px}.task-body{padding:0 20px 22px}.task-body dl{display:grid;grid-template-columns:125px 1fr;gap:12px;margin:8px 0}.task-body dt{font-weight:650}.task-body dd{margin:0;overflow-wrap:anywhere}.dependencies a{margin-right:14px;display:inline-block}details:not(.task)>summary{cursor:pointer;font-weight:650;padding:10px 0}table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:10px;border:1px solid #ccd2c7;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#e5ecdf}.table-wrap{overflow:auto}.columns{display:grid;grid-template-columns:1fr 1fr;gap:18px}li{margin:5px 0}.muted{color:#667165;font-size:14px}#result{margin:10px 0}.hidden,[hidden]{display:none!important}footer{margin:36px 0;font-size:14px;border-top:1px solid #c6cec0;padding-top:18px}@media(max-width:720px){main{padding:16px}h1{font-size:27px}.flow,.columns{grid-template-columns:1fr}.task-body dl{grid-template-columns:1fr;gap:5px}.task-body dd{margin-bottom:12px}.toolbar{position:static}table{min-width:680px}.task{scroll-margin-top:15px}}@media print{.toolbar{display:none}.task-body{display:block}.task{break-inside:avoid}.flow{grid-template-columns:repeat(4,1fr)}}'''
html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>美术需求分阶段清单</title><style>'+css+'</style><main>'
html+='<h1>美术需求分阶段清单</h1><p>先把布局交给开发，再把细节放回界面。每个界面独立推进，已确认方向不反复重选。</p>'
html+=f'<div class="stats"><span class="badge">{len(d["baselines"])} 项已定方向</span><span class="badge">{len(items)} 个工作包</span><span class="badge">{len(d["legacyCoverage"])} 个旧资产全部有去向</span><span class="badge">{len(d["pageCoverage"])} 个现有页面全部覆盖</span></div>'
html+='<p class="muted">本表区分视觉方向、布局交接、资源完成与游戏内验收。工作包是交付单元，不代表同等数量的选择或新界面。</p>'
if d.get('continuation'):
 c=d['continuation'];html+='<p><a href="'+e(c['tasks'],quote=True)+'">后续分批任务</a> · <a href="'+e(c['handoff'],quote=True)+'">新会话接手</a> · Skill '+e(c['skillVersion'])+'</p>'
html+='<div class="flow"><div>① 整体布局<small>入口、信息区、主要操作、遮挡</small></div><div>② 共用部件<small>先代表样本，再成组制作</small></div><div>③ 合回父图<small>部件放回界面检查一致性</small></div><div>④ 游戏内验证<small>开发截图、修复差异、逐批验收</small></div></div>'
n=d['nextBrief']
html+='<section class="next"><h2>下一项：'+e(next_item['id']+' '+next_item['title'])+'</h2><p>'+e(n['purpose'])+'</p><p>已定：'+e(n['keepSummary'])+'</p><div class="columns"><div><h3>本轮会交</h3>'+ul(n['produce'])+'</div><div><h3>你只需要看</h3>'+ul(n['userLooksAt'])+'</div></div><p><b>完成后：</b>'+e(n['exit'])+'</p><a href="#'+next_item['id']+'" class="task-link">查看本项完整说明</a></section>'
html+='<details class="box"><summary>已确认方向 · 直接沿用</summary>'+''.join('<p><b>'+e(x['title'])+' · '+e(x['status'])+'</b><br>'+e(x['value'])+'</p>' for x in d['baselines'])+'</details>'
html+='<details class="box"><summary>确认规则与交付标准</summary>'+ul(list(d['statusPolicy'].values())+d['notes'])+'<p>标准灰盒包：完整画幅、状态预览、区域/热点、字段与动作、返回路径、图层/锚点、版本和未定项。原始图与动态数据分开。</p></details>'
html+='<nav>'+''.join('<a href="#phase-'+x['id']+'">'+e(x['title'])+'</a>' for x in d['phases'])+'<a href="#coverage">旧资产去向</a><a href="#conflicts">旧稿冲突</a></nav>'
html+='<div class="toolbar"><label class="sr">查找 <input id="search" placeholder="搜索仓库、按钮、存档或编号"></label><select id="phase" aria-label="阶段"><option value="all">全部阶段</option>'+''.join('<option value="'+x['id']+'">'+e(x['title'])+'</option>' for x in d['phases'])+'</select><select id="parent" aria-label="所属界面"><option value="all">全部界面</option>'+''.join('<option value="'+k+'">'+v+'</option>' for k,v in parents.items())+'</select><button id="expand">展开当前结果</button><button id="collapse">收起</button><button id="reset">清除筛选</button></div><p id="result" aria-live="polite"></p>'
for phase in d['phases']:
 html+='<section class="phase-section" data-phase="'+phase['id']+'" id="phase-'+phase['id']+'"><div class="phase-head"><h2>'+e(phase['title'])+'</h2><p>'+e(phase['gate'])+'</p></div>'
 for x in items:
  if x['phase']!=phase['id']:continue
  search=e(json.dumps(x,ensure_ascii=False).lower(),quote=True)
  html+=f'<details class="task" id="{x["id"]}" data-phase="{x["phase"]}" data-parent="{x["parent"]}" data-search="{search}"><summary><b>{x["id"]}</b><strong>{e(x["title"])}</strong><span class="status">{e(x["status"])}</span></summary><div class="task-body"><p class="badge">{e(x["developmentNeed"])}</p><dl>'
  for label,key in [('包含什么','scope'),('这次确认什么','confirm'),('交给开发什么','deliver'),('完成标准','accept'),('后面再做什么','later'),('谁负责','owner'),('制作关系','parentOrder'),('来源','source')]:html+=f'<dt>{label}</dt><dd>{e(x[key])}</dd>'
  html+='<dt>整包涉及依赖</dt><dd class="dependencies">'+('；'.join(link_task(i) for i in x['dependsOn']) or '无前置阻塞；按本项说明开始')+'</dd><dt>完成层级</dt><dd>'+e('；'.join(x['progress'].values()))+'</dd></dl>'
  if x.get('subBatches'):
   html+='<h3>可独立交付的子批次</h3><p>各子批次只等自己的前置项；无需等待整个工作包。</p>'+''.join('<div class="box"><b>'+e(b['title'])+'</b><p class="dependencies">'+('；'.join(link_task(i) for i in b['needs']))+'</p><p>'+e(b['note'])+'</p><span class="badge">'+e(b['status'])+'</span></div>' for b in x['subBatches'])
  if x['legacyAssets']:html+='<details><summary>对应旧资源 ID</summary><p class="muted">'+e(join(x['legacyAssets']))+'</p></details>'
  html+='</div></details>'
 html+='</section>'
html+='<section id="conflicts"><h2>旧稿冲突与处理</h2>'+''.join('<div class="box"><b>'+e(x['id']+' · '+x['topic'])+'</b><p>'+e(x['resolution'])+'</p><div class="dependencies">'+' '.join(link_task(i) for i in x['blocks'])+'</div></div>' for x in d['conflicts'])+'</section>'
html+='<section id="coverage"><h2>覆盖检查</h2><details class="box"><summary>'+str(len(d['legacyCoverage']))+' 个旧资产的去向（含替代、取消与后置）</summary><div class="table-wrap"><table><thead><tr><th>旧 ID</th><th>旧批次</th><th>工作包</th><th>处理</th><th>说明</th></tr></thead><tbody>'+''.join('<tr><td>'+e(x['id'])+'</td><td>'+e(x['oldBatch'])+'</td><td>'+link_task(x['target'])+'</td><td>'+e(x['disposition'])+'</td><td>'+e(x['note'])+'</td></tr>' for x in d['legacyCoverage'])+'</tbody></table></div></details>'
html+='<details class="box"><summary>'+str(len(d['pageCoverage']))+' 个现有页面与补充状态</summary>'+''.join('<p><b>'+e(k)+'</b> → '+'；'.join(link_task(i) for i in v)+'</p>' for k,v in d['pageCoverage'].items())+'<p>额外覆盖：接待操作、手机四页签及其视觉状态、教程/阶段反馈、全局弹窗及异常状态。是否已实现按代码核对。</p></details></section>'
html+='<details class="box"><summary>需求来源与可追溯记录</summary><ul>'+''.join('<li><a href="'+e(source_url(x),quote=True)+'">'+e(x['id']+' · '+x['label'])+'</a>：'+e(x['role'])+'</li>' for x in d['sources'])+'</ul></details>'
html+='<footer>'+e(d['date'])+' · 修订 '+str(d['revision'])+' · 基线 '+d['baseCommit']+' · <a href="README.md">文字版</a> · <a href="checklist.json">结构化清单</a> · <a href="https://github.com/gy9037/fruit-machine-orders/issues/'+str(d['issue'])+'">任务 #'+str(d['issue'])+'</a><p>本页只读；展开、筛选与点击不表示批准。图片、原始反馈留在本地。后续由 Agent 根据明确反馈更新版本和任务状态。</p></footer></main>'
html+='''<script>
const tasks=[...document.querySelectorAll('.task')],s=document.querySelector('#search'),p=document.querySelector('#phase'),parent=document.querySelector('#parent');
function filter(){let n=0;const q=s.value.trim().toLowerCase();for(const t of tasks){const show=(p.value==='all'||t.dataset.phase===p.value)&&(parent.value==='all'||t.dataset.parent===parent.value)&&t.dataset.search.includes(q);t.hidden=!show;if(show)n++}for(const section of document.querySelectorAll('.phase-section'))section.hidden=![...section.querySelectorAll('.task')].some(t=>!t.hidden);document.querySelector('#result').textContent=`显示 ${n} / ${tasks.length} 项。展开任一项可看确认内容、交付物和依赖。`}
for(const el of [s,p,parent])el.addEventListener('input',filter);
document.querySelector('#expand').onclick=()=>tasks.filter(t=>!t.hidden).forEach(t=>t.open=true);
document.querySelector('#collapse').onclick=()=>tasks.forEach(t=>t.open=false);
function reset(){s.value='';p.value='all';parent.value='all';filter()}
document.querySelector('#reset').onclick=reset;
for(const a of document.querySelectorAll('.task-link'))a.addEventListener('click',()=>{reset();const t=document.querySelector(a.getAttribute('href'));if(t)t.open=true});
filter();if(location.hash){const t=document.querySelector(location.hash);if(t?.classList.contains('task'))t.open=true}
</script></html>'''
(HERE/'index.html').write_text(html)

md=['# 美术需求与分阶段交付清单','',f'修订：{d["revision"]}；日期：{d["date"]}；任务：[#{d["issue"]}](https://github.com/gy9037/fruit-machine-orders/issues/{d["issue"]})；代码基线：`{d["baseCommit"]}`。','', '[打开可筛选清单](index.html) · [结构化数据](checklist.json)','',d['scope'],'','## 推进方法','',d['workflow'],'']
if d.get('continuation'):
 c=d['continuation'];md += ['[后续分批任务]('+c['tasks']+') · [新会话接手]('+c['handoff']+') · Skill '+c['skillVersion'],'']
md += ['- '+x for x in d['notes']]+['']
md += ['技术规格由 Agent 处理。用户每轮看一个可理解的画面或一组代表状态，确认布局与观感；不是逐个资产审批。','', '## 已确认基线','']
md += ['- **'+x['title']+'（'+x['status']+'）**：'+x['value'] for x in d['baselines']]
md += ['', '## 当前下一项：'+next_item['id']+' '+next_item['title'],'',n['purpose'],'','交付：']+['- '+x for x in n['produce']]+['','用户看：']+['- '+x for x in n['userLooksAt']]+['',n['exit'],'']
md += ['## 完成层级与变更规则','']+['- '+x for x in d['statusPolicy'].values()]
md += ['','每一项灰盒必须有：完整画幅、代表状态、区域/热点、字段与动作、返回路径、图层/锚点、版本、未定项。成品包使用 V01 的 manifest 契约。','']
for phase in d['phases']:
 md += ['## '+phase['title'],'',phase['gate'],'']
 for x in items:
  if x['phase']!=phase['id']:continue
  md += [f'### {x["id"]} · {x["title"]}','',f'状态：**{x["status"]}**；所属：{parents[x["parent"]]}；开发需求：{x["developmentNeed"]}。',f'整包涉及依赖：{join(x["dependsOn"])}。','']
  for label,key in [('内容','scope'),('本轮确认','confirm'),('交付','deliver'),('完成标准','accept'),('后置细节','later'),('负责人','owner'),('来源','source')]:md+=['- **'+label+'**：'+x[key]]
  if x.get('subBatches'):
   md+=['','子批次各自满足依赖即可交付：','']+['- **'+b['title']+'**：前置 '+join(b['needs'])+'；'+b['note']+'。状态：'+b['status'] for b in x['subBatches']]
  md+=['']
md+=['## 旧稿冲突','']+['- **'+x['id']+' '+x['topic']+'**：'+x['resolution'] for x in d['conflicts']]
md+=['','## '+str(len(d['legacyCoverage']))+' 个旧资产的去向','', '来源：PR #52 的待审清单（`e0ca72f`）；所有条目有去向，不代表全部应按旧规格制作。','', '| 旧 ID | 旧批次 | 工作包 | 处理 | 说明 |','|---|---|---|---|---|']
md += ['| '+ ' | '.join(x[k].replace('|','／') for k in ['id','oldBatch','target','disposition','note'])+' |' for x in d['legacyCoverage']]
md+=['','## 页面覆盖','']+['- `'+k+'` → '+join(v) for k,v in d['pageCoverage'].items()]
md+=['','## 维护与恢复','', '1. 后续执行读 `next-tasks.md`，从当前 `nextTask` 对应子批开始；共用项按实际依赖核对。','2. 在 `checklist.json` 更新明确反馈、状态和交付证据；推进时同步 nextTask 与 nextBrief，再运行 `python3 docs/art-production/render.py`。','3. 每个布局或资源批次建立/关联实施 Issue，交接后记录 commit/PR、截图、未完成和下一步。','4. 不以此清单自动批准玩法变化、费用、发布或 T7；不把待开发功能写成已存在。','5. 旧资产映射保留，新增资产需要关联父界面；布局变化只回归受影响的子项与消费者。','6. 本页没有审批按钮；浏览记录不是确认记录。原始图与原始讨论不进入 Git。','']
md+=['## 来源','']+['- ['+x['label']+']('+source_url(x)+')：'+x['role'] for x in d['sources']]
(HERE/'README.md').write_text('\n'.join(md)+'\n')
print('Rendered README.md and index.html from checklist.json')
