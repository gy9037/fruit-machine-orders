// #221: derive LOCAL ignored alpha clipping; never modify or commit private originals.
import { createServer } from 'vite';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const automation = process.argv[2];
if (!automation) throw Error('Usage: node scripts/guest-stool-occlusion.mjs /absolute/path/to/user-installed/playwright/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(automation)).href);
import{readFile,writeFile}from'node:fs/promises';import{createHash}from'node:crypto';
const root = process.cwd();
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
if (pkg.name !== 'fruit-machine-orders') throw Error('Run from the fruit-machine-orders checkout');
const output = 'assets/plan-art/local-r25/h5/guest-stool-occlusion.json';
execFileSync('git', ['check-ignore', '-q', '--', output], { cwd: root });
const server=await createServer({root,server:{middlewareMode:true},appType:'custom'});let browser;
try{const m=await server.ssrLoadModule('/src/ui/guest-contact-placement.ts');const keys=['lao_chen','liang_shu','xiao_man','wan_li','a_fen','a_qin','zhou_bo','a_hai'];const regions=keys.map(key=>({key,region:m.guestStoolRegion(key)}));
 const source=await readFile(root+'/assets/plan-art/local-r25/stool161/STOOL-REGISTERED.png');browser=await chromium.launch();const page=await browser.newPage();
 const entries=await page.evaluate(async({data,regions,matrix})=>{const i=new Image();i.src=data;await i.decode();const c=document.createElement('canvas');c.width=1586;c.height=992;const x=c.getContext('2d',{willReadFrequently:true});x.setTransform(...matrix);x.drawImage(i,0,0,1560,1008);x.resetTransform();const pixels=x.getImageData(0,0,1586,992).data;if(pixels[3]!==0)throw Error('stool original is not transparent');
 return regions.map(({key,region})=>{const path=new Path2D(region);let d='',coveredPixels=0,runs=0;for(let y=700;y<992;y++){let begin=-1;for(let col=60;col<=360;col++){const inFront=col<360&&pixels[(y*1586+col)*4+3]>=32&&x.isPointInPath(path,col+.5,y+.5);if(inFront){if(begin<0)begin=col;coveredPixels++;}else if(begin>=0){d+=`M${begin} ${y}H${col}V${y+1}H${begin}Z`;begin=-1;runs++;}}}if(!runs)throw Error(key+' empty front alpha');return{customerKey:key,region,foregroundD:d,coveredPixels,runs}});
 },{data:'data:image/png;base64,'+source.toString('base64'),regions,matrix:m.STOOL_CONTACT_REGISTRATION});
 const result={schemaVersion:1,generator:'guest-stool-occlusion-v1',candidate:m.GUEST_CONTACT_CANDIDATE,canvas:[1586,992],stoolMatrix:m.STOOL_CONTACT_REGISTRATION,sourceSha256:createHash('sha256').update(source).digest('hex'),alphaThreshold:32,entries};
 let previous;try{previous=JSON.parse(await readFile(resolve(root,output),'utf8'))}catch(e){if(e.code!=='ENOENT')throw e}
 if(previous && (previous.candidate!==result.candidate || previous.sourceSha256!==result.sourceSha256)) throw Error('Different existing geometry preserved: '+output);
 await writeFile(resolve(root,output),JSON.stringify(result)+'\n');console.log(entries.map(({customerKey,coveredPixels,runs,foregroundD})=>({customerKey,coveredPixels,runs,pathLength:foregroundD.length})));
}finally{await browser?.close();await server.close()}
