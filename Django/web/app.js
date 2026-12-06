'use strict';
const C=window.ReserveCore,D=window.ReserveDispatch,$=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={reserved:'В резерве',waiting:'Ожидает материалов',cancelled:'Отменена'};
let state = null, tab = 'overview', selected = null, filename = '', history = [];
let version = 0, session = null, busy = false, stale = false, pendingMutation = null;
let editorMode = 'create', validDraft = false, polling = false, snapshotAt = null;
const stageNames = { picked: 'Собрана', issued: 'Выдана', returned: 'Возвращена' };
const warehouseActions = { pick: 'Подтвердить сборку', unpick: 'Снять отметку сборки', issue: 'Подтвердить выдачу', return: 'Подтвердить возврат' };
const warehouseEvents = { pick: 'Комплект собран', unpick: 'Сборка отменена', issue: 'Комплект выдан', return: 'Комплект возвращён' };
const roles = { admin: 'Администратор', dispatcher: 'Диспетчер', viewer: 'Просмотр' };
const canImport = () => session?.user?.role === 'admin';
const canCancel = () => canImport() || session?.user?.role === 'dispatcher';
const dateTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const shortTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const numberText = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const plurals = new Intl.PluralRules('ru');
function quantity(number, one, few, many) {
  const forms = { one, few, many };
  return `${number} ${forms[plurals.select(number)] || many}`;
}
const empty=(s='Нет данных')=>`<div class="empty">${esc(s)}</div>`;
const chips=(items,cls='')=>Object.keys(items).length?`<div class="chips">${Object.entries(items).map(([k,v])=>`<span class="chip ${cls}">${esc(k)} × ${v}</span>`).join('')}</div>`:'<span class="muted">—</span>';
const status=r=>`<span class="badge ${r.warehouseStage || r.status}">${stageNames[r.warehouseStage] || names[r.status]}</span>`;
function notify(text,error=false){$('notice').hidden=false;$('notice').className=error?'error':'';$('notice').textContent=text;}
async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST', headers: { 'X-CSRFToken': document.cookie.match(/csrftoken=([^;]+)/)?.[1] || '', 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  };
  let response;
  try { response = await fetch(path, options); }
  catch { throw new Error('Не удалось связаться с сервером. Проверьте запуск и повторите действие.'); }
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Ошибка сервера.'), { status: response.status });
  return result;
}

function setControls() {
  $('refresh').disabled = busy;
  $('export').disabled = !state || stale || busy;
  $('pickFile').hidden = !canImport();
  $('pickFile').disabled = busy || stale || !state;
  $('demo').hidden = session?.mode !== 'demo';
  $('demo').disabled = busy || stale || !state;
  document.querySelectorAll('[data-load-synthetic]').forEach(button => {
    button.hidden = !canImport();
    button.disabled = busy || stale || !state;
  });
  $('confirmCancel').disabled = busy || stale;
  $('closeModal').disabled = busy;
  $('newRequest').hidden = !canCancel();
  $('newRequest').disabled = busy || stale || !state || Object.keys(state.stock).length === 0;
  $('closeEditor').disabled = busy;
  $('saveRequest').disabled = busy || stale || !validDraft;
  for (const button of $('modal').querySelectorAll('[data-step]')) button.disabled = busy || stale;
}

function gate(login, message = '') {
  if ($('modal').open) $('modal').close();
  if ($('editor').open) $('editor').close();
  $('workspace').hidden = true;
  $('connect').hidden = false;
  $('loginForm').hidden = !login;
  $('retryConnection').hidden = login || location.protocol === 'file:';
  $('gateTitle').textContent = login ? 'Вход в диспетчерскую' : 'Подключение к серверу';
  $('gateMessage').textContent = message;
}

function resetFilters() {
  $('search').value = '';
  for (const id of ['status', 'material', 'priority']) $(id).value = 'all';
  $('requestOrder').value = 'priority';
}

function applySnapshot(snapshot, reset = false) {
  const hadState = Boolean(state);
  const previousMaterial = $('material').value;
  const oldCode = previousMaterial === 'all' || !state ? null : Object.keys(state.stock)[Number(previousMaterial)];
  state = snapshot.state;
  filename = snapshot.filename;
  history = snapshot.events;
  version = snapshot.version; loadTrends(version);
  snapshotAt = snapshot.updatedAt;
  stale = false;
  $('sourceStatus').textContent = 'Данные с сервера';
  $('serverUpdate').hidden = true;
  $('revision').textContent = `Версия ${version} · ${dateTime.format(new Date(snapshot.updatedAt))}`;
  const codes = Object.keys(state.stock);
  $('material').innerHTML = '<option value="all">Все материалы</option>' + codes.map((code, i) => `<option value="${i}">${esc(code)}</option>`).join('');
  if (reset || !hadState) resetFilters();
  else $('material').value = codes.includes(oldCode) ? String(codes.indexOf(oldCode)) : 'all';
  render();
  setControls();
}

function reportError(error) {
  if (error.status === 401) {
    session = null; state = null; history = []; pendingMutation = null;
    for (const id of ['metrics', 'coverage', 'recent', 'requesttable', 'stocktable', 'history', 'modalbody', 'activity', 'riskList', 'draftPreview', 'itemFields', 'departureChart', 'deficitChart']) $(id).textContent = '';
    window.ReserveAssistantUI?.clear();
    gate(true, error.message);
    return;
  }
  if (error.status === 409) {
    stale = true;
    $('sourceStatus').textContent = 'Требуется обновление';
    if ($('modal').open) $('modal').close();
  } else if (!error.status) $('sourceStatus').textContent = 'Проверьте связь';
  if ($('editor').open) {
    $('editorMessage').textContent = error.message + (error.status === 409 ? ' Закройте редактор и обновите данные.' : '');
    $('editorMessage').hidden = false;
  } else if ($('modal').open) {
    $('modalMessage').textContent = error.message;
    $('modalMessage').hidden = false;
  } else {
    notify(error.message, true);
    $('notice').scrollIntoView({ block: 'nearest' });
  }
}

