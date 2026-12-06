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
