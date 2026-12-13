'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const code=html.split('// ==== START HANDOFF ====')[1].split('const commonPlayStartHandoff')[0];
const id='00000000-0000-4000-8000-000000000018', key='suitekicatch:play-start-handoff:v1:'+id;
const stamp=Date.parse('2026-12-06T14:59:59Z');
function ctor(rows, now, load) {
 const storage={get length(){return rows.size},key:i=>[...rows.keys()][i],setItem:(k,v)=>rows.set(k,v),getItem:k=>rows.get(k)??null,removeItem:k=>rows.delete(k)};
 const window={ location:{origin:'https://chameleonjp-lab.github.io',pathname:'/suitekicatch/'},localStorage:storage,
 navigator:{onLine:true},setTimeout:()=>1,clearTimeout(){},addEventListener(){},dispatchEvent(){} };
 const create=vm.runInNewContext(code+';createPlayStartHandoff;', {window});
 return create(window,{now,load});
}
test('missing old durable acknowledgement never mints another UUID; original JST day survives reload, V1 fixed',async()=>{
 const rows=new Map();let time=stamp, seen=[];
 const old=ctor(rows,()=>time,async()=>({recordPlayStart(){assert.fail('ambiguous prior module must not be called')}}));
 old.record(id,stamp);
 await old.flush();
 assert.deepEqual(JSON.parse(rows.get(key)),{startedAt:stamp,legacyAttempted:true});
 time+=60000;
 let accepted=false;
 const after=ctor(rows,()=>time,async()=>({
   PLAY_START_DURABLE_HANDOFF:1,
   recordPlayStart:(slug,opts)=>{seen.push([slug,JSON.parse(JSON.stringify(opts))]);return accepted;},
 }));
 await after.flush();
 assert.equal(rows.has(key),true);
 assert.deepEqual(seen[0],['suiteki_catch',{id,mode:'default',startedAt:stamp,legacyOwned:true}]);
 accepted=true;time+=60000;await after.flush();
 assert.deepEqual(seen[0],seen[1]);
 assert.equal(rows.has(key),false);
});
test('unreadable or missing date storage cannot claim durability for an unsaved game start',async()=>{
 const rows=new Map(); rows.set(key,'broken');
 let seen=0;
 const helper=ctor(rows,()=>stamp,async()=>({PLAY_START_DURABLE_HANDOFF:1,recordPlayStart(){seen++;return true}}));
 helper.record(id,stamp);await helper.flush();
 assert.equal(seen,0);assert.equal(rows.get(key),'broken');
});

