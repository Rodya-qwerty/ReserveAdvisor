'use strict';

window.ReserveAssistantUI = (() => {
  const labels = {
    shift: 'С чего начать смену?', trace: 'Куда ушёл материал?', budget: 'Какой план подходит по бюджету?',
    draft: 'Сделать черновик заявки', handoff: 'Подготовить сводку смены', audit: 'Проверить файл перед импортом',
    whatif: 'Что изменится после переноса?', explain: 'Почему предложен этот вариант?'
  };
  const placeholders = {
    draft: 'Бригада 2, завтра в 10:00, два CORD и один ONT', explain: 'Почему R102 ждёт комплект?',
    trace: 'Куда ушёл CORD?', whatif: 'Что если перенести R102 на завтра в 10:00?'
  };
  let intent = '', waiting = false, modelChecked = false, askSeq = 0, quoteContext = null, lastRequest = '';
  const messages = $('aiMessages');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  function chooseOptions() {
    return '<option value="">Выберите заявку или укажите номер в вопросе</option>' + state.requests.map(request =>
      `<option value="${esc(request.id)}">${esc(request.id + (request.title ? ' · ' + request.title : ''))}</option>`).join('');
  }

  function offerRow(offer = {}) {
    const row = document.createElement('fieldset');
    row.className = 'ai-offer';
    row.innerHTML = '<div class="ai-offer-top"><input aria-label="Название поставки" data-quote="name" placeholder="Название поставки"><button class="quiet" type="button" aria-label="Удалить предложение">×</button></div>' +
      '<div class="ai-form-grid"><label>Цена, ₽<input inputmode="decimal" data-quote="price" placeholder="1200"></label><label>Через, мин<input type="number" min="0" max="10080" data-quote="eta" placeholder="20"></label></div>' +
      '<label>Материалы<input data-quote="items" placeholder="CORD=2, ONT=2"></label>';
    row.querySelector('[data-quote=name]').value = offer.name || '';
    row.querySelector('[data-quote=price]').value = offer.price ?? '';
    row.querySelector('[data-quote=eta]').value = offer.eta ?? '';
    row.querySelector('[data-quote=items]').value = offer.items || '';
    row.querySelector('button').onclick = () => {
      row.remove();
      if (!$('aiOffers').childElementCount) addOffer();
      $('aiAddOffer').disabled = false;
    };
    return row;
  }

  function addOffer(offer) {
    if ($('aiOffers').childElementCount >= 8) return;
    $('aiOffers').appendChild(offerRow(offer));
    $('aiAddOffer').disabled = $('aiOffers').childElementCount >= 8;
  }

  function choose(next, id = '') {
    intent = next;
    for (const button of $('aiPresets').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.intent === intent));
    $('aiQuestion').placeholder = placeholders[intent] || 'Например, почему R102 ждёт комплект?';
    const fields = $('aiFields');
    fields.innerHTML = '';
    if (!state) return;
    if (['whatif', 'explain'].includes(intent)) {
      fields.innerHTML = `<label>Заявка<select id="aiRequest">${chooseOptions()}</select></label>` +
        (intent === 'whatif' ? '<label>Новое время выезда<input id="aiDate" type="datetime-local"></label>' : '');
      if (id) $('aiRequest').value = id;
    } else if (intent === 'trace') {
      fields.innerHTML = '<label>Материал<select id="aiCode"><option value="">Выберите материал или напишите код</option>' +
        Object.keys(state.stock).map(code => `<option value="${esc(code)}">${esc(code)}</option>`).join('') + '</select></label>';
    } else if (intent === 'audit') {
      fields.innerHTML = '<label>Набор заявок<input id="aiFile" type="file" accept=".json,application/json"></label>';
    } else if (intent === 'budget') {
      const hasDemoCodes = ['CORD','ONT','ADAPTER'].every(code => Object.hasOwn(state.stock,code));
      fields.innerHTML = '<label>Бюджет, ₽<input id="aiBudget" inputmode="decimal" placeholder="2000"></label>' +
        '<div id="aiOffers" class="ai-offers"></div><div class="ai-form-actions"><button id="aiAddOffer" class="secondary compact" type="button">＋ Предложение</button>' +
        (hasDemoCodes ? '<button id="aiSample" class="quiet compact" type="button">Заполнить пример</button>' : '') + '</div>';
      $('aiAddOffer').onclick = () => addOffer();
      if (hasDemoCodes) $('aiSample').onclick = () => {
        $('aiBudget').value = '2000';
        $('aiOffers').textContent = '';
        addOffer({ name: 'Перемещение со склада', price: '300', eta: '54', items: 'CORD=2, ONT=2' });
        addOffer({ name: 'Экспресс-закупка', price: '1150,40', eta: '15', items: 'CORD=2, ONT=2' });
      };
      addOffer();
    }
  }

  function clear() {
    askSeq++;
    waiting = false;
    modelChecked = false;
    quoteContext = null;
    lastRequest = '';
    $('aiSubmit').disabled = false;
    $('aiQuestion').value = '';
    choose('');
    messages.innerHTML = '<div class="ai-empty"><span aria-hidden="true">✦</span><p>Задайте вопрос или выберите сценарий.</p></div>';
  }

  async function refresh() {
    if (tab !== 'assistant' || !state) return;
    $('aiRevision').textContent = `Версия ${version}`;
    if (modelChecked) return;
    modelChecked = true;
    try {
      const mode = await api('/api/assistant/status');
      $('aiMode').textContent = mode.generative ? `${mode.provider === 'ollama' ? 'Ollama' : 'OpenAI'} · ${mode.model}` : 'Локальные сценарии';
    } catch { modelChecked = false; $('aiMode').textContent = 'Статус подключения неизвестен'; }
  }

  function addMessage(kind) {
    messages.querySelector('.ai-empty')?.remove();
    const element = document.createElement('article');
    element.className = `ai-message ${kind}`;
    messages.appendChild(element);
    while (messages.childElementCount > 12) messages.firstElementChild.remove();
    return element;
  }

  function node(tag, text, className = '') {
    const item = document.createElement(tag);
    item.className = className;
    item.textContent = text;
    return item;
  }

  function actionButton(parent, label, handler) {
    const button = node('button', label, 'secondary compact');
    button.type = 'button';
    button.onclick = handler;
    parent.appendChild(button);
  }

  function showResult(output, result) {
    output.append(node('p', result.generated ? 'Ассистент · AI' : 'Ассистент · расчёт', 'ai-origin'));
    output.append(node('h3', result.title), node('p', result.summary, 'ai-summary'));
    if (result.explanation) output.append(node('p', result.explanation, 'ai-explanation'));
    const list = node('div', '', 'ai-rows');
    for (const row of result.rows) {
      const item = node('div', '', `ai-row ${row.level || ''}`);
      item.append(node('strong', row.title));
      if (row.meta) item.append(node('small', row.meta));
      if (row.detail) item.append(node('p', row.detail));
      if (row.at) item.append(node('time', dateTime.format(new Date(row.at))));
      if (row.id && state.requests.some(request => request.id === row.id)) actionButton(item, 'Открыть заявку →', () => {
        const index = state.requests.findIndex(request => request.id === row.id);
        if (index >= 0) showDetail(index);
      });
      list.appendChild(item);
    }
    if (list.childElementCount) output.appendChild(list);
    for (const note of result.notes || []) output.append(node('p', note, 'hint'));
    const actions = node('div', '', 'ai-result-actions');
    if (result.draft) {
      if (canCancel()) actionButton(actions, 'Проверить в редакторе →', () => {
        if (result.version !== version) { notify('Версия набора изменилась. Повторите создание черновика.', true); return; }
        switchTab('requests');
        openEditor(null, result.draft);
      });
      actionButton(actions, 'Скачать черновик', () => downloadJson({ ...result.draft, workspaceVersion: result.version }, 'request-draft.json'));
    }
    if (result.handoff) actionButton(actions, 'Скачать сводку', () => downloadJson({ ...result.handoff, workspaceVersion: result.version }, 'shift-handoff.json'));
    if (result.plan) actionButton(actions, 'Скачать расчёт', () => downloadJson({ ...result.plan, workspaceVersion: result.version }, 'budget-plan.json'));
    if (result.advisor) actionButton(actions, 'Открыть сравнение →', () => {
      const index = state.requests.findIndex(request => request.id === result.advisor && request.status === 'waiting');
      if (index < 0) { notify('Состояние заявки изменилось.', true); return; }
      switchTab('advisor');
      $('supplyRequest').value = String(index);
      renderSupplyInputs();
      $('supply').scrollIntoView({ block: 'start' });
    });
    if (actions.childElementCount) output.appendChild(actions);
    output.append(node('small', `Снимок версии ${result.version}`, 'ai-footnote'));
  }

  function parseItems(value) {
    const result = Object.create(null);
    for (const entry of value.split(/[,;\n]+/).filter(item => item.trim())) {
      const match = /^(.+?)\s*=\s*(\d+)$/.exec(entry.trim());
      if (!match) throw new Error('Введите материалы в формате CORD=2, ONT=2.');
      const code = match[1].trim();
      if (Object.hasOwn(result, code)) throw new Error(`Материал ${code} повторяется в предложении.`);
      result[code] = Number(match[2]);
    }
    return result;
  }

  async function parameters() {
    const params = { timeZone: zone, contextRequestId: lastRequest };
    const seedId = $('aiRequest')?.value || lastRequest;
    if ($('aiRequest')?.value) params.requestId = $('aiRequest').value;
    if ($('aiDate')?.value) params.departureAt = new Date($('aiDate').value).toISOString();
    if ($('aiCode')?.value) params.code = $('aiCode').value;
    if (quoteContext?.id === seedId && quoteContext.version === version && ['explain', 'whatif'].includes(intent)) Object.assign(params, quoteContext.data);
    if (intent === 'budget') {
      if ($('aiBudget').value.trim()) params.budgetRubles = $('aiBudget').value;
      params.offers = [...$('aiOffers').children].map(row => {
        const value = field => row.querySelector(`[data-quote=${field}]`).value;
        return { name: value('name'), costRubles: value('price'), etaMinutes: value('eta') === '' ? null : Number(value('eta')), items: parseItems(value('items')) };
      }).filter(offer => offer.name.trim() || offer.costRubles.trim() || offer.etaMinutes !== null || Object.keys(offer.items).length);
    }
    if (intent === 'audit') {
      const file = $('aiFile').files[0];
      if (!file) throw new Error('Выберите JSON-файл для проверки.');
      if (file.size > 2_000_000) throw new Error('Файл должен быть меньше 2 МБ.');
      try { params.data = JSON.parse(await file.text()); } catch { throw new Error('Файл содержит некорректный JSON.'); }
    }
    return params;
  }

  async function submit() {
    if (waiting || !state) return;
    const question = $('aiQuestion').value.trim();
    if (!question && !intent) { $('aiQuestion').focus(); return; }
    const chosen = intent;
    const seq = ++askSeq;
    waiting = true;
    $('aiSubmit').disabled = true;
    const human = addMessage('human');
    human.append(node('p', question || labels[chosen]));
    $('aiQuestion').value = '';
    const answer = addMessage('answer');
    answer.setAttribute('aria-busy','true');
    answer.append(node('p', 'Проверяю данные…', 'ai-loading'));
    try {
      const params = await parameters();
      const result = await api('/api/assistant', { version, intent: chosen, question, params });
      if (seq !== askSeq) return;
      answer.textContent = '';
      showResult(answer, result);
      if (result.targetId) lastRequest = result.targetId;
      if (!chosen && ['budget', 'audit'].includes(result.intent)) choose(result.intent, params.requestId);
    } catch (error) {
      if (seq !== askSeq) return;
      answer.textContent = '';
      if (error.status === 401) reportError(error);
      else answer.append(node('p', error.message, 'ai-error'));
      if (error.status === 409) $('serverUpdate').hidden = false;
    } finally {
      if (seq === askSeq) {
        waiting = false;
        answer.removeAttribute('aria-busy');
        $('aiSubmit').disabled = false;
        messages.scrollTop = messages.scrollHeight;
      }
    }
  }

  function open(next, id, auto = false, context = null) {
    if ($('modal').open) $('modal').close();
    if (context) quoteContext = { id, version, data: context };
    switchTab('assistant');
    choose(next, id);
    $('aiQuestion').value = '';
    if (auto) submit();
    else $('aiQuestion').focus();
  }

  $('aiPresets').addEventListener('click', event => {
    const pressed = event.target.closest('[data-intent]');
    if (!pressed) return;
    const previous = $('aiRequest')?.value || '';
    choose(intent === pressed.dataset.intent ? '' : pressed.dataset.intent, previous);
    if (['handoff', 'shift'].includes(intent)) submit();
    else if (intent === 'draft' || !intent) $('aiQuestion').focus();
  });
  $('aiForm').addEventListener('submit', event => { event.preventDefault(); submit(); });
  $('aiReset').onclick = () => { clear(); refresh(); };
  return { refresh, open, clear };
})();
