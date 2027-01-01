// Run from the root of a public game checkout. No private files, saved sessions or external requests.
import { chromium, webkit, devices } from 'playwright';
import { createServer } from 'node:http';
import { createReadStream,statSync } from 'node:fs';
import { extname } from 'node:path';
import { resolve, sep } from 'node:path';
import { strict as assert } from 'node:assert';

const engine = process.argv[2];
const target=process.argv[3], mobile=target!=='desktop';
const profile = target==='iphone'?devices['iPhone 13 landscape']:target==='android'?devices['Pixel 7 landscape']:{viewport:{width:1280,height:800}};
assert.ok(['darwin','win32'].includes(process.platform));
const type = { chromium, webkit }[engine];
let runner = await type.launch({ headless:true, args:engine==='chromium'?['--mute-audio','--enable-unsafe-swiftshader']:[] });
// Serve the identical bytes over real loopback HTTP. Restrict the server to game resources.
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.woff2':'font/woff2','.webm':'video/webm','.mp4':'video/mp4','.glb':'model/gltf-binary','.mp3':'audio/mpeg'};
const host=createServer((req,res)=>{
 try{
   const key=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).slice(1)||'index.html';
   const file=resolve(root,key);
   if (!file.startsWith(root)||key.includes('..')||!/^(?:index\.html|(?:app|css|lib|assets|js)\/)/.test(key))throw Error('path');
   const meta=statSync(file);
   if(!meta.isFile())throw Error('not a file');
   res.writeHead(200,{'Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:;",'Content-Type':mime[extname(file)]||'application/octet-stream','Content-Length':meta.size});
   if(req.method==='HEAD')return res.end();
   createReadStream(file).on('error',()=>res.destroy()).pipe(res);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(done=>host.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+host.address().port+'/';
const root = process.cwd() + sep;
const heroes = ['ken', 'shinobi', 'onmyo', 'sohei', 'shokan', 'oni'];
let passed = 0;
console.log(process.platform, target, process.arch, engine, runner.version());
try {
  const probe=async()=>{
    const p=await runner.newPage();
    try {
      return await p.evaluate(()=>{const gl=document.createElement('canvas').getContext('webgl2');return {webgl2:!!gl,maps:HTMLScriptElement.supports?.('importmap')??false}});
    } finally {await p.close();}
  };
  let support=await probe();
  console.log('CAPABILITY',JSON.stringify(support));
  if (!support.webgl2 && engine==='webkit') {
    const headed=await type.launch({headless:false});
    await runner.close(); runner=headed;
    support=await probe();
    console.log('CAPABILITY headed',JSON.stringify(support));
  }
  assert(support.webgl2,'Runner does not provide a WebGL 2 context');
  const textureTest = await runner.newPage();
  try {
    await textureTest.goto(base+'assets/meshy/kit_ken_m_dye.webp');
    const stats=await textureTest.evaluate(async()=>{
      const blob=await (await fetch(location.href)).blob();
      const url=URL.createObjectURL(blob);
      try {
        const img=new Image();
        img.src=url;
        await img.decode();
        const bitmap=await createImageBitmap(await (await fetch(url)).blob());
        return [blob.type,blob.size,img.width,bitmap.width];
      }catch(e){return String(e);}
      finally{URL.revokeObjectURL(url);}
    });
    console.log('DECODE',JSON.stringify(stats));
  } catch(e) {console.log('DECODE probe error',e.message.slice(0,200));} finally {await textureTest.close();}
  for (const id of heroes) {
    const ctx = await runner.newContext({ ...profile,deviceScaleFactor:1,locale:'zh-CN',serviceWorkers:'block' });
    const page = await ctx.newPage(), errors = [], missing = new Set();
    const act=sel=>mobile?page.locator(sel).first().tap():page.locator(sel).first().click();
    const hold=async(sel,key,check,arg)=>{
      if (!mobile) {
        await page.keyboard.down(key);
        try {await page.waitForFunction(check,arg,{timeout:25000});}finally{await page.keyboard.up(key);}
      } else if(engine==='chromium') {
        const point=await page.locator(sel).boundingBox();
        assert(point);
        const x=point.x+point.width/2, y=point.y+point.height/2;
        const session=await ctx.newCDPSession(page);
        await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,x,y}]});
        if(sel==='#stick')await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:1,x:x+32,y}]});
        try {await page.waitForFunction(check,arg,{timeout:25000});}finally{await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();}
      } else {
        // WebKit does not expose a continuous multi-touch API. Use the touch HUD via pointer events.
        const el=page.locator(sel),point=await el.boundingBox();
        assert(point);
        const x=point.x+point.width/2,y=point.y+point.height/2;
        await page.mouse.move(x,y); await page.mouse.down();
        if(sel==='#stick')await page.mouse.move(x+32,y);
        try{await page.waitForFunction(check,arg,{timeout:25000});}finally{await page.mouse.up();}
      }
    };
    let visits = 0;
    const notes=[], responses=[], failed=[];
    let stage='title';
    page.setDefaultTimeout(50000);
    page.on('console',msg=>{if(msg.type()==='error' && !msg.text().includes('fonts.googleapis.com')) {notes.push(msg.text().slice(0,220)); if (notes.length>6)notes.shift();}});
    page.on('requestfailed',r=>{if(r.url().startsWith(base)||r.url().startsWith('blob:'))failed.push([r.url().split('?')[0].slice(0,120),r.failure()?.errorText]);});
    page.on('response',r=>{if(r.url().startsWith(base)){responses.push(r.url().slice(base.length).split('?')[0]);if(r.status()>=400)missing.add(responses.at(-1))}});
    page.on('pageerror', e => errors.push(e.message.slice(0,140)));
    page.on('crash', () => errors.push('crashed'));
    page.on('framenavigated', frame => { if (frame===page.mainFrame()) visits++; });
    // Let WebKit resolve Blob URLs without any request interception.
    await page.addInitScript(() => {
      localStorage.setItem('sakuramori-settings-v1', JSON.stringify({musicSet:true,musicOn:false,sfxOn:false,muted:true,fine:'lean',weather:'low',res:'r50'}));
      const qa=window.qa={ frames:0,lost:false,back:false,attacked:false };
      const report=console.error.bind(console);
      console.error=(...args)=>{
        for (const e of args) if(e instanceof Error)qa.lastError={message:String(e).slice(0,250),stack:String(e.stack).slice(0,500)};
        report(...args);
      };
      window.addEventListener('webglcontextlost',()=>qa.lost=true,true);
      window.addEventListener('play',e=>{ if(e.target instanceof HTMLMediaElement)e.target.muted=true; },true);
      window.addEventListener('unhandledrejection',()=>qa.error=true);
      function monitor(){
        const h=window.__sakura?.hero;
        if(document.body?.classList.contains('playing') && h) {
          qa.frames++;
          if(h.state==='attack')qa.attacked=true;
        } else if(qa.frames) qa.back=true;
        requestAnimationFrame(monitor);
      }
      requestAnimationFrame(monitor);
    });
    try {
      await page.goto(base, {waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>!!window.__sakura&&!!document.querySelector('#b-online')?.offsetWidth||/未能载入|失败|打不开|浏览器太旧/.test(document.querySelector('#load-txt')?.textContent||''),null,{timeout:105000});
      if(!await page.evaluate(()=>!!document.querySelector('#b-online')?.offsetWidth && document.querySelector('#b-new')?.textContent!=='重新载入'))throw Error('game startup');
      stage='select';
      await act('#b-new');
      await page.locator('#pick-go').waitFor();
      if (id!=='ken') await act('.pcard[data-id="'+id+'"]');
      await page.waitForFunction(k=>__sakura.lookPage.state?.cls===k,id);
      const choice=await page.locator('#pick-go').innerText();
      stage='enter';await act('#pick-go');
      await page.waitForFunction(()=>document.body.classList.contains('playing'),null,{timeout:135000});
      for(const selector of ['#panel.open #panel-close','[data-intro=skip]'])if(await page.locator(selector).isVisible())await act(selector);
      await page.waitForFunction(()=>__sakura.game.phase==='day' && !__sakura.game.paused && __sakura.hero.model.visible && !!__sakura.hero.model.parent && qa.frames>2);
      const start=await page.evaluate(()=>[__sakura.hero.pos.x,__sakura.hero.pos.z,__sakura.game.phaseT,__sakura.renderer.info.render.frame]);
      stage='move';await hold('#stick','KeyD',([x,z])=>Math.hypot(__sakura.hero.pos.x-x,__sakura.hero.pos.z-z)>.22,start);
      stage='attack';await hold('#atk','KeyJ',()=>qa.attacked,null);
      await page.waitForFunction(t=>qa.frames>=18 && __sakura.game.phaseT>t+.8,start[2],{timeout:40000});
      const result=await page.evaluate(()=>{
        const {hero,td,st,game,renderer}=window.__sakura;
        return { ids:[hero.id,td.cls,st.flags.hero],day:game.phase==='day'&&!game.paused,
          drawn:hero.model.visible&&!!hero.model.parent,frame:renderer.info.render.frame, ...qa };
      });
      stage='check';assert.deepEqual(result.ids,[id,id,id]);
      assert.ok(result.day&&result.drawn&&result.frame>start[3]&&result.attacked&&!result.lost&&!result.back&&!result.error);
      assert(!notes.some(t=>t.includes('Couldn\'t load texture')),'texture errors');assert.equal(visits,1);assert.equal(missing.size,0);assert.equal(errors.length,0);
      console.log('PASS',id,choice,JSON.stringify(result));passed++;
    } catch(e) {
      const state=await page.evaluate(()=>[document.getElementById('load-txt')?.textContent,document.body.className,window.__sakura?.game?.phase,window.__sakura?.hero?.id,window.__sakura?.hero?.state,window.qa]).catch(()=>null);
      console.log('FAIL',id,stage,JSON.stringify({state,visits,errors:errors.slice(0,3),notes,failed:failed.slice(-4),missing:[...missing].slice(0,8),count:responses.length,last:responses.slice(-4)}),e.message.slice(0,240));
      if(stage==='title'||id==='ken'&&['select','enter'].includes(stage)&&!state?.[3])break;
    } finally { await ctx.close(); }
  }
} finally { host.close(); await runner.close(); }
console.log('TOTAL',passed,'/',heroes.length);
assert.equal(passed,heroes.length);