async function write(path, payload, message, reset = false) {
  if (busy || stale) return;
  const scoped = { version, ...payload };
  const key = JSON.stringify([path, scoped]);
  if (pendingMutation?.key !== key) pendingMutation = { key, id: crypto.randomUUID() };
  busy = true;
  setControls();
  try {
    const snapshot = await api(path, { ...scoped, operationId: pendingMutation.id });
    pendingMutation = null;
    if ($('modal').open) $('modal').close();
    if ($('editor').open) $('editor').close();
    applySnapshot(snapshot, reset);
    notify(message);
    if (tab !== 'overview') $('notice').scrollIntoView({ block: 'nearest' });
  } catch (error) {
    if (error.status && error.status < 500) pendingMutation = null;
    reportError(error);
  } finally {
    busy = false;
    setControls();
  }
}

async function openWorkspace() {
  if (busy) return;
  if (location.protocol === 'file:') {
    gate(false, 'Запустите Start_Windows.cmd  и откройте http://127.0.0.1:8000.');
    return;
  }
  busy = true;
  setControls();
  try {
    session = await api('/api/session');
    if (!session.user) { gate(true); return; }
    const snapshot = await api('/api/workspace');
    if ($('modal').open) $('modal').close();
    $('displayUser').textContent = session.user.username;
    $('displayRole').textContent = session.mode === 'demo' ? 'Демонстрационное пространство' : roles[session.user.role];
    $('avatar').textContent = session.user.username.charAt(0).toUpperCase();
    $('logout').hidden = session.mode === 'demo';
    $('workspace').hidden = false;
    $('connect').hidden = true;
    $('notice').hidden = true;
    if (version !== snapshot.version) pendingMutation = null;
    applySnapshot(snapshot, filename !== snapshot.filename);
  } catch (error) {
    if ($('workspace').hidden) gate(error.status === 401, error.message);
    else reportError(error);
  } finally {
    busy = false;
    setControls();
  }
}
function switchTab(next){tab=next;const labels={forecast:['Прогноз','История расхода и потребность на несколько дней вперёд'],overview:['Пульт выездов','Резервы, сроки подготовки и события склада'],requests:['Монтажные заявки','Просмотр, поиск и управление резервами'],stock:['Склад материалов','Свободные и зарезервированные остатки'],advisor:['Советник','Выявление дефицита и моделирование пополнения'],assistant:['AI-ассистент','Вопросы по заявкам, срокам и материалам'],audit:['Журнал операций','История изменений рабочего пространства']};for(const t of Object.keys(labels))$(t).hidden=t!==tab;document.querySelectorAll('.nav').forEach(b=>{const active=b.dataset.tab===tab;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');});$('heading').textContent=labels[tab][0];$('subtitle').textContent=labels[tab][1];if(tab==='overview'&&state)renderRisk();if(tab==='assistant')window.ReserveAssistantUI?.refresh();if(tab==='forecast')window.ReserveForecast?.refresh();}
function table(rows) {
  return `<div class="tablewrap"><table class="request-grid"><thead><tr><th>Заявка</th><th>Приоритет</th><th>Статус</th><th>Выезд</th><th>Дефицит</th><th>Действие</th></tr></thead><tbody>${rows.map(r => {
    const index = state.requests.indexOf(r);
    const cancel = r.status === 'reserved' && !r.warehouseStage && canCancel();
    return `<tr data-status="${r.status}"><td><strong>${esc(r.id)}</strong>${r.title ? `<div class="table-sub">${esc(r.title)}</div>` : ''}</td><td>${r.priority}</td><td>${status(r)}</td><td>${r.departureAt ? dateTime.format(new Date(r.departureAt)) : '—'}</td><td>${r.status === 'waiting' ? `<span class="chip warn">${quantity(Object.keys(r.deficit).length,'позиция','позиции','позиций')}</span>` : '—'}</td><td><button class="rowbtn" data-detail="${index}">Подробнее</button>${cancel ? ` <button class="rowbtn" data-cancel="${index}">Отменить</button>` : ''}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function renderRequests() {
  const query = $('search').value.trim().toLowerCase();
  const filter = { status: $('status').value, material: $('material').value, priority: $('priority').value };
  const codes = Object.keys(state.stock);
  let rows = state.requests.filter(r => `${r.id} ${r.title || ''}`.toLowerCase().includes(query) &&
    (filter.status === 'all' || (r.warehouseStage || r.status) === filter.status ||
      (filter.status === 'active' && r.status !== 'cancelled' && r.warehouseStage !== 'issued')) &&
    (filter.priority === 'all' || r.priority === Number(filter.priority)) &&
    (filter.material === 'all' || Object.hasOwn(r.items, codes[Number(filter.material)])));
  if ($('requestOrder').value === 'due') {
    rows = [...D.queue(rows, Date.now()).map(entry => entry.request),
      ...rows.filter(row => row.status === 'cancelled' || row.warehouseStage === 'issued')];
  }
  $('matchCount').textContent = `${rows.length} из ${state.requests.length}`;
  $('requesttable').innerHTML = rows.length ? table(rows) : empty('По заданным условиям заявок нет');
}
function render(){if(!state)return;const s=C.stats(state), a=C.advice(state);$('filename').textContent=filename;$('sourceinfo').textContent=`${quantity(state.requests.length,'заявка','заявки','заявок')} · ${quantity(Object.keys(state.stock).length,'материал','материала','материалов')}`;
$('heroLabel').textContent='Контроль готовности';
$('heroTitle').innerHTML=s.waiting?`${quantity(s.waiting,'заявка','заявки','заявок')} <br><span>${s.waiting===1?'ждёт':'ждут'} комплект</span>`:s.active?'Все заявки <br><span>обеспечены</span>':'Загрузите <br><span>набор заявок</span>';
$('heroSubtitle').textContent=s.active?`Полный резерв у ${s.reserved} из ${s.active} активных заявок.`:'После импорта появятся данные по резервам и дефициту.';
const action=$('overview').querySelector('.hero-queue');
action.hidden=!state.requests.length;
action.dataset.pending=s.waiting?'true':'false';
$('metrics').innerHTML=[['Всего заявок',state.requests.length,'В загруженном наборе','total','▦'],['Обеспечены',s.reserved,'Полные комплекты','ready','✓'],['Ожидают',s.waiting,'Требуется пополнение','attention','◷'],['Отменено',s.cancelled,'Материалы освобождены','closed','↶']].map(([t,n,d,cl,icon])=>`<div class="metric ${cl}"><div class="metric-head"><div class="label">${t}</div><span class="metric-icon" aria-hidden="true">${icon}</span></div><div class="number">${n}</div><small>${d}</small></div>`).join('');
$('coverage').innerHTML=`<div class="coverage-inner"><div class="ring" style="--pct:${s.coverage}%"><div>${s.active?`${s.coverage}%`:'—'}<small>обеспеченность</small></div></div><div class="legend"><div><span><i style="background:#7545e6"></i>Полный комплект</span><b>${s.reserved}</b></div><div><span><i style="background:#eee8f8"></i>Ожидают</span><b>${s.waiting}</b></div><div><span>Активные заявки</span><b>${s.active}</b></div></div></div>`;
$('quickadvice').innerHTML=s.waiting?`<div class="big">${quantity(Object.keys(a.needed).length,'позиция к пополнению','позиции к пополнению','позиций к пополнению')}</div>${chips(a.needed)}<p class="hint">${a.unavailable.full?'Полный прогноз превышает точный диапазон количества в снимке.':`Прогноз обеспеченности: ${s.coverage}% → 100%.`}</p>`:'<div class="big green">Дефицита нет</div><p class="hint">Нет ожидающих заявок.</p>';
$('recent').innerHTML=`<div class="panelhead"><div><h2>Заявки по приоритету</h2><p>Первые восемь заявок в порядке обработки</p></div><button class="secondary" data-goto="requests">Все заявки →</button></div>${state.requests.length?table(state.requests.slice(0,8)):empty('Нет заявок')}`;renderRequests();
renderStock();
renderRisk();
$('blockers').innerHTML=a.bottlenecks.length?a.bottlenecks.map(b=>`<div class="blocker"><div class="line"><b>${esc(b.code)}</b><span>${b.requests} заяв.</span></div><div class="bar"><span style="width:${100*b.requests/s.waiting}%"></span></div><small class="muted">Наивысший приоритет дефицита: ${b.highest}</small></div>`).join(''):empty('Нет узких мест');
$('plans').innerHTML=a.plans.map(p=>`<div class="plan ${p.id==='quick'?'featured-plan':''}"><h3>${esc(p.title)}</h3><p class="hint">${esc(p.description)}</p>${chips(p.addition)}<div class="plan-kpis"><span><b>${esc(p.units)}</b> доп. ед.</span><span><b>+${p.newIds.length}</b> резервов</span><span><b>${p.coverage}%</b> обеспеч.</span></div><button class="secondary" data-plan="${p.id}">Проверить прогноз →</button></div>`).join('');
if(Object.keys(a.unavailable).length)$('plans').innerHTML+=`<p class="hint">За пределами точного диапазона количества: ${Object.values(a.unavailable).map(esc).join(', ')}.</p>`;
if(a.plans.length)$('plans').innerHTML+='<p class="hint">Для сравнения по стоимости и сроку используйте закупку и перемещение ниже.</p>';
if(!s.waiting)$('plans').innerHTML=empty('Пополнение не требуется');
renderActivity();
window.ReserveCharts.render(state,a);
window.ReserveAssistantUI?.refresh();
renderSimInputs();
renderSimulation();
resetSupply();
}
function timeLeft(minutes) {
  if (minutes <= 0) return 'Срок прошёл';
  if (minutes < 60) return `Осталось ${minutes} мин`;
  const hours = Math.floor(minutes / 60), remaining = minutes % 60;
  return `Осталось ${hours} ч${remaining ? ` ${remaining} мин` : ''}`;
}
function renderRisk() {
  const now = Date.now();
  $('boardClock').textContent = shortTime.format(now);
  const queue = D.queue(state.requests, now);
  const unscheduled = queue.filter(entry => entry.cutoff === null).length;
  const scheduled = queue.length - unscheduled;
  const urgent = queue.filter(entry => entry.level === 'urgent' || entry.level === 'late').length;
  $('riskSummary').textContent = urgent ? quantity(urgent,'срочная','срочные','срочных') : `${scheduled} в плане`;
  $('riskSummary').classList.toggle('hot-tag', urgent > 0);
  $('riskList').innerHTML = queue.length ? queue.slice(0, 4).map(({ request, level, cutoff, minutes }) => {
    const phase = request.warehouseStage === 'picked' ? 'Выдача' : 'Комплектация';
    const index = state.requests.indexOf(request);
    const marker = level === 'late' || level === 'urgent' ? '!' : level === 'unscheduled' ? '–' : '·';
    const due = cutoff === null ? 'Выезд не запланирован' : `${phase} до ${dateTime.format(cutoff)}`;
    return `<button class="risk-row ${level}" data-detail="${index}"><span class="risk-icon" aria-hidden="true">${marker}</span><span class="risk-name"><strong>${esc(request.id)}${request.title ? ` · ${esc(request.title)}` : ''}</strong><small>${esc(due)}</small></span><span class="risk-deadline">${cutoff === null ? names[request.status] : timeLeft(minutes)}</span><span class="risk-arrow" aria-hidden="true">→</span></button>`;
  }).join('') : empty('Нет заявок, ожидающих подготовки или выдачи');
}
function renderStock() {
  const issued = Object.create(null);
  for (const row of state.requests) if (row.warehouseStage === 'issued') {
    for (const [code, amount] of Object.entries(row.items)) issued[code] = (issued[code] || 0) + amount;
  }
  const headers = '<tr><th>Материал</th><th>На складе</th><th>Резерв на складе</th><th>Свободно</th><th>Выдано</th></tr>';
  const rows = Object.entries(state.stock).map(([code, amount]) => {
    const out = issued[code] || 0, onHand = amount - out, free = state.free[code];
    return `<tr><td><strong>${esc(code)}</strong></td><td>${onHand}</td><td>${onHand - free}</td><td><strong>${free}</strong></td><td>${out}</td></tr>`;
  }).join('');
  $('stocktable').innerHTML = `<div class="tablewrap"><table><thead>${headers}</thead><tbody>${rows}</tbody></table></div>`;
}
function eventSummary(event) {
  const newIds = event.newIds?.length ? `Новые резервы ${event.newIds.join(', ')}` : '';
  if (event.action === 'import') return [`Загружен ${event.filename}`, `В резерве ${event.reserved}`, '↓'];
  if (event.action === 'request') return [`${event.mode === 'create' ? 'Создана' : 'Изменена'} заявка ${event.id}`, names[event.status], '+'];
  if (event.action === 'warehouse') return [`${warehouseEvents[event.step]} · ${event.id}`, newIds, '✓'];
  return [`Отменён резерв ${event.id}`, [event.reason, newIds].filter(Boolean).join(' · '), '↶'];
}
function renderActivity() {
  $('activity').innerHTML = history.length ? `<ol class="activity-list">${history.slice(0, 4).map(event => {
    const [name, detail, icon] = eventSummary(event);
    return `<li><span class="event-icon ${event.action}" aria-hidden="true">${icon}</span><div><strong>${esc(name)}</strong><small>${esc(event.actor)} · ${dateTime.format(new Date(event.at))}</small>${detail ? `<p>${esc(detail)}</p>` : ''}</div></li>`;
  }).join('')}</ol>` : `<ol class="activity-list"><li><span class="event-icon" aria-hidden="true">→</span><div><strong>${filename === 'Нет набора' ? 'Рабочее пространство создано' : `Открыт ${esc(filename)}`}</strong><small>${dateTime.format(new Date(snapshotAt))}</small></div></li></ol>`;
  $('history').innerHTML = history.length ? `<div class="tablewrap"><table><thead><tr><th>Версия / время</th><th>Оператор</th><th>Событие</th><th>Результат</th></tr></thead><tbody>${history.map(event => {
    const [name, detail] = eventSummary(event);
    return `<tr><td><strong>№ ${event.version}</strong><div class="muted">${dateTime.format(new Date(event.at))}</div></td><td>${esc(event.actor)}</td><td><strong>${esc(name)}</strong></td><td>${esc(detail)}</td></tr>`;
  }).join('')}</tbody></table></div>` : empty('Операций пока нет');
}

function renderSimInputs(additions={}){
  $('siminputs').innerHTML=Object.keys(state.stock).map((c,i)=>`<div class="simrow line"><label for="sim${i}">${esc(c)}<small>Свободно: ${state.free[c]}</small></label><input id="sim${i}" data-sim="${i}" type="number" min="0" max="${Number.MAX_SAFE_INTEGER-state.stock[c]}" step="1" value="${Object.hasOwn(additions,c)?additions[c]:0}"></div>`).join('')||empty('Нет материалов');
}
function renderSimulation(){
  try{
    const codes=Object.keys(state.stock), additions=Object.create(null);
    for(const field of $('siminputs').querySelectorAll('[data-sim]')){
      const code=codes[Number(field.dataset.sim)], qty=field.value===''?0:field.valueAsNumber;
      if(!field.validity.valid||!Number.isSafeInteger(qty)||qty<0)throw new Error(`${code} — укажите целое неотрицательное количество в допустимом диапазоне.`);
      if(qty)additions[code]=qty;
    }
    const after=C.simulate(state,additions), a=C.stats(state), b=C.stats(after);
    const newly=after.requests.filter((r,i)=>r.status==='reserved'&&state.requests[i].status==='waiting');
    $('simresult').innerHTML=`<div class="big">${a.coverage}% → <span class="green">${b.coverage}%</span></div><div class="bar"><span style="width:${b.coverage}%"></span></div><div class="line"><span>Новых резервов</span><strong>+${b.reserved-a.reserved}</strong></div><div class="line" style="margin-top:8px"><span>Ожидают после пополнения</span><b>${b.waiting}</b></div>${newly.length?`<p class="hint">Получат резерв:</p><div class="chips">${newly.map(r=>`<span class="chip">${esc(r.id)}</span>`).join('')}</div>`:''}`;
  }catch(e){$('simresult').textContent=e.message;}
}
function showDetail(i,cancel=false){const r=state.requests[i];if(!r||(cancel&&(!canCancel()||stale||busy)))return;$('modalMessage').hidden=true;selected=r.id;let html=`<h2 id="modalTitle">${cancel?'Отмена резерва':'Заявка'} ${esc(r.id)}</h2><p class="hint">Приоритет ${r.priority} · ${stageNames[r.warehouseStage] || names[r.status]}</p>${r.title ? `<p>${esc(r.title)}</p>` : ''}${r.departureAt ? `<p class="schedule-note">Выезд ${dateTime.format(new Date(r.departureAt))} · материалы нужны к ${dateTime.format(D.prepCutoff(r))}</p>` : ''}<h3>Комплект материалов</h3><div class="tablewrap"><table><thead><tr><th>Код</th><th>Требуется</th><th>В резерве</th><th>Не хватает</th></tr></thead><tbody>${Object.entries(r.items).map(([c,n])=>`<tr><td><b>${esc(c)}</b></td><td>${n}</td><td>${r.status==='reserved'&&!['issued','returned'].includes(r.warehouseStage)?n:0}</td><td>${r.status==='waiting'&&Object.hasOwn(r.deficit,c)?`<strong class="shortage">${r.deficit[c]}</strong>`:'—'}</td></tr>`).join('')}</tbody></table></div>`;
if(r.status==='waiting')html+=`<div class="detail-callout"><b>Почему заявка ожидает?</b><p>Не хватает ${Object.keys(r.deficit).length} поз. по текущим свободным остаткам. Частичный резерв не создаётся.</p>${chips(r.deficit,'warn')}</div><button class="secondary" data-request-plan="${i}">Проверить пополнение →</button> <button class="secondary" data-request-supply="${i}">Сравнить источники →</button>`;
if (!cancel && canCancel() && r.status !== 'cancelled') {
  const steps = r.status !== 'reserved' ? [] : r.warehouseStage === 'issued' ? ['return'] : r.warehouseStage === 'picked' ? ['issue', 'unpick'] : ['pick'];
  html += `<div class="stage-actions"><button class="secondary" data-edit="${i}">Редактировать</button>${steps.map(step => `<button class="${step === 'unpick' ? 'secondary' : 'primary'}" data-step="${step}">${warehouseActions[step]}</button>`).join('')}</div>`;
  if (r.warehouseStage === 'issued') html += '<p class="hint">Подтверждайте возврат после приёмки полного комплекта складом. Материалы снова станут доступны для распределения.</p>';
  if (r.warehouseStage === 'picked') html += '<p class="hint">Чтобы отменить резерв, сначала верните комплект в зону хранения и снимите отметку сборки.</p>';
}
if (!cancel) html += `<div class="stage-actions"><button class="secondary" data-ai-context="${i}">✦ Спросить ассистента</button></div>`;
if(cancel){const next=C.cancel(state,r.id),newly=next.requests.filter((x,j)=>x.status==='reserved'&&state.requests[j].status==='waiting');html+=`<h3>Прогноз перераспределения</h3><p class="hint">${newly.length?'Будут обеспечены: '+newly.map(x=>esc(x.id)).join(', '):'Новых резервов не возникнет.'} Остальные действующие резервы сохранятся.</p><h3>Свободные остатки после отмены</h3>${chips(next.free,'neutral')}<label class="cancel-reason">Причина отмены <span class="muted">(по желанию)</span><input id="cancelReason" type="text" maxlength="200"></label>`;}$('modalbody').innerHTML=html;$('confirmCancel').hidden=!cancel;$('modal').showModal();setControls();}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  if (b.dataset.riskOrder !== undefined) { resetFilters(); $('status').value = 'active'; $('requestOrder').value = 'due'; renderRequests(); }
  if (b.dataset.pending === 'true') { resetFilters(); $('status').value = 'waiting'; renderRequests(); }
  if(b.dataset.tab||b.dataset.goto)switchTab(b.dataset.tab||b.dataset.goto);
  if(b.hasAttribute('data-load-synthetic')) loadSyntheticData();
  if(!state)return;
  if(b.dataset.detail!==undefined)showDetail(Number(b.dataset.detail));
  if(b.dataset.aiContext!==undefined)window.ReserveAssistantUI?.open('explain',state.requests[Number(b.dataset.aiContext)].id,true);
  if(b.dataset.edit!==undefined)openEditor(state.requests[Number(b.dataset.edit)]);
  if(b.dataset.step)write('/api/warehouse', { id: selected, step: b.dataset.step }, `${warehouseEvents[b.dataset.step]} · ${selected}.`);
  if(b.dataset.cancel!==undefined)showDetail(Number(b.dataset.cancel),true);
  if(b.dataset.plan){
    const plan=C.advice(state).plans.find(candidate=>candidate.id===b.dataset.plan);
    if(plan){renderSimInputs(plan.addition);renderSimulation();$('simresult').scrollIntoView({block:'nearest'});}
  }
  const requestIndex=b.dataset.requestPlan??b.dataset.requestSupply;
  if(requestIndex!==undefined){
    const request=state.requests[Number(requestIndex)];
    $('modal').close();
    switchTab('advisor');
    renderSimInputs(request.deficit);
    renderSimulation();
    $('supplyRequest').value=requestIndex;
    renderSupplyInputs();
    if(b.dataset.requestSupply!==undefined){
      $('supply').scrollIntoView({block:'start'});
      $('supplyDue').focus({preventScroll:true});
    }else $('simresult').scrollIntoView({block:'nearest'});
  }
});
$('closeModal').onclick = () => $('modal').close();
$('modal').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('confirmCancel').onclick = () => write('/api/reservations/cancel', { id: selected, reason: $('cancelReason').value.trim() }, `Резерв ${selected} отменён.`);
$('demo').onclick = () => write('/api/import', { filename: 'demo.json', data: D.scheduleDemo(window.DEMO_DATA, Date.now()) }, 'Демонстрационный набор загружен.', true);
async function loadSyntheticData() {
  if (busy || stale || !canImport()) return;
  busy = true;
  setControls();
  let data;
  try { data = await api('/api/sample'); }
  catch (error) { reportError(error); }
  finally { busy = false; setControls(); }
  if (data) {
    await write('/api/import', {filename:'trend120.json', data}, 'Учебный набор загружен: 120 дней истории, 8 материалов и 480 заявок.', true);
    switchTab('forecast');
  }
}
$('pickFile').onclick = () => $('file').click();
let pendingImport = null;
$('file').onchange = async () => {
  const files = [...$('file').files];
  $('file').value = '';
  if (!files.length || busy || stale) return;
  busy = true;
  setControls();
  try {
    if (files.length > 20 || files.reduce((sum, f) => sum + f.size, 0) > 2 * 1024 ** 2)
      throw new Error('За один раз можно загрузить до 20 файлов общим размером до 2 МиБ.');
    const entries = [];
    for (const f of files) {
      try { entries.push({name: f.name, text: new TextDecoder('utf-8', {fatal:true}).decode(await f.arrayBuffer())}); }
      catch { throw new Error(f.name + ' — не удалось прочитать текст. Сохраните файл в UTF-8.'); }
    }
    const reviewedVersion = version;
    const result = await api('/api/import/preview', {version:reviewedVersion, files:entries});
    pendingImport = {version:reviewedVersion, filename:files.map(f => f.name).join(' + '), data:result.data};
    $('importSummary').textContent = `Материалов: ${result.materials} · Заявок: ${result.requests} · Полных резервов: ${result.reserved}`;
    $('importSources').innerHTML = result.sources.map(f => `<section><strong>${esc(f.name)}</strong><p class="muted">${f.fields.map(esc).join(' · ')}</p></section>`).join('');
    $('importPreview').showModal();
  } catch(error) { reportError(error); }
  finally { busy = false; setControls(); }
};
$('importBack').onclick = () => $('importPreview').close();
$('importPreview').addEventListener('close', () => { pendingImport = null; });
$('importApply').onclick = async () => {
  const payload = pendingImport;
  $('importPreview').close();
  if (payload) await write('/api/import', payload, 'Набор загружен. Резервы рассчитаны.', true);
};
function downloadJson(data, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + '\n'], {type: 'application/json;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('export').onclick = async () => {
  if (!state || busy || stale) return;
  try { downloadJson(await api(`/api/export?version=${version}`), 'result.json'); }
  catch (error) { reportError(error); setControls(); }
};
$('refresh').onclick = openWorkspace;
$('serverUpdate').onclick = openWorkspace;
$('retryConnection').onclick = openWorkspace;
$('logout').onclick = async () => {
  try {
    await api('/api/logout', {});
    location.reload();
  } catch (error) { reportError(error); }
};
$('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('loginForm').querySelector('button');
  button.disabled = true;
  try {
    await api('/api/login', { username: $('loginName').value.trim(), password: $('loginPassword').value });
    $('loginPassword').value = '';
    await openWorkspace();
  } catch (error) { $('gateMessage').textContent = error.message; }
  finally { button.disabled = false; }
});
for (const id of ['search', 'status', 'material', 'priority', 'requestOrder']) $(id).addEventListener('input', () => state && renderRequests());
$('resetFilters').onclick = () => { resetFilters(); renderRequests(); };
$('siminputs').addEventListener('input', renderSimulation);
$('resetSim').onclick = () => { renderSimInputs(); renderSimulation(); };

const supplyTypes=[{id:'transfer',name:'Перемещение со склада'},{id:'purchase',name:'Закупка у поставщика'}];
const supplyField=(label,key,mode='numeric',value='')=>`<label>${esc(label)}<input name="${key}" type="text" inputmode="${mode}" value="${value}"></label>`;
function resetSupply(){
  $('supplyDue').value='';
  const choices=state.requests.map((r,i)=>r.status==='waiting'?`<option value="${i}">${esc(r.id)} · приоритет ${r.priority}</option>`:'').join('');
  $('supplyRequest').innerHTML=choices||'<option value="">Нет ожидающих заявок</option>';
  $('supplyRequest').disabled=!choices;
  $('supplyDue').disabled=!choices;
  $('compareSupply').disabled=!choices;
  renderSupplyInputs();
}
function renderSupplyInputs(){
  $('supplyResult').textContent='';
  $('supplyTimeHint').hidden=true;
  $('manualDue').hidden=false;
  if($('supplyRequest').disabled){$('supplyInputs').textContent='';return;}
  const request=state.requests[Number($('supplyRequest').value)];
  if (request.departureAt) {
    $('manualDue').hidden = true;
    $('supplyTimeHint').hidden = false;
    $('supplyTimeHint').textContent = `Материалы нужны к ${dateTime.format(D.prepCutoff(request))}. На сборку отведено ${request.prepMinutes} мин.`;
  }
  $('supplyInputs').innerHTML=supplyTypes.map(({id,name})=>`<fieldset data-source="${id}"><legend>${name}</legend>
    <div class="supply-fields">${supplyField('Срок получения, ч','eta','decimal')}${supplyField('Фикс. расходы, ₽','fixed','decimal','0')}</div>
    ${Object.entries(request.deficit).map(([code,qty],i)=>`<section class="source-line"><b>${esc(code)} · нужно ${qty}</b><div class="supply-fields">
      ${supplyField(id==='transfer'?'Свободно у донора':'Доступно к поставке',`available${i}`)}
      ${id==='transfer'?supplyField('Страховой остаток',`buffer${i}`,'numeric','0'):''}
      ${supplyField('Цена за ед., ₽',`price${i}`,'decimal')}</div></section>`).join('')}</fieldset>`).join('');
}
$('supplyRequest').addEventListener('change',renderSupplyInputs);
$('supplyform').addEventListener('input',()=>$('supplyResult').textContent='');
const rubles=new Intl.NumberFormat('ru-RU');
function renderSupplyResult({results,best}, target, due){
  const winner=results.find(result=>result.id===best);
  $('supplyResult').innerHTML=`<h3>${winner?`Рекомендация — ${esc(winner.name.toLowerCase())}`:'Подтверждённого варианта к сроку нет'}</h3><div class="overviewgrid">${results.map(result=>{
    const values=result.error?`<p class="hint">${esc(result.error)}</p>`:`<p><b>${rubles.format(result.cost/100n)},${String(result.cost%100n).padStart(2,'0')} ₽ · ${numberText.format(result.eta)} ч</b></p>${result.issues.length?`<ul>${result.issues.map(issue=>`<li>${esc(issue)}</li>`).join('')}</ul>`:`<p>Получат резерв при поступлении: ${result.newIds.map(esc).join(', ')}.</p>`}`;
    return `<div class="supply-outcome ${result.id===best?'recommended':''}"><b>${esc(result.name)}</b>${values}</div>`;
  }).join('')}</div>`;
  const explanation = document.createElement('button');
  explanation.className = 'secondary supply-draft';
  explanation.type = 'button';
  explanation.textContent = '✦ Объяснить через ассистента';
  explanation.onclick = () => window.ReserveAssistantUI?.open('explain', target.id, true, { quotes: readSupplyOptions(target), manualDue: $('supplyDue').value.trim() });
  $('supplyResult').appendChild(explanation);
  if (winner) {
    const button = document.createElement('button');
    button.className = 'secondary supply-draft';
    button.type = 'button';
    button.textContent = 'Скачать черновик решения';
    const cutoff = D.prepCutoff(target);
    const basedOn = version;
    button.onclick = async () => {
      if (stale || version !== basedOn) return;
      try {
        const remote = await api('/api/version');
        if (remote.version !== basedOn) {
          reportError({ status: 409, message: 'Данные изменились. Обновите набор и пересчитайте вариант.' });
          setControls();
          return;
        }
      } catch (error) { reportError(error); return; }
      if (!button.isConnected || version !== basedOn) return;
      if (cutoff !== null && Date.now() + winner.eta * 3_600_000 > cutoff) {
        $('supplyResult').textContent = 'Время изменилось. Пересчитайте вариант перед выгрузкой.';
        return;
      }
      downloadJson({ status: 'draft', requestId: target.id, source: winner.id, materials: target.deficit,
        etaHours: winner.eta, costKopecks: winner.cost.toString(), currency: 'RUB', workspaceVersion: basedOn,
        departureAt: target.departureAt || null, materialCutoff: cutoff === null ? null : new Date(cutoff).toISOString(),
        manualDeadlineHours: cutoff === null ? Number(due) : null
      }, 'supply-draft.json');
    };
    $('supplyResult').appendChild(button);
  }
}
function readSupplyOptions(target) {
  return supplyTypes.map(type => {
    const source = $('supplyInputs').querySelector(`[data-source="${type.id}"]`);
    const value = key => source.querySelector(`[name="${key}"]`)?.value.trim();
    const lines = Object.fromEntries(Object.keys(target.deficit).map((code, i) => [code, {
      available: value(`available${i}`), buffer: value(`buffer${i}`), price: value(`price${i}`)
    }]));
    return { ...type, eta: value('eta'), fixed: value('fixed'), lines };
  });
}
$('supplyform').addEventListener('submit', event => {
  event.preventDefault();
  const target = state.requests[Number($('supplyRequest').value)];
  if (!target) return;
  try {
    const cutoff = D.prepCutoff(target);
    const due = cutoff === null ? $('supplyDue').value.trim() : (cutoff - Date.now()) / 3_600_000;
    renderSupplyResult(window.ReserveSupply.evaluate(state, target.id, due, readSupplyOptions(target)), target, due);
  } catch (error) { $('supplyResult').textContent = error.message; }
});
const templates = [
  { label: 'Подключение абонента', items: { CORD: 2, ONT: 1, ADAPTER: 1 } },
  { label: 'Замена терминала', items: { ONT: 1, ADAPTER: 1 } },
  { label: 'Замена кабеля', items: { CORD: 1 } }
];

function appendItem(code = '', qty = 1) {
  const list = $('itemFields');
  if (list.childElementCount >= 20) return;
  const row = document.createElement('div');
  row.className = 'edit-item';
  row.innerHTML = `<select aria-label="Материал"><option value="">Выберите материал</option>${Object.keys(state.stock).map(item => `<option value="${esc(item)}">${esc(item)}</option>`).join('')}</select><input type="number" aria-label="Количество" min="1" step="1" value="${qty}"><button type="button" class="quiet compact" data-remove-item aria-label="Удалить позицию">×</button>`;
  list.appendChild(row);
  row.querySelector('select').value = code;
  $('addItem').disabled = list.childElementCount >= 20;
  return row;
}

function editorDraft() {
  const id = editorMode === 'edit' ? $('requestId').value : $('requestId').value.trim();
  if (!id) throw new Error('Укажите номер заявки.');
  const items = Object.create(null);
  for (const row of $('itemFields').children) {
    const code = row.querySelector('select').value, qty = row.querySelector('input').valueAsNumber;
    if (!code) throw new Error('Выберите материал для каждой позиции.');
    if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('Количество должно быть положительным целым числом.');
    if (Object.hasOwn(items, code)) throw new Error(`Позиция ${code} добавлена дважды.`);
    items[code] = qty;
  }
  const departure = $('departureAt').value;
  const date = departure ? new Date(departure) : null;
  if (date && !Number.isFinite(date.getTime())) throw new Error('Проверьте дату выезда.');
  const prepMinutes = departure ? $('prepMinutes').valueAsNumber : undefined;
  if (departure && !Number.isInteger(prepMinutes)) throw new Error('Укажите целое время сборки в минутах.');
  return { id, title: $('requestName').value.trim(), priority: Number($('requestPriority').value), items,
    departureAt: date?.toISOString(), prepMinutes };
}

function previewDraft() {
  $('editorMessage').hidden = true;
  $('prepMinutes').disabled = !$('departureAt').value;
  validDraft = false;
  try {
    const draft = editorDraft();
    const projected = C.upsert(state, draft, editorMode);
    const result = projected.requests.find(row => row.id === draft.id);
    const deadline = draft.departureAt ? ` Материалы нужны к ${dateTime.format(D.prepCutoff(draft))}.` : '';
    const target = result.status === 'waiting' ? `Ожидание · не хватает ${Object.entries(result.deficit).map(([c,n])=>`${c} × ${n}`).join(', ')}.` : 'Полный комплект доступен.';
    $('draftPreview').textContent = target + deadline;
    $('draftPreview').classList.toggle('warning', result.status === 'waiting');
    validDraft = true;
  } catch (error) {
    $('draftPreview').textContent = error.message;
    $('draftPreview').classList.add('warning');
  }
  setControls();
}

function openEditor(row, draft = row) {
  if (!canCancel() || busy || stale || !state || !Object.keys(state.stock).length) return;
  if ($('modal').open) $('modal').close();
  editorMode = row ? 'edit' : 'create';
  $('editorTitle').textContent = row ? `Заявка ${row.id}` : 'Новая заявка';
  $('requestId').value = draft?.id || '';
  $('requestId').readOnly = Boolean(row);
  $('requestName').value = draft?.title || '';
  $('requestPriority').value = String(draft?.priority || 2);
  const at = draft?.departureAt ? new Date(draft.departureAt) : null;
  $('departureAt').value = at ? new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0,16) : '';
  $('prepMinutes').value = draft?.prepMinutes ?? 30;
  $('requestTemplate').innerHTML = '<option value="">Выбрать комплект</option>' + templates.map((template, i) => {
    return Object.keys(template.items).every(code => Object.hasOwn(state.stock, code)) ? `<option value="${i}">${template.label}</option>` : '';
  }).join('');
  $('itemFields').textContent = '';
  if (draft && Object.keys(draft.items).length) for (const [code, amount] of Object.entries(draft.items)) appendItem(code, amount);
  else appendItem();
  previewDraft();
  $('editor').showModal();
  $(row ? 'requestName' : 'requestId').focus();
}

