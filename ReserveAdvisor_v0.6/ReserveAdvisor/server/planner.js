'use strict';

const core = require('../core');
const dispatch = require('../dispatch');

function kopecks(value, label = 'Цена') {
  const text = String(value ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) throw new Error(`${label} укажите в рублях с точностью до копейки.`);
  const [rubles, cents = ''] = text.split('.');
  return Number(rubles) * 100 + Number(cents.padEnd(2, '0'));
}

function validateOffers(state, input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) throw new Error('Для расчёта добавьте от 1 до 8 предложений.');
  const names = new Set();
  return input.map((item, index) => {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!name || name.length > 80 || names.has(name)) throw new Error('У каждого предложения должно быть своё название до 80 символов.');
    names.add(name);
    const eta = item.etaMinutes;
    if (!Number.isInteger(eta) || eta < 0 || eta > 10080) throw new Error(`${name}: укажите время в целых минутах от 0 до 10 080.`);
    if (!item.items || typeof item.items !== 'object' || Array.isArray(item.items)) throw new Error(`${name}: добавьте состав поставки.`);
    const entries = Object.entries(item.items);
    if (!entries.length || entries.length > 20) throw new Error(`${name}: ожидается 1–20 позиций.`);
    for (const [code, amount] of entries) {
      if (!Object.hasOwn(state.stock, code) || !Number.isSafeInteger(amount) || amount < 1) throw new Error(`${name}: проверьте код ${code} и количество.`);
    }
    return { index, name, eta, items: item.items, cost: kopecks(item.costRubles, `${name} — цену`) };
  });
}

function project(state, offers, now) {
  const arrivals = Array.from(new Set(offers.map(offer => offer.eta))).sort((a,b) => a-b);
  let position = state;
  const onTime = [], delayed = [], unscheduled = [];
  for (const eta of arrivals) {
    const addition = Object.create(null);
    for (const offer of offers) if (offer.eta === eta) {
      for (const [code, qty] of Object.entries(offer.items)) {
        addition[code] = (addition[code] || 0) + qty;
        if (!Number.isSafeInteger(addition[code])) return null;
      }
    }
    if (Object.entries(addition).some(([code, qty]) => !Number.isSafeInteger(position.stock[code] + qty))) return null;
    const next = core.simulate(position, addition);
    next.requests.forEach((request, i) => {
      if (request.status !== 'reserved' || position.requests[i].status !== 'waiting') return;
      const cutoff = dispatch.prepCutoff(request);
      const row = { id: request.id, eta, priority: request.priority };
      if (cutoff === null) unscheduled.push(row);
      else if (now + eta * 60_000 > cutoff) delayed.push(row);
      else onTime.push(row);
    });
    position = next;
  }
  return { onTime, delayed, unscheduled };
}

function optimize(state, rawOffers, budgetRubles, now) {
  const offers = validateOffers(state, rawOffers);
  const budget = kopecks(budgetRubles, 'Бюджет');
  const plans = [];
  for (let mask = 0; mask < (1 << offers.length); mask++) {
    const picked = offers.filter((_, i) => mask & (1 << i));
    const cost = picked.reduce((total, option) => total + option.cost, 0);
    if (cost > budget) continue;
    const effects = project(state, picked, now);
    if (effects) plans.push({ ...effects, cost, picked: picked.map(({ name, eta }) => ({ name, eta })) });
  }
  plans.sort((a,b) => b.onTime.length - a.onTime.length || a.cost - b.cost || a.picked.length - b.picked.length);
  return { budget, considered: plans.length, best: plans[0], alternatives: plans.filter(plan => plan.picked.length).slice(0,3) };
}

module.exports = { kopecks, optimize };
