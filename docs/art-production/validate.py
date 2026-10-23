"""Read-only validation for the art checklist and consolidated handoff; no game mutation."""
from pathlib import Path
import json,re,subprocess
BASE=Path(__file__).resolve().parent
ROOT=BASE.parent.parent
d=json.loads((BASE/'checklist.json').read_text())
items={i['id']:i for i in d['items']}
assert len(items)==len(d['items'])==39
assert d['nextTask']==d['nextBrief']['id']
assert len({a['id'] for a in d['legacyCoverage']})==len(d['legacyCoverage'])==83
for a in d['legacyCoverage']: assert a['target'] in items
sha=d['runtimeSourceCommit']
source=subprocess.check_output(['git','show',sha+':src/ui/ctx.ts'],cwd=ROOT,text=True)
pages=set(re.findall(r"'([^']+)'",re.search(r'export type PageId = ([^;]+);',source).group(1)))
assert pages==set(d['pageCoverage']), (pages,set(d['pageCoverage']))
for targets in d['pageCoverage'].values(): assert set(targets)<=items.keys()
done=set();active=set()
def visit(i):
 if i in done:return
 assert i not in active,i
 active.add(i)
 for dep in items[i]['dependsOn']: visit(dep)
 active.remove(i);done.add(i)
for i in items:visit(i)
html=(BASE/'index.html').read_text();md=(BASE/'README.md').read_text()
for i in items:assert f'id="{i}"' in html and f'### {i} ·' in md
assert '/Users/' not in html+md and '/private/' not in html+md
before=[(BASE/f).read_bytes() for f in ['README.md','index.html']]
subprocess.run(['python3',str(BASE/'render.py')],check=True)
assert before==[(BASE/f).read_bytes() for f in ['README.md','index.html']]
h=BASE/'handoff';spec=json.loads((h/'layouts.json').read_text());ids={s['id'] for s in spec['screens']}
assert len(ids)==len(spec['screens'])==20
assert spec['sourceCommit']==sha
assert (h/'layouts.js').read_text()=='window.HANDOFF='+json.dumps(spec,ensure_ascii=False)+';\n'
for s in spec['screens']:
 assert not s['runtimeVerified']
 assert s['back'] is None or s['back'] in ids
 assert len({r['id'] for r in s['regions']})==len(s['regions'])
 for r in s['regions']:
  x,y,w,ht=r['rect'];assert min(x,y)>=0 and min(w,ht)>0 and x+w<=1280 and y+ht<=800
  if r['kind']=='action':assert min(w,ht)>=44
  if r['target']:assert r['target'] in ids
for p in h.iterdir():
 if p.suffix in ['.html','.js','.json','.md']:
  text=p.read_text();assert '/Users/' not in text and '/private/' not in text,p
assert sum(len(s['regions']) for s in spec['screens'])==120
assert sum(len(s['states']) for s in spec['screens'])==121
print(f'PASS 39 tasks, 83 legacy assets, {len(pages)} source-snapshot PageIds, DAG, deterministic render; 20 layouts/120 regions/121 state contracts; links/targets/bounds; no private paths')

# Continuation batches must preserve the entire original work-package set.
if d.get('continuation'):
 c=d['continuation'];plan=json.loads((BASE/c['structuredTasks']).read_text())
 assert plan['sourceChecklistRevision']==d['revision']
 batches={b['id']:b for b in plan['batches']}
 assert len(batches)==len(plan['batches'])
 assert {i for b in batches.values() for i in b['tasks']}==set(items)
 seen=set();visiting=set()
 def check_batch(k):
  if k in seen:return
  assert k not in visiting,k
  visiting.add(k)
  for dep in batches[k]['depends']:check_batch(dep)
  visiting.remove(k);seen.add(k)
 for k in batches:check_batch(k)
 for key in ['tasks','structuredTasks','handoff']:
  p=BASE/c[key];assert p.is_file();assert '/Users/' not in p.read_text() and '/private/' not in p.read_text()
 assert c['firstBatch']==plan['firstProductionBatch'] and c['firstBatch'] in batches
 print('PASS continuation: all 39 IDs covered, batch DAG, current revision, entry files, no private paths')
