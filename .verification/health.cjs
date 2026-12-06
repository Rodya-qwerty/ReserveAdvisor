const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
(async()=>{
  const base='http://127.0.0.1:8000';
  const page=await fetch(base+'/');assert.equal(page.status,200);
  const html=await page.text();assert.match(html,/data-days="30"/);assert.match(html,/analytics.js\?v=120/);
  const workspace=await(await fetch(base+'/api/workspace')).json();
  const analytics=await fetch(base+'/api/analytics?horizon=30');assert.equal(analytics.status,200);assert.equal((await analytics.json()).horizon,30);
  const sample=await(await fetch(base+'/api/sample')).json();assert.equal(sample.requests.length,480);assert.equal(sample.history.length,120);assert.equal(Object.keys(sample.stock).length,8);
  const file=await fetch(base+'/api/sample.json');assert.equal(file.status,200);assert.match(file.headers.get('content-disposition'),/trend120.json/);assert.deepEqual(await file.json(),sample);
  const token=page.headers.getSetCookie().map(value=>value.match(/^csrftoken=([^;]+)/)?.[1]).find(Boolean);assert.ok(token);
  const answer=await fetch(base+'/api/assistant',{method:'POST',headers:{'Content-Type':'application/json','X-CSRFToken':token,Cookie:'csrftoken='+token},body:JSON.stringify({version:workspace.version,question:'Хочу получить остатки CORD'})});
  assert.equal(answer.status,200);assert.ok((await answer.json()).rows.some(row=>row.title==='CORD'));
  const hash=crypto.createHash('sha256').update(fs.readFileSync('Django/reserve.sqlite3')).digest('hex').toUpperCase();
  assert.equal(hash,'DFC1D1EBB209AE0C2CC7D222E3FA96D70376219CBC313936CFD07EA63D121DD0');
  console.log('PASS live server: new UI, 30-day API, 480-request/120-day/8-material sample, JSON download, assistant, unchanged database (version '+workspace.version+').');
})().catch(error=>{console.error(error);process.exitCode=1;});
