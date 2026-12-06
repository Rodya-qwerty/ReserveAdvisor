const path=require('node:path'),fs=require('node:fs/promises'),{spawn}=require('node:child_process'),{once}=require('node:events'),assert=require('node:assert/strict');
const {chromium}=require('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1205-35-0_26.1205.35.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
const root=path.resolve(__dirname,'../Django'),dest=path.join(root,'defense'),pics=path.join(dest,'screens');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const server=spawn(path.join(root,'.venv/Scripts/python.exe'),[path.join(__dirname,'defense_server.py')],{windowsHide:true,stdio:['ignore','pipe','inherit']});
let browser, recording=false, pump;
try{
const port=String((await once(server.stdout,'data'))[0]).trim();
browser=await chromium.launch({headless:true,channel:'msedge',args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1,reducedMotion:'reduce',locale:'ru-RU',timezoneId:'Europe/Moscow'});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
await page.goto('http://127.0.0.1:'+port+'/');
const $=s=>page.locator(s),nav=async v=>{await $('.nav[data-tab="'+v+'"]').click();await page.evaluate(()=>window.scrollTo(0,0));},shot=async(name,sel)=>{await sleep(150);await (sel?$(sel):page).screenshot({path:path.join(pics,name+'.png'),animations:'disabled'});};
await $('#workspace').waitFor({state:'visible'});
const rec=await browser.newPage({viewport:{width:1440,height:978}});
await rec.setContent('<canvas width="1440" height="978"></canvas>');
await rec.evaluate(()=>{const c=document.querySelector('canvas'),g=c.getContext('2d'),stream=c.captureStream(8),chunks=[];const type=['video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(s=>MediaRecorder.isTypeSupported(s));
 const m=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:1800000});window.finish=new Promise(resolve=>m.onstop=async()=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(new Blob(chunks,{type:'video/webm'}))});m.ondataavailable=e=>chunks.push(e.data);
 window.frame=async(data,caption)=>{const im=new Image();im.src='data:image/jpeg;base64,'+data;await im.decode();g.drawImage(im,0,0);g.fillStyle='#191020';g.fillRect(0,900,1440,78);g.fillStyle='#ffa16c';g.font='bold 20px Segoe UI';g.fillText('BEGEMOTIKI   /',28,947);g.fillStyle='#ffffff';g.font='26px Segoe UI';g.fillText(caption,205,948);};window.stopVideo=()=>m.stop();m.start(500);});
let caption='Проверяем, какие бригады могут получить полный комплект.';
recording=true;
pump=(async()=>{while(recording){let im=await page.screenshot({type:'jpeg',quality:78});await rec.evaluate(([im,c])=>window.frame(im,c),[im.toString('base64'),caption]);await sleep(135);}})();
const hold=async(c,n=4)=>{caption=c;await sleep(n*1000)};
const importFiles=async names=>{await $('#file').setInputFiles(names.map(n=>path.join(root,'examples',n)));await $('#importPreview').waitFor({state:'visible'});};
const apply=async()=>{await $('#importApply').click();await page.waitForFunction(()=>!document.querySelector('#export').disabled && document.querySelector('#notice').textContent.includes('Набор загружен'));};
const row=id=>$('#requesttable tbody tr').filter({has:page.getByText(id,{exact:true})});
const download=async expected=>{const [d]=await Promise.all([page.waitForEvent('download'),$('#export').click()]);const actual=JSON.parse(await fs.readFile(await d.path(),'utf8'));assert.deepEqual(actual,JSON.parse(await fs.readFile(path.join(root,'examples',expected),'utf8')));console.log('Verified download '+expected);};
await shot('01-overview');await hold('Начинаем смену. Сводка показывает склад и заявки в одном окне.',4);
await importFiles(['demo.json']);await hold('Открываем demo.json. Три материала, четыре заявки, три готовых комплекта.',6);
await apply();await nav('requests');await shot('03-requests');await hold('Сначала приоритет 1. Из двух заявок с приоритетом 2 раньше идёт R101.',7);
await row('R102').locator('[data-detail]').click();await shot('04-shortage','#modal');await hold('У R102 не хватает двух CORD и двух ONT. Частичного резерва нет.',7);await $('#closeModal').click();
await nav('stock');await shot('05-stock-before');await hold('До отмены свободны 2 CORD, 2 ONT и 1 ADAPTER.',5);
await download('expected_before_cancel.json');await hold('Скачиваем первый JSON и сверяем его с открытым эталоном.',4);
await nav('requests');await row('R101').locator('[data-cancel]').click();await $('#cancelReason').fill('Выезд перенесли');await shot('06-cancel','#modal');await hold('Отменяем R101. В окне уже видно, кому достанется освободившийся комплект.',7);
await $('#confirmCancel').click();await $('#modal').waitFor({state:'hidden'});await shot('07-after');await hold('R102 теперь в резерве. Комплекты R103 и R104 сохранены.',6);
await nav('stock');await shot('08-stock-after');await download('expected_after_cancel_R101.json');await hold('Скачиваем второй JSON. На складе свободен только один ONT.',6);
await importFiles(['import/warehouse.csv','import/orders.txt']);await shot('02-import','#importPreview');await hold('Тот же пример читается из CSV и TXT. Заголовки распознаны автоматически.',6);await apply();
await nav('advisor');await shot('09-advisor');await hold('В советнике можно проверить пополнение без изменения склада.',5);
await nav('forecast');await $('#forecast [data-load-synthetic]').click();await page.waitForFunction(()=>document.querySelector('#sku').options.length===8);await $('#sku').selectOption('CORD');await page.waitForFunction(()=>document.querySelectorAll('#forecastTable tbody tr').length===7 && document.querySelector('#forecastMetrics').innerText.includes('370'));await $('.forecast-panel').scrollIntoViewIfNeeded();await shot('10-forecast','.forecast-panel');await hold('На истории за 120 дней смотрим расход CORD и потребность на неделю.',6);
recording=false;await pump;await rec.evaluate(()=>window.stopVideo());const b64=await rec.evaluate(()=>window.finish);await fs.writeFile(path.join(dest,'Demo.webm'),Buffer.from(b64,'base64'));
assert.equal(await $('#formula').count(),0);
await nav('audit');await shot('11-journal');assert.deepEqual(errors,[]);console.log('Screens and WebM completed.');
}finally{recording=false;if(pump)await pump.catch(()=>{});if(browser)await browser.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});

