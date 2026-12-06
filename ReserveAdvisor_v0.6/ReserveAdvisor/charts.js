'use strict';

window.ReserveCharts = (() => {
  let latest, hours = 8;
  const format = new Intl.NumberFormat('ru-RU');
  const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const byId = id => document.getElementById(id);
  function timeline(state) {
    const queue = window.ReserveDispatch.queue(state.requests, Date.now());
    const span = hours * 60;
    const buckets = Array.from({ length: 5 }, () => ({ ready: 0, waiting: 0 }));
    for (const entry of queue) {
      if (entry.cutoff === null || entry.minutes > span) continue;
      const index = entry.level === 'late' ? 0 : Math.max(1, Math.ceil(entry.minutes / (span / 4)));
      buckets[index][entry.request.status === 'waiting' ? 'waiting' : 'ready']++;
    }
    const count = buckets.reduce((total, row) => total + row.waiting + row.ready, 0);
    const max = Math.max(2, ...buckets.map(row => row.waiting + row.ready));
    const labels = ['Просрочка', ...[1,2,3,4].map(number => `${(number-1) * hours/4}–${number * hours/4} ч`)];
    const stamp = JSON.stringify([hours,buckets]);
    if (byId('departureChart').dataset.stamp === stamp && byId('departureChart').firstElementChild) return;
    byId('departureChart').dataset.stamp = stamp;
    const accessible = labels.map((name, i) => `${name}: ${buckets[i].ready} с резервом, ${buckets[i].waiting} в ожидании`).join('. ');
    byId('departureChart').innerHTML = `<figure class="ready-chart" aria-label="${escape(accessible)}"><div class="chart-bars" aria-hidden="true">${buckets.map((bucket,i) => {
      const total = bucket.ready + bucket.waiting;
      return `<div class="chart-col" title="${escape(labels[i] + ' · ' + total)}"><div class="chart-column-content"><div class="chart-stack" style="--bar-height:${total / max * 100}%"><span class="chart-count">${total || ''}</span><i class="bar-risk" style="flex:${bucket.waiting}"></i><i class="bar-ready" style="flex:${bucket.ready}"></i></div></div><small>${labels[i]}</small></div>`;
    }).join('')}</div><figcaption class="chart-caption"><span><i></i>С полным резервом</span><span><i></i>Ожидают</span><strong>${count} в интервале</strong></figcaption></figure>`;
  }
  function deficits(advice) {
    const items = Object.entries(advice.needed).map(([code, amount]) => [code, BigInt(amount)]).sort((a,b) => a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1);
    const top = items.slice(0, 4);
    if (!top.length) {
      byId('deficitChart').innerHTML = '<div class="chart-empty"><span aria-hidden="true">✓</span><p>Свободного запаса достаточно</p></div>';
      return;
    }
    const max = top[0][1];
    byId('deficitChart').innerHTML = `<div class="material-chart">${top.map(([code, amount]) => `<div><div class="material-label"><strong>${escape(code)}</strong><b>${format.format(amount)} ед.</b></div><div class="material-track" aria-hidden="true"><i style="--bar-width:${Number(amount * 1000n / max) / 10}%"></i></div></div>`).join('')}</div>${items.length > 4 ? `<p class="hint">Первые 4 из ${items.length} позиций</p>` : ''}`;
  }
  byId('chartRange').addEventListener('click', event => {
    const button = event.target.closest('[data-hours]');
    if (!button || !latest) return;
    hours = Number(button.dataset.hours);
    for (const control of byId('chartRange').children) {
      const selected = control === button;
      control.classList.toggle('selected', selected);
      control.setAttribute('aria-pressed', String(selected));
    }
    timeline(latest);
  });
  return { render: (state, advice) => { latest = state; timeline(state); deficits(advice); }, updateTimeline: () => { if (latest) timeline(latest); } };
})();
