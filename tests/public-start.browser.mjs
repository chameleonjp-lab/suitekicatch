import assert from 'node:assert/strict';
import {mkdtemp, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {stageRuntime}=require('../scripts/package-pages.cjs');
const root=fileURLToPath(new URL('..',import.meta.url));
const staged=stageRuntime(root,await mkdtemp(join(tmpdir(),'suitekicatch-ui-')));
const official='https://chameleonjp.com';
const prefix='/suitekicatch/';
const mockLab='/chameleonjp_lab/play-start.js';
const assets=new Set(['index.html','languages.js','i18n.js','audio.js','normal-score-ack8.js','social-card-9b54ee76.jpg']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),args:['--no-sandbox']});
try {
 const context=await browser.newContext({viewport:{width:402,height:700},serviceWorkers:'block'});
 await context.routeWebSocket('**/*',socket=>socket.close());
 await context.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==official || route.request().method()!=='GET')return route.abort();
   if(url.pathname===mockLab)return route.fulfill({contentType:'text/javascript',body:
     'export const PLAY_START_DURABLE_HANDOFF=1; export async function recordPlayStart(slug,row) { window.fixtureReceipts ??= []; window.fixtureReceipts.push({slug,...row}); return true; }'});
   if(!url.pathname.startsWith(prefix))return route.abort();
   const name=url.pathname.slice(prefix.length)||'index.html';
   if(!assets.has(name))return route.abort();
   const contentType=name.endsWith('.js')?'text/javascript':name.endsWith('.jpg')?'image/jpeg':'text/html; charset=utf-8';
   return route.fulfill({contentType,body:await readFile(resolve(staged,name))});
 });
 const page=await context.newPage();
 await page.clock.install({time:new Date('2026-12-09T14:59:54Z')});
 await page.goto(official+prefix);
 const received=()=>page.evaluate(()=>window.fixtureReceipts??[]);
 assert.deepEqual(await received(),[],'loading the actual home does not count a start');
 const start=async (button,expected)=>{
   await page.locator(button).click();
   assert.equal(await page.locator('#retireBtn').isDisabled(),true,'countdown has not unlocked play');
   assert.equal((await received()).length,expected-1,'countdown does not count');
   if(expected===2){
     await page.evaluate(()=>{
       const hit=document.elementFromPoint.bind(document);
       window.realHit=hit;
       const drop=document.querySelector('#drop'), rect=drop.getBoundingClientRect.bind(drop);
       window.rectTrace=[];
       drop.getBoundingClientRect=()=>{
         const box=rect(),v=visualViewport;
         window.rectTrace.push([performance.now(),box.x,box.y,box.width,box.height,v.offsetLeft,v.offsetTop,v.width,v.height]);
         return box;
       };
       window.lookupTrace=[];
       document.elementFromPoint=(px,py)=>{
         const node=hit(px,py);
         window.lookupTrace.push({ms:performance.now(),id:node?.id,x:px,y:py});
         return node;
       };
       const cover=document.createElement('div');
       cover.id='fixtureCover';
       cover.style.cssText='position:fixed;inset:0;z-index:999';
       document.body.appendChild(cover);
     });
     await page.clock.runFor(4150);
     // Leave at least one retry fully coalesced (a suspended tab), then run a normal retry while covered.
     await page.clock.fastForward(66000);
     await page.clock.runFor(300);
     assert.equal((await received()).length,1,'covered replay must not start');
     assert.equal(await page.locator('#retireBtn').isDisabled(),true);
     // Observe the actual app's lookup, not a new post-hoc test hit alone.
     const recovered=await page.evaluate(()=>{
       const drop=document.querySelector('#drop'), v=window.visualViewport;
       const rect=drop.getBoundingClientRect(), x=rect.left+rect.width/2, y=rect.top+rect.height/2;
       const cup=document.querySelector('.cup-wrap').getBoundingClientRect();
       const sizes=[rect.width,rect.height,parseFloat(getComputedStyle(drop).fontSize),cup.width,cup.height];
       const hit=window.realHit;
       const before=hit(x,y)?.id;
       document.querySelector('#fixtureCover').remove();
       const after=hit(x,y)?.id;
       window.uncoveredAt=performance.now();
       return {sizes,before,after,inView:x>=v.offsetLeft&&x<v.offsetLeft+v.width&&y>=v.offsetTop&&y<v.offsetTop+v.height};
     });
     assert.ok(recovered.sizes.every(n=>n>0),JSON.stringify(recovered.sizes));
     assert.deepEqual(recovered,{sizes:recovered.sizes,before:'fixtureCover',after:'tapLayer',inView:true});
     await page.clock.runFor(300);
     const trace=await page.evaluate(()=>{
       delete document.elementFromPoint;
       delete document.querySelector("#drop").getBoundingClientRect;
       return {rects:window.rectTrace.slice(-5),hits:window.lookupTrace,t0:window.uncoveredAt,hidden:document.hidden,count:document.querySelector('#countdownOverlay').textContent,
         overlay:document.querySelector('#countdownOverlay').className,disabled:document.querySelector('#retireBtn').disabled};
     });
     assert.ok(trace.hits.filter(h=>h.id==='fixtureCover').length>=2&&
       trace.hits.some(h=>h.id==='tapLayer'&&h.ms>=trace.t0&&h.ms-trace.t0<=300)&&!trace.disabled,JSON.stringify(trace));
   }else await page.clock.runFor(4150);
   const view=await page.evaluate(()=>{
     const d=document.querySelector('#drop').getBoundingClientRect();
     const cup=document.querySelector('.cup-wrap').getBoundingClientRect();
     return {visible:d.width>0&&d.height>0&&cup.width>0&&cup.height>0&&d.top>=0&&d.bottom<cup.top&&cup.bottom<=innerHeight,
       hit:document.elementFromPoint(d.left+d.width/2,d.top+d.height/2)?.id};
   });
   assert.deepEqual(view,{visible:true,hit:'tapLayer'});
   assert.equal(await page.locator('#retireBtn').isEnabled(),true,'the game became playable');
   await page.waitForFunction(n=>(window.fixtureReceipts??[]).length>=n,expected,{timeout:1500})
    .catch(()=>assert.fail('playable game did not forward its real start'));
   const rows=await received();
   assert.equal(rows.length,expected,'one receipt per real start');
   const item=rows.at(-1);
   assert.equal(item.slug,'suiteki_catch');
   assert.equal(item.mode,'default');
   assert.equal(item.legacyOwned,true,'do not silently switch to the new sender');
   assert.match(item.id,uuid);
   assert.ok(Number.isSafeInteger(item.startedAt));
   return item;
 };
 const first=await start('#startBtn',1);
 await page.locator('#retireBtn').click();
 await page.locator('#retryBtn').waitFor({state:'visible'});
 assert.equal((await received()).length,1,'result or retirement does not count');
 await page.setViewportSize({width:640,height:280});
 await page.waitForFunction(()=>visualViewport.width===innerWidth&&visualViewport.height===innerHeight,null,{timeout:2000});
 await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
 const second=await start('#retryBtn',2);
 assert.notEqual(second.id,first.id,'replay gets a different identity');
 assert.ok(second.startedAt>first.startedAt);
 await page.clock.runFor(500);
 assert.equal((await received()).length,2);
 await page.locator('#tapLayer').click();
 await page.locator('#endBtn').click();
 await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
 const third=await start('#startBtn',3);
 assert.notEqual(third.id,second.id);
 assert.notEqual(third.id,first.id);
 console.log('Isolated Chromium: portrait, covered landscape replay, landscape home; three starts, three IDs, mocked receiver.');
} finally { await browser.close(); }