$('newRequest').onclick = () => openEditor();
$('closeEditor').onclick = () => $('editor').close();
$('editor').addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('addItem').onclick = () => { appendItem()?.querySelector('select').focus(); previewDraft(); };
$('itemFields').onclick = event => {
  const button = event.target.closest('[data-remove-item]');
  if (!button) return;
  button.closest('.edit-item').remove();
  if (!$('itemFields').childElementCount) appendItem();
  $('addItem').disabled = false;
  previewDraft();
};
$('requestTemplate').addEventListener('change', () => {
  if ($('requestTemplate').value === '') return;
  $('itemFields').textContent = '';
  for (const [code, amount] of Object.entries(templates[Number($('requestTemplate').value)].items)) appendItem(code, amount);
  $('requestTemplate').value = '';
  previewDraft();
});
$('requestEditor').addEventListener('input', previewDraft);
$('requestEditor').addEventListener('submit', event => {
  event.preventDefault();
  if (!validDraft || stale || busy) return;
  const draft = editorDraft();
  write('/api/requests/save', { mode: editorMode, draft }, `Заявка ${draft.id} сохранена.`);
});

function canSyncNow() {
  return ['overview', 'audit', 'stock'].includes(tab) && !$('modal').open && !$('editor').open && !$('notice').classList.contains('error');
}
async function pollWorkspace() {
  if (!session?.user || !state || busy || polling || document.hidden) return;
  const known = version;
  polling = true;
  try {
    const remote = await api('/api/version');
    if (busy || !session?.user || version !== known || remote.version <= known) return;
    $('serverUpdate').hidden = false;
    if (stale || !canSyncNow()) return;
    const next = await api('/api/workspace');
    if (!busy && session?.user && version === known && canSyncNow() && next.version > known) {
      pendingMutation = null;
      applySnapshot(next, filename !== next.filename);
    }
  } catch (error) {
    if (error.status === 401) reportError(error);
  } finally { polling = false; }
}

switchTab('overview');
openWorkspace();
setInterval(pollWorkspace, 8_000);
setInterval(() => {
  if (state && tab === 'overview' && !document.hidden && !document.activeElement?.closest('#riskList')) {
    renderRisk();
    window.ReserveCharts.updateTimeline();
  }
}, 15_000);

