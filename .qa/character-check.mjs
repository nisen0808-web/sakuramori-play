// Run from the root of a public game checkout. No private files, saved sessions or external requests.
import { chromium, webkit, devices } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { strict as assert } from 'node:assert';

const engine = process.argv[2];
const target=process.argv[3], mobile=target!=='desktop';
const profile = target==='iphone'?devices['iPhone 13 landscape']:target==='android'?devices['Pixel 7 landscape']:{viewport:{width:1280,height:800}};
assert.ok(['darwin','win32'].includes(process.platform));
const type = { chromium, webkit }[engine];
const runner = await type.launch({ headless:true, args:engine==='chromium'?['--mute-audio','--enable-unsafe-swiftshader']:[] });
const base = 'https://localhost.invalid/game/';
const root = process.cwd() + sep;
const heroes = ['ken', 'shinobi', 'onmyo', 'sohei', 'shokan', 'oni'];
let passed = 0;
console.log(process.platform, target, process.arch, engine, runner.version());
try {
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
    page.setDefaultTimeout(90000);
    page.on('pageerror', e => errors.push(e.message.slice(0,140)));
    page.on('crash', () => errors.push('crashed'));
    page.on('framenavigated', frame => { if (frame===page.mainFrame()) visits++; });
    await ctx.route('**/*', async route => {
      const url = route.request().url();
      if(url.startsWith('https://fonts.googleapis.com/')) return route.fulfill({body:'',contentType:'text/css'});
      if (!url.startsWith(base)) return route.abort();
      const key = decodeURIComponent(url.slice(base.length).split('?')[0] || 'index.html');
      const path = resolve(root,key);
      if (!path.startsWith(root) || !/^(?:index\.html|(?:js|css|assets|lib)\/)/.test(key) || !existsSync(path)) {
        missing.add(key);
        return route.fulfill({status:404,body:''});
      }
      return route.fulfill({path});
    });
    await page.addInitScript(() => {
      localStorage.setItem('sakuramori-settings-v1', JSON.stringify({musicSet:true,musicOn:false,sfxOn:false,muted:true,fine:'lean',weather:'low',res:'r50'}));
      const qa=window.qa={ frames:0,lost:false,back:false,attacked:false };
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
      await page.locator('#b-online').waitFor({timeout:65000});
      await act('#b-new');
      await page.locator('#pick-go').waitFor();
      if (id!=='ken') await act('.pcard[data-id="'+id+'"]');
      await page.waitForFunction(k=>__sakura.lookPage.state?.cls===k,id);
      const choice=await page.locator('#pick-go').innerText();
      await act('#pick-go');
      await page.waitForFunction(()=>document.body.classList.contains('playing'),null,{timeout:135000});
      for(const selector of ['#panel.open #panel-close','[data-intro=skip]'])if(await page.locator(selector).isVisible())await act(selector);
      await page.waitForFunction(()=>__sakura.game.phase==='day' && !__sakura.game.paused && __sakura.hero.model.visible && !!__sakura.hero.model.parent && qa.frames>2);
      const start=await page.evaluate(()=>[__sakura.hero.pos.x,__sakura.hero.pos.z,__sakura.game.phaseT,__sakura.renderer.info.render.frame]);
      await hold('#stick','KeyD',([x,z])=>Math.hypot(__sakura.hero.pos.x-x,__sakura.hero.pos.z-z)>.22,start);
      await hold('#atk','KeyJ',()=>qa.attacked,null);
      await page.waitForFunction(t=>qa.frames>=18 && __sakura.game.phaseT>t+.8,start[2],{timeout:40000});
      const result=await page.evaluate(()=>{
        const {hero,td,st,game,renderer}=window.__sakura;
        return { ids:[hero.id,td.cls,st.flags.hero],day:game.phase==='day'&&!game.paused,
          drawn:hero.model.visible&&!!hero.model.parent,frame:renderer.info.render.frame, ...qa };
      });
      assert.deepEqual(result.ids,[id,id,id]);
      assert.ok(result.day&&result.drawn&&result.frame>start[3]&&result.attacked&&!result.lost&&!result.back&&!result.error);
      assert.equal(visits,1);assert.equal(missing.size,0);assert.equal(errors.length,0);
      console.log('PASS',id,choice,JSON.stringify(result));passed++;
    } catch(e) {
      console.log('FAIL',id,e.message.slice(0,350),JSON.stringify({visits,errors:errors.slice(0,3),missing:[...missing].slice(0,4)}));
    } finally { await ctx.close(); }
  }
} finally { await runner.close(); }
console.log('TOTAL',passed,'/',heroes.length);
assert.equal(passed,heroes.length);
