'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.join(__dirname,'..');
const entry=path.join(root,'scripts/package-pages.cjs');
const expected=["social-card-9b54ee76.jpg","index.html","languages.js","i18n.js","audio.js","normal-score-ack8.js"];
if(!fs.existsSync(entry)){
  test('explicit runtime packager is available',()=>assert.fail('missing scripts/package-pages.cjs'));
}else{
  const {stageRuntime,packageForRunner}=require(entry);
  function fixture(options={}){
    const base=fs.mkdtempSync(path.join(os.tmpdir(),'pages-package-test-'));
    const source=path.join(base,'source'),output=path.join(base,'output');
    fs.mkdirSync(source);fs.mkdirSync(output);
    for(const name of expected){
      if(options.omit===name)continue;
      const bytes=name==='index.html'?Buffer.from('<!doctype html>\n'+expected.filter(x=>x!=='index.html').map(x=>'<script src="./'+x+'"></script>').join('\n')+'\n'+(options.extra||'')):Buffer.from('throw new Error("runtime must not execute");\n');
      fs.writeFileSync(path.join(source,name),bytes,{flag:'wx'});
    }
    fs.writeFileSync(path.join(source,'README.md'),'not a runtime asset',{flag:'wx'});
    return {base,source,output};
  }
  test('actual game packaging contains only exact runtime files with unchanged bytes',()=>{
    const output=fs.mkdtempSync(path.join(os.tmpdir(),'pages-actual-test-'));
    const result=stageRuntime(root,output);
    assert.deepEqual(fs.readdirSync(result).sort(),[...expected].sort());
    for(const name of expected)assert.deepEqual(fs.readFileSync(path.join(result,name)),fs.readFileSync(path.join(root,name)));
  });
  test('packaging copies scripts as inert bytes and excludes unrelated files',()=>{
    const f=fixture();const result=stageRuntime(f.source,f.output);
    assert.deepEqual(fs.readdirSync(result).sort(),[...expected].sort());
    assert.equal(fs.existsSync(path.join(result,'README.md')),false);
    for(const name of expected)assert.deepEqual(fs.readFileSync(path.join(result,name)),fs.readFileSync(path.join(f.source,name)));
  });
  test('missing runtime file fails before creating an artifact directory',()=>{
    const f=fixture({omit:expected.at(-1)});
    assert.throws(()=>stageRuntime(f.source,f.output));
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('undeclared local asset fails even when the repository contains it',()=>{
    const f=fixture({extra:'<img src="extra.png">'});fs.writeFileSync(path.join(f.source,'extra.png'),'not allowed',{flag:'wx'});
    assert.throws(()=>stageRuntime(f.source,f.output),/undeclared/);
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('inline runtime URL code is not mistaken for a CSS asset',()=>{
    const f=fixture({extra:'<script>URL.revokeObjectURL(temporaryImage); const file = new URL(gameUrl);</script>'});
    const result=stageRuntime(f.source,f.output);
    assert.deepEqual(fs.readdirSync(result).sort(),[...expected].sort());
  });
  test('undeclared stylesheet URL remains rejected',()=>{
    const f=fixture({extra:'<style>.preview{background:url(extra.png)}</style>'});
    assert.throws(()=>stageRuntime(f.source,f.output),/undeclared/);
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('symlink runtime input is rejected without following it',()=>{
    const omitted=expected.at(-1),f=fixture({omit:omitted});
    const target=path.join(f.base,'target');fs.writeFileSync(target,'private sentinel',{flag:'wx'});fs.symlinkSync(target,path.join(f.source,omitted));
    assert.throws(()=>stageRuntime(f.source,f.output),/regular file/);
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('successive builds create distinct artifacts and preserve earlier output',()=>{
    const f=fixture(),a=stageRuntime(f.source,f.output);fs.writeFileSync(path.join(a,'sentinel'),'keep',{flag:'wx'});
    const b=stageRuntime(f.source,f.output);assert.notEqual(a,b);
    assert.equal(fs.readFileSync(path.join(a,'sentinel'),'utf8'),'keep');
    assert.deepEqual(fs.readdirSync(b).sort(),[...expected].sort());
  });
  test('runner integration appends only the generated artifact path without replacing output',()=>{
    const f=fixture(),file=path.join(f.base,'runner-output');fs.writeFileSync(file,'previous=keep\n',{flag:'wx'});
    const artifact=packageForRunner({RUNNER_TEMP:f.output,GITHUB_OUTPUT:file},f.source);
    assert.equal(fs.readFileSync(file,'utf8'),'previous=keep\npath='+artifact+'\n');
    assert.deepEqual(fs.readdirSync(artifact).sort(),[...expected].sort());
  });
  test('missing or multiline runner environment fails before staging',()=>{
    const f=fixture();
    assert.throws(()=>packageForRunner({},f.source));
    assert.throws(()=>packageForRunner({RUNNER_TEMP:f.output+'\ninvalid',GITHUB_OUTPUT:path.join(f.base,'out')},f.source));
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('runner output cannot append inside the repository',()=>{
    const f=fixture();
    assert.throws(()=>packageForRunner({RUNNER_TEMP:f.output,GITHUB_OUTPUT:path.join(f.source,'unexpected.txt')},f.source),/outside/);
    assert.equal(fs.existsSync(path.join(f.source,'unexpected.txt')),false);
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
  test('dangling runner output symlink is rejected before artifact creation',()=>{
    const f=fixture(),output=path.join(f.base,'runner-output-link'),target=path.join(f.source,'unexpected.txt');
    fs.symlinkSync(target,output);
    assert.throws(()=>packageForRunner({RUNNER_TEMP:f.output,GITHUB_OUTPUT:output},f.source),/regular file/);
    assert.equal(fs.existsSync(target),false);
    assert.deepEqual(fs.readdirSync(f.output),[]);
  });
}


test('public card has a single canonical and matching static OGP/X; binary is the reviewed JPEG',()=>{
  const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const head=html.slice(0,html.indexOf('</head>'));
  assert.deepEqual([...head.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map(m=>m[1]),["https://chameleonjp-lab.github.io/suitekicatch/"]);
  const metadata=[...head.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]+)">/g)].map(m=>m.slice(1,3));
  const expected={"og:type": "website", "og:url": "https://chameleonjp-lab.github.io/suitekicatch/", "og:title": "水滴キャッチ", "og:description": "水滴がコップに完全に入ったと思ったらタップする、タイミングゲーム。", "og:image": "https://chameleonjp-lab.github.io/suitekicatch/social-card-9b54ee76.jpg", "og:image:type": "image/jpeg", "og:image:width": "1200", "og:image:height": "630", "og:image:alt": "水滴キャッチ。青い水滴と透明な水色のコップ。", "twitter:card": "summary_large_image", "twitter:title": "水滴キャッチ", "twitter:description": "水滴がコップに完全に入ったと思ったらタップする、タイミングゲーム。", "twitter:image": "https://chameleonjp-lab.github.io/suitekicatch/social-card-9b54ee76.jpg", "twitter:image:alt": "水滴キャッチ。青い水滴と透明な水色のコップ。"};
  assert.equal(metadata.length,Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(metadata),expected);
  const bytes=fs.readFileSync(path.join(root,"social-card-9b54ee76.jpg"));
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  assert.equal(bytes.readUInt16BE(bytes.length-2),0xffd9);
  assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),'9b54ee76244070a5d8644691a70e1a757d79d220377255d7030cf3d9a37f4605');
  assert.equal(html.includes("https://chameleonjp.codeberg.page/suiteki_catch/"),false,'existing share controls still point to old host');
  assert.ok(html.includes('ranking.html?game=suiteki_catch'),'ranking identity unchanged');
});
