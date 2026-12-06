const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1205-35-0_26.1205.35.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');

(async () => {
  const browser = await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server']});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1050},reducedMotion:'reduce'});
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror',error=>{errors.push(error.message);console.log('PAGE ERROR:',error.message);});
    const fixtures=JSON.parse(await fs.readFile(path.join(__dirname,'fixtures.json'),'utf8'));
    let current='demo',version=1;
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      let payload;
      const snapshot=()=>({state:fixtures[current].state,version,filename:current==='demo'?'demo.json':'trend120.json',events:[],updatedAt:'2026-12-06T00:00:00Z'});
      if(url.pathname==='/api/session')payload={mode:'demo',user:{username:'Диспетчер',role:'admin'}};
      else if(url.pathname==='/api/version')payload={version};
      else if(url.pathname==='/api/workspace')payload=snapshot();
      else if(url.pathname==='/api/assistant/status')payload={generative:false,provider:'local'};
      else if(url.pathname==='/api/sample')payload=fixtures.large.input;
      else if(url.pathname==='/api/sample.json')return route.fulfill({status:200,contentType:'application/json',headers:{'Content-Disposition':'attachment; filename="trend120.json"'},body:JSON.stringify(fixtures.large.input)});
      else if(url.pathname==='/api/import'){assert.equal(route.request().postDataJSON().data.requests.length,480);current='large';version++;payload=snapshot();}
      else if(url.pathname==='/api/analytics')payload=fixtures[current].analytics[url.searchParams.get('horizon')||'7'];
      if(payload!==undefined)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(payload)});
      const filename=path.join(__dirname,'../Django/web',url.pathname==='/'?'index.html':url.pathname.slice(1));
      try{const body=await fs.readFile(filename);return route.fulfill({status:200,contentType:filename.endsWith('.js')?'application/javascript':filename.endsWith('.css')?'text/css':filename.endsWith('.webp')?'image/webp':'text/html',body});}
      catch{return route.fulfill({status:404,body:'Not found'});}
    });
    await page.goto('http://127.0.0.1:8001/');
    await page.locator('#workspace').waitFor({state:'visible'});
    await page.locator('.nav[data-tab="forecast"]').click();
    await page.locator('#curve[aria-busy="false"]').waitFor();
    assert.match(await page.locator('#forecastStatus').innerText(),/минимум 3 даты/);
    await page.locator('#forecast [data-load-synthetic]').click();
    try { await page.waitForFunction(()=>document.querySelector('#sku').options.length===8 && document.querySelectorAll('#forecastTable tbody tr').length===7); }
    catch(error) { console.log(await page.locator('body').innerText()); console.log('Errors:',errors); throw error; }
    assert.match(await page.locator('#datasetBadge').innerText(),/Вымышленные/);
    assert.match(await page.locator('#datasetInfo').innerText(),/120 наблюдений/);
    const allMaterials = await page.locator('#sku option').evaluateAll(rows=>rows.map(row=>row.value));
    for(const material of allMaterials) {
      await page.locator('#sku').selectOption(material);
      for(const days of [3,7,14,30]) {
        await page.locator(`[data-days="${days}"]`).click();
        await page.waitForFunction(n=>document.querySelector('#curve').getAttribute('aria-busy')==='false' && document.querySelectorAll('#forecastTable tbody tr').length===n,days);
        assert.equal(await page.locator('#sku').inputValue(),material);
        const rows=await page.locator('#forecastTable tbody tr').allTextContents();
        assert.equal(rows.length,days);
        assert.ok(!(await page.locator('#curve').innerHTML()).match(/NaN|Infinity/));
      }
    }
    await page.locator('#sku').selectOption('CORD');
    await page.locator('[data-days="7"]').click();
    await page.waitForFunction(()=>document.querySelectorAll('#forecastTable tbody tr').length===7);
    await page.locator('#historyWindow').selectOption('0');
    assert.equal(await page.locator('.xy-point:not(.future-point)').count(),120);
    const lastPoint=page.locator('.future-point').last();
    await lastPoint.focus();
    assert.match(await page.locator('#chartReadout').innerText(),/2026-12-12.*Прогноз/);
    await lastPoint.press('Home');
    assert.match(await page.locator('#chartReadout').innerText(),/2026-08-08/);
    await page.locator('.xy-point').first().press('End');
    assert.match(await page.locator('#chartReadout').innerText(),/2026-12-12/);
    const downloadPromise=page.waitForEvent('download');
    await page.locator('#forecastCsv').click();
    const download=await downloadPromise;
    const csv=await fs.readFile(await download.path(),'utf8');
    assert.equal(csv.trim().split(/\r?\n/).length,8);
    assert.match(csv,/backlog_buy/);
    assert.equal(await page.locator('#forecast a[href="/api/sample.json"]').count(),1);
    await page.locator('#historyWindow').selectOption('30');
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(__dirname,'forecast-desktop.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>Number(document.querySelector('.xy-chart').getAttribute('viewBox').split(' ')[2])<=390);
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(__dirname,'forecast-mobile.png'),fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'page must not overflow horizontally');
    assert.equal(await page.locator('[data-days="30"]').isVisible(),true);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('#workspace')).animationName),'none');
    assert.deepEqual(errors,[]);
    console.log('PASS: 8 materials × 4 horizons, keyboard navigation, CSV, sample JSON, mobile layout, reduced motion; no browser errors.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
