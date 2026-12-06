'use strict';

window.ReserveForecast = (() => {
  const $ = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const format = new Intl.NumberFormat('ru-RU');
  const dayLabel = day => day.slice(8, 10) + '.' + day.slice(5, 7);
  let data = null, revision = null, loadedRevision = null, horizon = 7, requestNumber = 0;

  function drawChart(material) {
    const days = Number($('historyWindow').value);
    const cutoff = days && data.dates.length ? Date.parse(data.dates.at(-1)) - (days - 1) * 86400000 : -Infinity;
    const points = data.dates.map((date, i) => ({date, quantity:material.values[i], future:false}))
      .filter(p => Date.parse(p.date) >= cutoff);
    const historyCount = points.length;
    points.push(...(material.forecasts || []).map(p => ({...p, future:true})));
    if (!points.length) {
      $('curve').innerHTML = '<div class="empty">Для графика нужны даты. Загрузите учебный пример или укажите даты выездов.</div>';
      $('chartReadout').textContent = 'В текущем наборе нет наблюдений по датам.';
      return;
    }
    const W = Math.max(360, Math.round($('curve').clientWidth || 960)), H = 350, L = 65, R = 28, T = 34, B = 53;
    const first = Date.parse(points[0].date), last = Date.parse(points.at(-1).date);
    const max = Math.max(1, ...points.map(p => Math.max(p.quantity, p.upper || 0))) * 1.1;
    const unit = 10 ** Math.floor(Math.log10(max / 4));
    const tick = Math.ceil(max / 4 / unit) * unit, ceiling = tick * 4;
    const x = p => L + (Date.parse(p.date) - first) / (last - first || 1) * (W-L-R);
    const y = n => H-B - n / ceiling * (H-T-B);
    const line = (rows, key='quantity') => rows.map((p,i) => `${i?'L':'M'}${x(p).toFixed(2)},${y(p[key]).toFixed(2)}`).join(' ');
    const history = points.slice(0,historyCount), future = points.slice(historyCount);
    const boundary = history.length ? x(history.at(-1)) : L;
    const ticks = [...new Set([0,.25,.5,.75,1].map(f => Math.round(f*(points.length-1))))];
    const band = future.length ? line(future,'upper') + ' ' + line([...future].reverse(),'lower').replace(/^M/,'L') + ' Z' : '';
    const chartDescription = `${material.code}: ${data.source==='history'?'расход':'план заявок'} и прогноз. Ось X — даты UTC, ось Y — количество материалов.`;
    $('curve').innerHTML = `<svg class="xy-chart" viewBox="0 0 ${W} ${H}" role="group" aria-label="${escape(chartDescription)}">
      ${future.length?`<rect class="future-zone" x="${boundary}" y="${T}" width="${W-R-boundary}" height="${H-T-B}"/>`:''}
      ${Array.from({length:5},(_,i)=>`<line class="xy-grid" x1="${L}" x2="${W-R}" y1="${y(i*tick)}" y2="${y(i*tick)}"/><text class="xy-tick" text-anchor="end" x="${L-12}" y="${y(i*tick)+4}">${format.format(i*tick)}</text>`).join('')}
      ${ticks.map(i=>`<text class="xy-tick" text-anchor="${i===0?'start':i===points.length-1?'end':'middle'}" x="${x(points[i])}" y="${H-29}">${dayLabel(points[i].date)}</text>`).join('')}
      <text class="xy-axis-label" x="${L}" y="16">Y · Количество, шт.</text><text class="xy-axis-label" text-anchor="end" x="${W-R}" y="${H-7}">X · Дата (UTC)</text>
      ${history.length?`<path class="xy-area" d="${line(history)} L${boundary},${H-B} L${L},${H-B} Z"/><path class="xy-actual" pathLength="1" d="${line(history)}"/>`:''}
      ${future.length?`<path class="xy-interval" d="${band}"/><path class="xy-forecast" d="${line(history.length?[history.at(-1),...future]:future)}"/><text class="forecast-label" text-anchor="end" x="${W-R}" y="${T-8}">ПРОГНОЗ →</text>`:''}
      <line class="xy-crosshair" y1="${T}" y2="${H-B}" visibility="hidden"/>
      ${points.map((p,i)=>`<circle class="xy-point ${p.future?'future-point':''}" cx="${x(p)}" cy="${y(p.quantity)}" r="3" tabindex="0" role="img" aria-label="${p.date}: ${p.future?'прогноз':'данные'}, ${format.format(p.quantity)} шт." data-point="${i}"><title>${p.date} · ${format.format(p.quantity)} шт.</title></circle>`).join('')}
    </svg>`;
    const chart = $('curve').firstElementChild, crosshair = chart.querySelector('.xy-crosshair');
    const circles = [...chart.querySelectorAll('[data-point]')];
    function select(index) {
      const p = points[index];
      crosshair.setAttribute('visibility','visible');
      crosshair.setAttribute('x1',x(p)); crosshair.setAttribute('x2',x(p));
      $('chartReadout').textContent = p.future ? `${p.date} · Прогноз ${format.format(p.quantity)} шт. · Диапазон ${format.format(p.lower)}–${format.format(p.upper)} · Известные заявки ${format.format(p.planned)} · Докупить ${format.format(p.buy)} шт.` : `${p.date} · ${data.source==='history'?'Расход':'План заявок'} ${format.format(p.quantity)} шт.`;
    }
    circles.forEach((point,i) => {
      point.addEventListener('focus',()=>select(i));
      point.addEventListener('pointerenter',()=>select(i));
      point.addEventListener('keydown',event=>{
        const index = event.key==='Home'?0:event.key==='End'?points.length-1:event.key==='ArrowLeft'?Math.max(0,i-1):event.key==='ArrowRight'?Math.min(points.length-1,i+1):null;
        if (index!==null) {event.preventDefault(); circles[index].focus();}
      });
    });
    chart.addEventListener('pointermove',event=>{
      const bounds = chart.getBoundingClientRect();
      const position = (event.clientX-bounds.left) / bounds.width * W;
      let index=0;
      points.forEach((p,i)=>{if(Math.abs(x(p)-position)<Math.abs(x(points[index])-position))index=i;});
      select(index);
    });
    $('chartReadout').textContent = 'Наведите на график для значений. С клавиатуры: Tab, затем стрелки ← →, Home и End.';
  }

  function render() {
    if (!data || loadedRevision!==revision || data.horizon!==horizon) return;
    const m = data.materials.find(row=>row.code===$('sku').value);
    $('datasetBadge').textContent = data.dataset?.synthetic ? 'Вымышленные данные' : 'Данные текущего набора';
    $('datasetBadge').classList.toggle('synthetic', Boolean(data.dataset?.synthetic));
    $('datasetTitle').textContent = data.dataset?.name || (data.source==='history'?'История расхода':'План заявок');
    $('datasetInfo').textContent = data.dates.length ? `${data.dates[0]} — ${data.dates.at(-1)} · ${data.dates.length} наблюдений · ${data.materials.length} материалов` : 'Добавьте историю расхода или загрузите учебный пример.';
    $('chartTitle').textContent = m ? `${m.code} · ${data.source==='history'?'Расход':'План заявок'} и прогноз` : 'Расход и прогноз';
    $('chartSubtitle').textContent = `Прогноз на ${horizon} дней после последней даты набора. Пропущенные даты не считаются нулевым расходом.`;
    $('forecastCsv').disabled = !m?.forecasts?.length;
    if (!m) {
      for(const id of ['curve','forecastMetrics','forecastTable','forecastAdvice','forecastMethod']) $(id).textContent='';
      $('curve').innerHTML='<div class="empty">В наборе нет материалов.</div>';
      $('forecastStatus').textContent='Нет данных';
      return;
    }
    drawChart(m);
    const ready = Boolean(m.forecasts?.length);
    const metrics=[['Средний расход в день',m.dailyMean,'По всему периоду'],['Прогноз за период',m.totalForecast,`${horizon} дней вперёд`],['Свободно на складе',m.free,'После текущих резервов'],['Рекомендуем докупить',m.totalBuy,'С учётом известных заявок']];
    $('forecastMetrics').innerHTML=metrics.map(([label,n,hint])=>`<div class="forecast-metric"><span>${label}</span><strong>${n===undefined?'—':format.format(n)}<small> шт.</small></strong><small>${hint}</small></div>`).join('');
    $('forecastStatus').textContent=ready?`${m.method==='trend-weekday'?'Тренд + день недели':'Линейный тренд'} · ${m.forecasts.length} дней`:'Для прогноза нужны минимум 3 даты';
    $('forecastTable').innerHTML=ready?`<div class="tablewrap"><table><thead><tr><th>Дата (UTC)</th><th>Прогноз</th><th>Заявки</th><th>В резерве</th><th>Потребность</th><th>Докупить</th></tr></thead><tbody>${m.forecasts.map(p=>`<tr><td>${p.date}</td><td>${format.format(p.quantity)}</td><td>${format.format(p.planned)}</td><td class="muted-cell">${format.format(p.reserved)}</td><td>${format.format(p.required)}</td><td><span class="${p.buy?'purchase-needed':'purchase-ok'}">${format.format(p.buy)} шт.</span></td></tr>`).join('')}</tbody><tfoot><tr><th>Итого</th><td>${format.format(m.totalForecast)}</td><td colspan="3">Потребность: ${format.format(m.totalRequired)}</td><td>${format.format(m.totalBuy)} шт.*</td></tr></tfoot></table></div><p class="model-note">* Закупка включает ${format.format(m.backlogBuy)} шт. для очереди без даты и до начала прогноза; эта очередь учтена один раз.</p>`:'<div class="empty">Недостаточно наблюдений для прогноза.</div>';
    $('forecastAdvice').innerHTML=ready?`<div class="purchase-total">${format.format(m.totalBuy)} <span>шт.</span></div><h2>${m.totalBuy?'Запланируйте пополнение':'Запаса достаточно'}</h2><p>Материал ${escape(m.code)} · ${m.forecasts[0].date} — ${m.forecasts.at(-1).date}</p><div class="insight-line"><span>Потребность по дням</span><strong>${format.format(m.totalRequired)} шт.</strong></div><div class="insight-line"><span>Свободный остаток</span><strong>${format.format(m.free)} шт.</strong></div><div class="insight-line"><span>Очередь до прогноза</span><strong>${format.format(m.backlog)} шт.</strong></div>`:'<h2>Начните с данных</h2><p>Загрузите пример или добавьте даты в текущий набор.</p>';
    $('forecastMethod').textContent=ready?`Потребность дня — максимум прогноза и известных заявок. Резервы покрывают свою часть; свободный запас расходуется один раз. ${m.validation?`MAE на последних ${m.validation.days} днях: ${m.validation.mae} шт.; эти дни исключены из обучения проверочной модели.`:'Для проверки ошибки на отложенных данных нужны минимум 35 наблюдений.'}`:'';
  }

  function overview() {
    $('historyCsv').href='/api/materials.csv?version='+revision;
    $('scope').textContent=`${data.source==='history'?'История расхода':'План выездов'} · ${data.dates.length} дат · UTC · Без даты: ${data.missing} заявок`;
    $('daily').className='history-grid';
    $('daily').replaceChildren();
    data.materials.forEach(m=>{
      const card=document.createElement('button');
      card.type='button'; card.className='history-tile';
      const values=m.values.slice(-60), max=Math.max(1,...values);
      const path=values.map((v,i)=>`${i?'L':'M'}${i/Math.max(1,values.length-1)*240},${40-v/max*36}`).join(' ');
      card.innerHTML=`<span>${escape(m.code)}</span><strong>${format.format(m.values.reduce((s,v)=>s+v,0))} <small>шт. за период</small></strong><svg viewBox="0 0 240 44" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2"/></svg><span class="history-tile-link">Открыть прогноз ↗</span>`;
      card.onclick=()=>{$('sku').value=m.code; switchTab('forecast');};
      $('daily').append(card);
    });
  }

  async function load(nextRevision) {
    revision=nextRevision;
    const ticket=++requestNumber;
    $('curve').setAttribute('aria-busy','true');
    $('forecastStatus').textContent='Обновляем прогноз…';
    $('forecastCsv').disabled=true;
    try {
      const next=await api(`/api/analytics?version=${revision}&horizon=${horizon}`);
      if(ticket!==requestNumber)return;
      const selected=$('sku').value;
      data=next;
      loadedRevision=nextRevision;
      $('sku').replaceChildren(...data.materials.map(m=>new Option(m.code,m.code)));
      if(data.materials.some(m=>m.code===selected))$('sku').value=selected;
      $('sku').disabled=!data.materials.length;
      overview(); render();
    } catch(error) {
      if(ticket!==requestNumber)return;
      data=null;
      for(const id of ['forecastMetrics','forecastTable','forecastAdvice','forecastMethod','daily'])$(id).textContent='';
      $('curve').innerHTML='<div class="empty">Не удалось обновить прогноз. Нажмите «Обновить».</div>';
      $('forecastStatus').textContent=error.message;
      $('scope').textContent=error.message;
      $('chartReadout').textContent='Данные прогноза недоступны.';
    } finally {if(ticket===requestNumber)$('curve').setAttribute('aria-busy','false');}
  }

  $('sku').onchange=render;
  $('historyWindow').onchange=render;
  let resizeTimer;
  window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(render,100);});
  $('forecastHorizon').addEventListener('click',event=>{
    const button=event.target.closest('[data-days]');
    if(!button)return;
    horizon=Number(button.dataset.days);
    for(const control of $('forecastHorizon').children){const selected=control===button;control.classList.toggle('selected',selected);control.setAttribute('aria-pressed',String(selected));}
    if(revision!==null)load(revision);
  });
  $('forecastCsv').onclick=()=>{
    if(!data || loadedRevision!==revision || data.horizon!==horizon)return;
    const m=data.materials.find(row=>row.code===$('sku').value);
    if(!m?.forecasts?.length)return;
    const csvCell=value=>{let text=String(value);if(/^[\s]*[=+\-@]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    const rows=[['material','date_utc','forecast_units','lower','upper','planned','reserved','required','buy','remaining','backlog_buy','workspace_version'],...m.forecasts.map((p,i)=>[m.code,p.date,p.quantity,p.lower,p.upper,p.planned,p.reserved,p.required,p.buy,p.remaining,i===0?m.backlogBuy:0,revision])];
    const blob=new Blob(['\ufeff'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob), link=document.createElement('a');
    link.href=url;link.download=`forecast-${m.code.replace(/[^\w-]/g,'_')}-${horizon}d.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return {load,refresh:render};
})();

function loadTrends(revision) {return window.ReserveForecast.load(revision);}
