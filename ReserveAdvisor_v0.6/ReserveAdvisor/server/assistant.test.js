'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const core = require('../core');
const demo = require('../demo.json');
const { scheduleDemo } = require('../dispatch');
const { handle } = require('./assistant');
const { optimize } = require('./planner');
const { settings, gateway } = require('./model');
const { createServer } = require('./index');

const now = Date.parse('2026-12-05T10:00:00.000Z');
const offline = gateway(settings({}));
const snapshot = () => ({ version: 0, state: core.create(scheduleDemo(demo, now)), events: [] });
const ask = (input, workspace = snapshot()) => handle(workspace, input, offline, now);

const offers = [
  {name:'Перемещение', etaMinutes:54, costRubles:'300', items:{CORD:2,ONT:2}},
  {name:'Экспресс', etaMinutes:15, costRubles:'1150,40', items:{CORD:2,ONT:2}}
];
const quotes = [
  {id:'transfer', eta:'0,9', fixed:'300', lines:{CORD:{available:'4',buffer:'2',price:'0'},ONT:{available:'4',buffer:'2',price:'0'}}},
  {id:'purchase', eta:'0,25', fixed:'10,20', lines:{CORD:{available:'3',price:'70,10'},ONT:{available:'2',price:'500'}}}
];

test('очередь риска и ответ про дефицит работают по неизменённому снимку', async () => {
  const state = snapshot();
  const copy = JSON.stringify(state);
  const shift = await ask({question:'С чего начать смену?'}, state);
  assert.equal(shift.rows[0].id, 'R102');
  assert.equal(shift.rows[0].level, 'urgent');
  assert.match(shift.rows[0].detail, /CORD × 2/);
  const explanation = await ask({question:'Почему R102 ждёт комплект?'}, state);
  assert.equal(explanation.intent, 'explain');
  assert.equal(explanation.generated, false);
  assert.match(explanation.summary, /ONT × 2/);
  assert.equal(copy, JSON.stringify(state));
});

test('сравнение источников и перенос используют сроки подготовки', async () => {
  const choice = await ask({intent:'explain',params:{requestId:'R102',quotes}});
  assert.match(choice.summary, /закупка/);
  assert.match(choice.rows[1].detail, /позже/);
  assert.equal(choice.rows[2].level, 'done');
  const scenario = await ask({intent:'whatif',params:{requestId:'R102',departureAt:'2026-12-05T12:00:00Z',quotes}});
  assert.equal(scenario.rows[1].at, '2026-12-05T11:30:00.000Z');
  assert.match(scenario.notes[0], /перемещение/);
});

test('небольшой точный бюджетный план учитывает время и комбинации', async () => {
  const result = await ask({intent:'budget',params:{budgetRubles:'2 000',offers}});
  assert.equal(result.plan.best.cost, 115040);
  assert.deepEqual(result.plan.best.onTime.map(row=>row.id), ['R102']);
  const partials = [{name:'Кабель',costRubles:'5',etaMinutes:10,items:{CORD:2}}, {name:'ONT',costRubles:'6',etaMinutes:10,items:{ONT:2}}];
  const split = optimize(snapshot().state, partials, '11', now);
  assert.equal(split.best.picked.length, 2);
  assert.equal(split.best.onTime.length, 1);
  assert.equal(optimize(snapshot().state, partials, '10', now).best.onTime.length, 0);
});

test('разбор черновика принимает слова количества и часовой пояс, запрашивает неизвестные поля', async () => {
  const output = await ask({question:'Бригада 2, завтра в 10:00, два CORD и один ONT',params:{timeZone:'Europe/Samara'}});
  assert.equal(output.intent, 'draft');
  assert.equal(output.draft.id, 'R105');
  assert.equal(output.draft.title, 'Бригада 2');
  assert.deepEqual({ ...output.draft.items }, {CORD:2,ONT:1});
  assert.equal(output.draft.departureAt, '2026-12-06T06:00:00.000Z');
  const missing = await ask({intent:'draft',question:'Бригада 2, завтра'});
  assert.match(missing.summary, /заполните поля/);
});

test('проверка файла выявляет повторы, незнакомые материалы и пустые даты', async () => {
  const result = await ask({intent:'audit',params:{data:{stock:{ONT:2},requests:[{id:'X',priority:2,items:{ont:1}}, {id:'X',priority:2,items:{ONT:1}}]}}});
  assert.equal(result.valid, false);
  assert.ok(result.rows.some(row=>row.detail.includes('повторяется')));
  assert.ok(result.rows.some(row=>row.detail.includes('Возможно, имелся в виду ONT')));
  assert.match(result.notes[0], /— 2/);
  assert.equal((await ask({intent:'audit',params:{data:demo}})).valid, true);
});

test('сводка смены и движение опираются на подтверждённые события', async () => {
  const workspace = snapshot();
  workspace.events = [{version:1,id:'R101',action:'warehouse',step:'issue',at:new Date(now).toISOString(), actor:'Оператор',materialChanges:[{code:'CORD',before:2,after:2,issuedBefore:0,issuedAfter:2}]}];
  const movement = await ask({question:'Куда ушёл CORD?'}, workspace);
  assert.ok(movement.rows.some(row=>row.detail.includes('Выдано 0 → 2')));
  const report = await ask({intent:'handoff'}, workspace);
  assert.equal(report.handoff.operations.length, 1);
  assert.equal(report.handoff.risk[0].id, 'R102');
});

test('шлюз OpenAI и Ollama отдаёт факты модели и обрабатывает сетевую ошибку', async () => {
  let calls = 0;
  const openai = gateway(settings({RA_AI_PROVIDER:'openai',OPENAI_API_KEY:'test'}), async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(options.headers.Authorization, 'Bearer test');
    const data = JSON.parse(options.body);
    assert.equal(data.store, false);
    assert.match(data.input, /R102/);
    calls++;
    return Response.json({output:[{content:[{type:'output_text',text:'Сначала проверьте R102.'}]}]});
  });
  const result = await handle(snapshot(), {intent:'shift'}, openai, now);
  assert.equal(calls, 1);
  assert.equal(result.generated, true);
  assert.equal(result.rows[0].id, 'R102');
  const local = gateway(settings({RA_AI_PROVIDER:'ollama'}), async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(JSON.parse(options.body).stream, false);
    return Response.json({message:{content:'R102 требует внимания.'}});
  });
  assert.match((await handle(snapshot(), {intent:'shift'}, local, now)).explanation, /R102/);
  const offlineError = gateway(settings({RA_AI_PROVIDER:'ollama'}), async () => { throw new Error('offline'); });
  assert.equal((await handle(snapshot(), {intent:'shift'}, offlineError, now)).generated, false);
});

test('HTTP фиксирует движения и отклоняет запрос из устаревшей версии', async () => {
  const app = createServer({path:':memory:',mode:'demo'});
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const local = `http://127.0.0.1:${app.address().port}`;
  const post = (route,input) => fetch(local+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
  try {
    const mode = await (await fetch(local+'/api/assistant/status')).json();
    assert.equal(mode.provider,'local');
    assert.equal((await post('/api/reservations/cancel',{id:'R101',version:0,operationId:randomUUID()})).status,200);
    assert.equal((await post('/api/assistant',{intent:'shift',version:0})).status,409);
    const trace = await (await post('/api/assistant',{intent:'trace',params:{code:'ADAPTER'},version:1})).json();
    assert.ok(trace.rows.some(row=>row.detail.includes('Свободно 1 → 0') && row.detail.includes('Резерв R102 0 → 1')));
  } finally { await new Promise((resolve,reject)=>app.close(error=>error?reject(error):resolve())); }
});
