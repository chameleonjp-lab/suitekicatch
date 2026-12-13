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
 const overlay={classList:{add:noop,remove:noop}};
 let ms=0;
 let seq=0;
 window.crypto={randomUUID:()=>seq++===0?id:id.slice(0,-1)+"9"};
 window.setTimeout=(fn,delay)=>{assert.equal(delay,1000);tasks.push(fn)};
 const env={window,document,els:{countdownOverlay:overlay,retireBtn:{},drop:{style:{}}},
   gameAudio:{play:noop},showScreen:noop,clearOnlineDisplays:noop,gameActive:false,
   countdownRunning:false,animationId:null,onlineResultInfo:null,latestResult:null,
   scoreSubmitted:false,startTime:0,CLEAR_MS:65000,CLEAR_SECONDS:65,activeParticipation:{},
   commonPlayStartHandoff:{record:(...args)=>starts.push(args)},Date:{now:()=>stamp+ms},
   performance:{now:()=>ms},updateBestDisplay:noop,cancelAnimationFrame:noop,requestAnimationFrame:()=>1};
 vm.runInNewContext([
   take('function prepareGameVisuals()', 'function getSupabaseClient()'),
   take('function getElapsedMs()', 'function finishGame(action)'),
   take('function goHome()', 'els.startBtn.addEventListener'),
   html.slice(html.lastIndexOf('document.addEventListener("visibilitychange",'), html.indexOf('els.nameInput.value = readSavedPlayerName();'))
 ].join('\n'),env);
 return {env,starts,tasks,advance:t=>{ms+=t},fire(){ms+=1000;const task=tasks.shift();task();return task},
  visibility(hidden){document.hidden=hidden;document.dispatchEvent(new Event('visibilitychange'))},
  lifecycle(name){window.dispatchEvent(new Event(name))}};
}
for(const reason of ['hidden-early','hidden-final','pagehide-first','pageshow-hidden'])test('only the countdown waits: '+reason,()=>{
 const {env:e,starts,tasks,advance,fire,visibility,lifecycle}=runtime();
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
 if(reason==='pagehide-first')assert.equal(starts.length,1);
 else assert.equal(starts.length,0);
 visibility(false);visibility(false);
 for(let i=n;i<4;i++)fire();
 assert.deepEqual(starts,[[id,stamp+70000]]);
 assert.equal(e.els.retireBtn.disabled,false);
 assert.equal(e.getScoreSeconds(e.getElapsedMs()),1);
 visibility(true);advance(65000);visibility(false);
 assert.equal(e.getScoreSeconds(e.getElapsedMs()),65,'no pausing after release');
 assert.equal(e.gameActive,true,'65s alone does not clear');
 e.goHome();e.activeParticipation={};e.beginCountdown();stale();
 assert.equal(tasks.length,1);assert.equal(e.els.countdownOverlay.textContent,'3');
 for(let i=0;i<4;i++)fire();
 assert.equal(starts.length,2);assert.notEqual(starts[0][0],starts[1][0]);
});
test('going home cancels the held final callback, including on replay',()=>{
 const {env:e,starts,fire,visibility}=runtime();
 e.beginCountdown();fire();fire();fire();visibility(true);fire();
 e.goHome();e.activeParticipation={};e.beginCountdown();visibility(false);
 assert.deepEqual(starts,[]);
 fire();fire();fire();fire();assert.deepEqual(starts,[[id,stamp+8000]]);
});