function runtime(){
 const take=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert.ok(i>=0&&j>i,a);return html.slice(i,j)};
 const window=new EventTarget(),document=new EventTarget(),tasks=[],starts=[],noop=()=>{};
 const raf=[],checks=[],results=[];
 Object.assign(window,{innerWidth:390,innerHeight:844,scrollY:0,scrollTo:(_,y)=>window.scrollY=y});
 const box={left:165,top:93,width:60,height:60};
 const overlay={classList:{add:noop,remove:noop}};
 let ms=0;
 let seq=0;
 window.crypto={randomUUID:()=>seq++===0?id:id.slice(0,-1)+"9"};
 window.setTimeout=(fn,delay)=>{if(delay===200)checks.push(fn);else{assert.equal(delay,1000);tasks.push(fn)}};
 const env={window,document,els:{countdownOverlay:overlay,retireBtn:{},drop:{style:{},getBoundingClientRect:()=>box,scrollIntoView(){box.top=25}},tapLayer:{},gameScreen:{}},
   getComputedStyle:()=>({visibility:'visible',opacity:'1'}),gameAudio:{play:noop},showScreen:noop,clearOnlineDisplays:noop,gameActive:false,
   countdownRunning:false,animationId:null,onlineResultInfo:null,latestResult:null,
   scoreSubmitted:false,startTime:0,CLEAR_MS:65000,CLEAR_SECONDS:65,activeParticipation:{},
   commonPlayStartHandoff:{record:(...args)=>starts.push(args)},Date:{now:()=>stamp+ms},
   performance:{now:()=>ms},updateBestDisplay:noop,cancelAnimationFrame:noop,requestAnimationFrame:fn=>raf.push(fn),secondMessages:{},saveBest:noop,renderResult:noop,
   handleOnlineResult:r=>results.push({status:r.status,seconds:r.seconds,id:env.activeParticipation.playId})};
 document.elementFromPoint=()=>env.els.tapLayer;
 vm.runInNewContext([
   take('function prepareGameVisuals()', 'function getSupabaseClient()'),
   take('function getElapsedMs()', 'function resultPresentation(result)'),
   take('function handleGameTouch(event)', 'if (window.PointerEvent)'),
   take('function goHome()', 'els.startBtn.addEventListener'),
   html.slice(html.lastIndexOf('document.addEventListener("visibilitychange",'), html.indexOf('els.nameInput.value = readSavedPlayerName();'))
 ].join('\n'),env);
 return {env,starts,tasks,results,box,raf,checks,frame:()=>raf.shift()?.(),advance:t=>{ms+=t},fire(){ms+=1000;const task=tasks.shift();task();return task},
  visibility(hidden){document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'))},
  lifecycle(name){window.dispatchEvent(new Event(name))}};
}
for(const reason of ['hidden-early','hidden-final','pagehide-first','pageshow-hidden'])test('only the countdown waits: '+reason,()=>{
 const {env:e,starts,tasks,advance,fire,frame,raf,visibility,lifecycle}=runtime();
 e.beginCountdown();
 const n=reason==='hidden-early'?1:4;
 for(let i=1;i<n;i++)fire();
 const word=e.els.countdownOverlay.textContent;
 if(reason.startsWith('page'))lifecycle('pagehide');
 if(reason!=='pagehide-first')visibility(true);
 const stale=fire();
 visibility(true);advance(66000);
 assert.deepEqual(starts,[]);assert.equal(e.gameActive,false);
 assert.equal(e.els.retireBtn.disabled,true);assert.equal(e.els.countdownOverlay.textContent,word);
 assert.equal(tasks.length,0);
 if(reason==='pagehide-first')e.document.hidden=false;
 lifecycle('pageshow');lifecycle('pageshow');
 if(reason==='pagehide-first'){frame();assert.equal(starts.length,1);}
 else assert.equal(starts.length,0);
 visibility(false);visibility(false);
 for(let i=n;i<4;i++)fire();
 if(!e.gameActive)frame();
 assert.deepEqual(starts,[[id,stamp+70000]]);
 assert.equal(e.els.retireBtn.disabled,false);
 assert.equal(e.getScoreSeconds(e.getElapsedMs()),1);
 visibility(true);advance(65000);visibility(false);
 assert.equal(e.getScoreSeconds(e.getElapsedMs()),65,'no pausing after release');
 assert.equal(e.gameActive,true,'65s alone does not clear');
 e.goHome();raf.length=0;e.activeParticipation={};e.beginCountdown();stale();
 assert.equal(tasks.length,1);assert.equal(e.els.countdownOverlay.textContent,'3');
 for(let i=0;i<4;i++)fire();
 frame();assert.equal(starts.length,2);assert.notEqual(starts[0][0],starts[1][0]);
});
test('going home cancels the held final callback, including on replay',()=>{
 const {env:e,starts,fire,visibility,frame}=runtime();
 e.beginCountdown();fire();fire();fire();visibility(true);fire();
 e.goHome();e.activeParticipation={};e.beginCountdown();visibility(false);
 assert.deepEqual(starts,[]);
 fire();fire();fire();fire();frame();assert.deepEqual(starts,[[id,stamp+8000]]);
});

for(const fault of ['short','covered','no frame','empty','pagehide'])test('first visible drop before receipt: '+fault,()=>{
 const {env:e,starts,results,fire,advance,frame,box,visibility,lifecycle,checks}=runtime();
 const tap=()=>e.handleGameTouch({preventDefault(){}});
 if(fault==='short'){
   // min field 360 + header 58 + padding 20, viewport 280, inherited scroll 158.
   e.window.innerHeight=280;e.window.innerWidth=640;e.window.scrollY=158;
 }
 e.beginCountdown();
 const inherited=e.window.scrollY;
 fire();fire();fire();fire();
 if(fault==='short')box.top=10+58+1+.08*358-32-158; // late scroll restoration
 if(fault==='covered')e.document.elementFromPoint=()=>null;
 if(fault==='empty')box.width=0;
 if(fault==='pagehide')lifecycle('pagehide');
 if(fault!=='no frame')frame();
 advance(66000);
 tap();
 assert.deepEqual({receipts:starts.length,results:results.map(r=>r.status),inherited},
   {receipts:0,results:[],inherited:0});
 assert.equal(e.gameActive,false);assert.equal(e.els.retireBtn.disabled,true);
 visibility(true);checks.shift()?.();frame();lifecycle('pageshow');visibility(false);
 assert.equal(starts.length,0);
 e.document.elementFromPoint=()=>e.els.tapLayer;box.width=60;
 advance(250);frame();
 assert.deepEqual(starts,[[id,stamp+70250]]);
 assert.ok(box.top>=0);
 tap();tap();
 assert.deepEqual(results,[{status:'fail',seconds:1,id}]);
});

test('old pending frame cannot own a replacement; active time and identity survive absence',()=>{
 const {env:e,raf,starts,results,fire,advance,visibility,frame}=runtime();
 e.beginCountdown();fire();fire();fire();fire();
 const stale=raf.shift();
 e.goHome();e.activeParticipation={name:'A',eligible:true};e.beginCountdown();
 stale();assert.equal(starts.length,0);
 fire();fire();fire();fire();frame();
 assert.deepEqual(starts,[[id,stamp+8000]]);
 visibility(true);advance(65000);visibility(false);
 e.handleGameTouch({preventDefault(){}});
 assert.deepEqual(results,[{status:'clear',seconds:65,id}]);
});
