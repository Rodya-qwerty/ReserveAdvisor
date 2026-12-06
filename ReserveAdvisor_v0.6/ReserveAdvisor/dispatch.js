/* Deadline calculations are shared by the board, editor and supply advisor. */
(function (root) {
'use strict';
const MINUTE = 60_000;
const prepCutoff = request => request.departureAt ? Date.parse(request.departureAt) - request.prepMinutes * MINUTE : null;

function readiness(request, now) {
  const departure = request.departureAt ? Date.parse(request.departureAt) : null;
  const cutoff = request.warehouseStage === 'picked' ? departure : prepCutoff(request);
  if (request.status === 'cancelled' || request.warehouseStage === 'issued') return { level: 'done', cutoff };
  if (cutoff === null) return { level: 'unscheduled', cutoff };
  const minutes = Math.ceil((cutoff - now) / MINUTE);
  const level = now >= cutoff ? 'late' : minutes <= 90 ? 'urgent' : 'planned';
  return { level, cutoff, minutes };
}

function queue(requests, now) {
  return requests.filter(row => row.status !== 'cancelled' && row.warehouseStage !== 'issued')
    .map(row => ({ request: row, ...readiness(row, now) }))
    .sort((a, b) => (a.cutoff ?? Infinity) - (b.cutoff ?? Infinity) || a.request.priority - b.request.priority ||
      (a.request.id < b.request.id ? -1 : 1));
}

function scheduleDemo(data, now) {
  const starts = { R101: [180, 'Бригада 01 · Центр'], R102: [72, 'Бригада 02 · Восток'],
    R103: [260, 'Бригада 03 · Север'], R104: [330, 'Бригада 04 · Запад'] };
  return { stock: data.stock, requests: data.requests.map(row => {
    const example = starts[row.id];
    if (!example) return row;
    const [offset, title] = example;
    return { ...row, title, prepMinutes: 30, departureAt: new Date(Math.floor(now / MINUTE) * MINUTE + offset * MINUTE).toISOString() };
  }) };
}

const api = { readiness, queue, prepCutoff, scheduleDemo };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.ReserveDispatch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
