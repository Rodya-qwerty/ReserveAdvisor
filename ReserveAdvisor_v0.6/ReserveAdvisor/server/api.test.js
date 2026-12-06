'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, rmSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { createServer } = require('./index');
const { openStore } = require('./store');
const demo = require('../demo.json');

async function start(path, mode = 'demo') {
  const server = createServer({ path, mode, secure: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}`;
  const stop = () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  async function api(route, payload, cookie) {
    const headers = cookie ? { Cookie: cookie } : {};
    const response = await fetch(address + route, payload === undefined ? { headers } : {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    return { status: response.status, headers: response.headers, data: await response.json() };
  }
  return { address, api, stop };
}

const change = (version, extra = {}) => ({ version, operationId: randomUUID(), ...extra });
const cancel = (version, extra = {}) => change(version, { id: 'R101', reason: 'Перенос выезда', ...extra });

async function fixture(t, mode) {
  const server = await start(':memory:', mode);
  t.after(server.stop);
  return server;
}

test('сервер отдаёт приложение, модель, графику и начальный набор', async t => {
  const { address, api } = await fixture(t);
  const page = await fetch(address);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /styles\.css/);
  assert.equal((await fetch(`${address}/assets/workspace.webp`)).headers.get('content-type'), 'image/webp');
  assert.equal((await fetch(`${address}/server/store.js`)).status, 404);
  const initial = await api('/api/workspace');
  assert.equal(initial.data.version, 0);
  assert.equal(initial.data.state.requests.find(r => r.id === 'R102').status, 'waiting');
});

test('два одновременных подтверждения одной версии создают ровно одну отмену', async t => {
  const { api } = await fixture(t);
  const changes = await Promise.all([
    api('/api/reservations/cancel', cancel(0)), api('/api/reservations/cancel', cancel(0))
  ]);
  assert.deepEqual(changes.map(r => r.status).sort(), [200, 409]);
  const { data } = await api('/api/workspace');
  assert.equal(data.version, 1);
  assert.equal(data.events.length, 1);
  assert.deepEqual(data.events[0].newIds, ['R102']);
  assert.deepEqual(data.state.free, { CORD: 0, ONT: 1, ADAPTER: 0 });
  assert.equal((await api('/api/export?version=0')).status, 409);
  const result = await api('/api/export?version=1');
  assert.equal(result.headers.get('content-disposition'), 'attachment; filename="result.json"');
  assert.deepEqual(Object.keys(result.data).sort(), ['free_stock', 'requests']);
});

test('повтор запроса с тем же ключом не повторяет действие', async t => {
  const { api } = await fixture(t);
  const payload = cancel(0);
  await api('/api/reservations/cancel', payload);
  const result = await api('/api/reservations/cancel', payload);
  assert.equal(result.status, 200);
  assert.equal(result.data.replayed, true);
  assert.equal(result.data.operationVersion, 1);
  assert.equal(result.data.events.length, 1);
  assert.equal((await api('/api/reservations/cancel', { ...payload, reason: 'Другая причина' })).status, 409);
});

test('неудачный импорт сохраняет состояние и не оставляет записи в журнале', async t => {
  const { api } = await fixture(t);
  const bad = change(0, { filename: 'invalid.json', data: { stock: { A: -1 }, requests: [] } });
  const previous = (await api('/api/workspace')).data;
  assert.equal((await api('/api/import', bad)).status, 422);
  assert.deepEqual((await api('/api/workspace')).data, previous);
  const valid = await api('/api/import', change(0, { filename: 'new.json', data: demo }));
  assert.equal(valid.data.filename, 'new.json');
  assert.equal(valid.data.events[0].action, 'import');
});

test('SQLite сохраняет снимок и журнал между запусками', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reserve-advisor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const first = await start(path);
  let old;
  try { old = (await first.api('/api/reservations/cancel', cancel(0))).data; }
  finally { await first.stop(); }
  assert.equal(readFileSync(path).subarray(0, 15).toString(), 'SQLite format 3');
  assert.throws(() => openStore(path, 'managed'), /другого режима/);
  const second = await start(path);
  try {
    const restored = (await second.api('/api/workspace')).data;
    assert.equal(restored.version, old.version);
    assert.deepEqual(restored, Object.fromEntries(Object.entries(old).filter(([key]) => !['operationVersion', 'replayed'].includes(key))));
  } finally { await second.stop(); }
});

test('управляемый режим требует вход и применяет права администратора, диспетчера и наблюдателя', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'reserve-users-'));
  const path = join(dir, 'workspace.sqlite');
  const users = openStore(path, 'managed');
  const password = 'Temporary-demo-only-58';
  for (const role of ['admin', 'dispatcher', 'viewer']) users.setUser(role, role, password);
  users.close();
  const server = await start(path, 'managed');
  t.after(async () => { await server.stop(); rmSync(dir, { recursive: true, force: true }); });
  const { api } = server;
  assert.equal((await api('/api/workspace')).status, 401);
  assert.equal((await api('/api/login', { username: 'admin', password: 'wrong' })).status, 401);
  const login = async username => {
    const response = await api('/api/login', { username, password });
    assert.equal(response.status, 200);
    const token = response.headers.get('set-cookie');
    assert.match(token, /HttpOnly; SameSite=Strict/);
    return token.split(';')[0];
  };
  const admin = await login('admin'), dispatcher = await login('dispatcher'), viewer = await login('viewer');
  assert.equal((await api('/api/workspace', undefined, viewer)).data.filename, 'Нет набора');
  const payload = change(0, { filename: 'demo.json', data: demo });
  assert.equal((await api('/api/import', payload, dispatcher)).status, 403);
  assert.equal((await api('/api/import', payload, admin)).status, 200);
  assert.equal((await api('/api/reservations/cancel', cancel(1), viewer)).status, 403);
  assert.equal((await api('/api/warehouse', change(1, { id: 'R101', step: 'pick' }), viewer)).status, 403);
  assert.equal((await api('/api/requests/save', change(1, { mode: 'create', draft: makeDraft('NEW') }), viewer)).status, 403);
  assert.equal((await api('/api/reservations/cancel', cancel(1), dispatcher)).status, 200);
  const { data } = await api('/api/workspace', undefined, viewer);
  assert.deepEqual(data.events.map(event => event.actor), ['dispatcher', 'admin']);
  assert.equal((await api('/api/logout', {}, viewer)).status, 200);
  assert.equal((await api('/api/workspace', undefined, viewer)).status, 401);
});

test('сервер отклоняет другие origins и не принимает HTML-форму как JSON', async t => {
  const { address } = await fixture(t);
  const path = `${address}/api/reservations/cancel`;
  const cross = await fetch(path, { method: 'POST', headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: JSON.stringify(cancel(0)) });
  assert.equal(cross.status, 403);
  const form = await fetch(path, { method: 'POST', body: new URLSearchParams({ id: 'R101' }) });
  assert.equal(form.status, 415);
});

const makeDraft = (id, units = 1) => ({ id, priority: 1, title: 'Выезд', items: { ONT: units },
  departureAt: '2026-12-06T15:00:00.000Z', prepMinutes: 30 });

test('новые и отредактированные заявки сохраняют прочие резервы и пишут аудит', async t => {
  const { api } = await fixture(t);
  const save = (version, mode, draft) => api('/api/requests/save', change(version, { mode, draft }));
  const added = await save(0, 'create', makeDraft('NEW'));
  assert.equal(added.status, 200);
  assert.deepEqual(added.data.events[0], { ...added.data.events[0], action: 'request', mode: 'create', id: 'NEW', status: 'reserved' });
  assert.equal(added.data.state.requests.find(row => row.id === 'R101').status, 'reserved');
  assert.equal((await save(1, 'create', makeDraft('NEW'))).status, 422);
  assert.equal((await save(0, 'edit', makeDraft('NEW', 6))).status, 409);
  const edited = await save(1, 'edit', makeDraft('NEW', 6));
  const updated = edited.data.state.requests.find(r => r.id === 'NEW');
  assert.equal(updated.status, 'waiting');
  assert.equal(updated.deficit.ONT, 4);
  assert.equal(updated.departureAt, '2026-12-06T15:00:00.000Z');
  assert.equal(edited.data.state.requests.find(r => r.id === 'R101').status, 'reserved');
  assert.deepEqual((await api('/api/version')).data, { version: 2 });
  assert.equal((await save(2, 'edit', { ...makeDraft('NEW'), departureAt: '2026-02-31T15:00:00.000Z' })).status, 422);
});

test('склад требует сборку перед выдачей и освобождает материал после полной приёмки', async t => {
  const { api } = await fixture(t);
  const warehouse = (version, step) => api('/api/warehouse', change(version, { id: 'R101', step }));
  assert.equal((await warehouse(0, 'issue')).status, 422);
  assert.equal((await warehouse(0, 'return')).status, 422);
  const picked = await warehouse(0, 'pick');
  assert.equal(picked.status, 200);
  assert.equal(picked.data.state.requests.find(r => r.id === 'R101').warehouseStage, 'picked');
  assert.equal((await api('/api/reservations/cancel', cancel(1))).status, 422);
  const issued = await warehouse(1, 'issue');
  assert.equal(issued.data.state.requests.find(r => r.id === 'R101').warehouseStage, 'issued');
  assert.deepEqual(issued.data.state.free, picked.data.state.free);
  assert.equal((await api('/api/reservations/cancel', cancel(2))).status, 422);
  assert.equal((await api('/api/import', change(2, { filename: 'demo.json', data: demo }))).status, 422);
  const returned = await warehouse(2, 'return');
  assert.equal(returned.data.state.requests.find(r => r.id === 'R101').warehouseStage, 'returned');
  assert.equal(returned.data.state.requests.find(r => r.id === 'R102').status, 'reserved');
  assert.deepEqual(returned.data.events[0].newIds, ['R102']);
  assert.equal((await warehouse(3, 'return')).status, 422);
});

test('отметка сборки отменяется отдельно и не меняет свободный остаток', async t => {
  const { api } = await fixture(t);
  await api('/api/warehouse', change(0, { id: 'R101', step: 'pick' }));
  const lockedEdit = await api('/api/requests/save', change(1, { mode: 'edit', draft: makeDraft('R101') }));
  assert.equal(lockedEdit.status, 422);
  const result = await api('/api/warehouse', change(1, { id: 'R101', step: 'unpick' }));
  assert.equal(result.status, 200);
  assert.equal(result.data.state.requests.find(r => r.id === 'R101').warehouseStage, undefined);
  assert.deepEqual(result.data.state.free, { CORD: 2, ONT: 2, ADAPTER: 1 });
  assert.equal((await api('/api/reservations/cancel', cancel(2))).status, 200);
});

test('советник учитывает запас на сборку и не меняет порядок резервирования', () => {
  const D = require('../dispatch'), C = require('../core'), supply = require('../supply');
  const now = Date.parse('2026-12-06T14:00:00.000Z');
  const state = C.create({ stock: { A: 0 }, requests: [
    { id: 'FIRST', priority: 1, items: { A: 1 } },
    { ...makeDraft('URGENT'), priority: 2, items: { A: 1 } }
  ] });
  const [entry, last] = D.queue(state.requests, now);
  assert.equal(entry.request.id, 'URGENT');
  assert.equal(last.request.id, 'FIRST');
  assert.equal(entry.level, 'urgent');
  assert.equal(entry.minutes, 30);
  assert.equal(D.readiness(entry.request, Date.parse('2026-12-06T14:30:00Z')).level, 'late');
  assert.equal(D.readiness({ ...entry.request, warehouseStage: 'picked' }, now).minutes, 60);
  assert.equal(C.simulate(state, { A: 1 }).requests.find(r => r.id === 'FIRST').status, 'reserved');
  const option = { id: 'purchase', name: 'Закупка', eta: '0,75', fixed: '0', lines: { A: { available: '1', price: '10' } } };
  assert.ok(supply.evaluate(state, 'URGENT', 0.5, [option]).results[0].issues.some(issue => issue.includes('комплектации')));
});
