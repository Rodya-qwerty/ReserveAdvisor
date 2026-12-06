/* ReserveCore: independent, deterministic allocation engine. */
(function(root){
'use strict';
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const dict=()=>Object.create(null);
const copy=x=>JSON.parse(JSON.stringify(x));
const compare=(a,b)=>a.priority-b.priority||(a.id<b.id?-1:a.id>b.id?1:0);
function fail(message){throw new Error(message)}
function schedule(request) {
  const fields = {};
  if (request.title !== undefined && request.title !== '') {
    if (typeof request.title !== 'string' || !request.title.trim() || request.title.length > 100) fail(`${request.id}: название от 1 до 100 символов.`);
    fields.title = request.title.trim();
  }
  if (request.departureAt !== undefined && request.departureAt !== '' && request.departureAt !== null) {
    const value = request.departureAt;
    const date = new Date(typeof value === 'string' ? value : NaN);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) ||
        !Number.isFinite(date.getTime()) || date.toISOString() !== (value.includes('.') ? value : value.replace('Z', '.000Z'))) {
      fail(`${request.id}: укажите корректное время выезда в UTC.`);
    }
    fields.departureAt = date.toISOString();
    const minutes = request.prepMinutes ?? 30;
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) fail(`${request.id}: время сборки от 0 до 1440 минут.`);
    fields.prepMinutes = minutes;
  }
  return fields;
}
function validate(data){
  if(!record(data)||!record(data.stock)||!Array.isArray(data.requests))fail('Ожидается объект со stock и массивом requests.');
  const stock=dict(), ids=new Set();
  if(Object.keys(data.stock).length>100)fail('Допускается не более 100 материалов.');
  for(const [code,qty] of Object.entries(data.stock)){
    if(!code.trim()||!Number.isSafeInteger(qty)||qty<0)fail(`Некорректный остаток материала ${code}. Нужное значение — целое неотрицательное число.`);
    stock[code]=qty;
  }
  if(data.requests.length>500)fail('Допускается не более 500 заявок.');
  const requests=data.requests.map((r,i)=>{
    if(!record(r)||typeof r.id!=='string'||!r.id.trim())fail(`Заявка №${i+1}: отсутствует корректный id.`);
    if(ids.has(r.id))fail(`Повторяющийся id: ${r.id}.`);ids.add(r.id);
    if(![1,2,3].includes(r.priority))fail(`${r.id}: приоритет должен быть 1, 2 или 3.`);
    if(!record(r.items)||Object.keys(r.items).length<1||Object.keys(r.items).length>20)fail(`${r.id}: требуется от 1 до 20 позиций.`);
    const items=dict();
    for(const [code,qty] of Object.entries(r.items)){
      if(!own(stock,code))fail(`${r.id}: неизвестный материал ${code}.`);
      if(!Number.isSafeInteger(qty)||qty<=0)fail(`${r.id}: количество ${code} должно быть положительным целым числом.`);
      items[code]=qty;
    }
    return {id:r.id,priority:r.priority,items,status:'waiting',deficit:dict(), ...schedule(r)};
  }).sort(compare);
  return {stock,free:{...stock},requests};
}
function shortage(r,free){const d=dict();for(const [c,n] of Object.entries(r.items)){const missing=n-(free[c]||0);if(missing>0)d[c]=missing;}return d;}
function allocate(state){
  for(const r of state.requests){if(r.status!=='waiting')continue;if(Object.keys(shortage(r,state.free)).length===0){for(const [c,n] of Object.entries(r.items))state.free[c]-=n;r.status='reserved';}}
  // Deficits reflect final free stock, not an intermediate allocation step.
  for(const r of state.requests)r.deficit=r.status==='waiting'?shortage(r,state.free):dict();
  return state;
}
function create(data){return allocate(validate(data));}
function release(state, request) {
  for (const [code, qty] of Object.entries(request.items)) state.free[code] += qty;
  request.status = 'cancelled';
  return allocate(state);
}
function cancel(state, id) {
  const next = copy(state);
  const request = next.requests.find(row => row.id === id);
  if (!request || request.status !== 'reserved') fail('Отменить можно только действующий резерв.');
  if (request.warehouseStage === 'picked') fail('Сначала верните собранный комплект в зону хранения.');
  if (request.warehouseStage === 'issued') fail('Выданный комплект можно освободить только через подтверждение возврата.');
  return release(next, request);
}
function upsert(state, draft, mode) {
  if (!['create', 'edit'].includes(mode)) fail('Укажите тип операции с заявкой.');
  const next = copy(state);
  const [plan] = validate({ stock: next.stock, requests: [draft] }).requests;
  const index = next.requests.findIndex(row => row.id === plan.id);
  if (mode === 'create') {
    if (index >= 0) fail(`Заявка ${plan.id} уже существует.`);
    if (plan.id.length > 60 || next.requests.length >= 500) fail('До 500 заявок в наборе и до 60 символов в новом идентификаторе.');
    next.requests.push(plan);
  } else {
    const previous = next.requests[index];
    if (!previous || previous.status === 'cancelled') fail('Активная заявка не найдена.');
    const identical = Object.keys(previous.items).length === Object.keys(plan.items).length &&
      Object.entries(plan.items).every(([code, qty]) => previous.items[code] === qty);
    if (previous.warehouseStage && !identical) fail('Состав собранного или выданного комплекта изменить нельзя.');
    if (previous.status === 'reserved' && identical) {
      plan.status = 'reserved';
      if (previous.warehouseStage) plan.warehouseStage = previous.warehouseStage;
    } else if (previous.status === 'reserved') {
      for (const [code, qty] of Object.entries(previous.items)) next.free[code] += qty;
    }
    next.requests[index] = plan;
  }
  next.requests.sort(compare);
  return allocate(next);
}
function warehouse(state, id, action) {
  const next = copy(state);
  const request = next.requests.find(row => row.id === id);
  if (!request || request.status !== 'reserved') fail('Складская отметка доступна для действующего полного резерва.');
  const stage = request.warehouseStage || 'reserved';
  if (action === 'pick' && stage === 'reserved') request.warehouseStage = 'picked';
  else if (action === 'unpick' && stage === 'picked') delete request.warehouseStage;
  else if (action === 'issue' && stage === 'picked') request.warehouseStage = 'issued';
  else if (action === 'return' && stage === 'issued') {
    request.warehouseStage = 'returned';
    return release(next, request);
  } else fail('Это складское действие недоступно на текущем этапе.');
  return next;
}
function simulate(state,addition){const next=copy(state);for(const [c,n] of Object.entries(addition)){if(!own(next.stock,c)||!Number.isSafeInteger(n)||n<0||!Number.isSafeInteger(next.stock[c]+n))fail(`Некорректное пополнение ${c}.`);next.stock[c]+=n;next.free[c]+=n;}return allocate(next);}
function stats(state){const s={reserved:0,waiting:0,cancelled:0};for(const r of state.requests)s[r.status]++;s.active=s.reserved+s.waiting;s.coverage=s.active?Math.round(1000*s.reserved/s.active)/10:0;return s;}
const sumQty=items=>Object.values(items).reduce((sum,n)=>sum+BigInt(n),0n);
function advice(state){
  const waiting=state.requests.filter(r=>r.status==='waiting');
  const totals=dict(), blockers=dict();
  for(const r of waiting){
    for(const [code,n] of Object.entries(r.items))totals[code]=(totals[code]||0n)+BigInt(n);
    for(const code of Object.keys(r.deficit)){
      if(!own(blockers,code))blockers[code]={code,requests:0,highest:3};
      blockers[code].requests++;
      blockers[code].highest=Math.min(blockers[code].highest,r.priority);
    }
  }
  const full=dict();
  for(const [code,n] of Object.entries(totals)){
    const missing=n-BigInt(state.free[code]);
    if(missing>0n)full[code]=missing;
  }
  const bottlenecks=Object.values(blockers).sort((a,b)=>b.requests-a.requests||a.highest-b.highest||(a.code<b.code?-1:a.code>b.code?1:0));
  const first=waiting[0], targeted=first?.deficit||dict();
  const fits=addition=>Object.entries(addition).every(([code,n])=>BigInt(n)<=BigInt(Number.MAX_SAFE_INTEGER-state.stock[code]));
  let quick=null, min=null;
  // At the minimum deficit sum, the first new reserve consumes every added unit from the deficit vector.
  // No later request can become feasible, so equal sums are resolved by the existing queue order.
  for(const r of waiting){
    const cost=sumQty(r.deficit);
    if(fits(r.deficit)&&(min===null||cost<min)){
      quick=r.deficit;
      min=cost;
    }
  }
  const needed=Object.fromEntries(Object.entries(full).map(([code,n])=>[code,n.toString()]));
  const candidates=[
    {id:'targeted',title:'Первая в очереди',description:first?`Полный комплект для заявки ${first.id}`:'',addition:targeted},
    {id:'quick',title:'Минимум единиц',description:'Наименьшее пополнение для нового полного резерва',addition:quick},
    {id:'full',title:'Полное обеспечение',description:'Пополнение для всех ожидающих заявок',addition:full}
  ];
  const unavailable=dict();
  const plans=[];
  if(first)for(const candidate of candidates){
    if(!candidate.addition||!fits(candidate.addition)){
      unavailable[candidate.id]=candidate.title;
      continue;
    }
    const addition=Object.fromEntries(Object.entries(candidate.addition).map(([code,n])=>[code,Number(n)]));
    const after=simulate(state,addition);
    plans.push({...candidate,addition,units:sumQty(addition).toString(),coverage:stats(after).coverage,
      newIds:after.requests.filter((r,i)=>r.status==='reserved'&&state.requests[i].status==='waiting').map(r=>r.id)});
  }
  const fullPlan=plans.find(plan=>plan.id==='full');
  return {full:fullPlan?.addition||dict(),needed,targeted:{...targeted},quick:{...quick},first:first?.id||null,bottlenecks,plans,unavailable};
}
function exportResult(state){return {requests:state.requests.map(r=>({id:r.id,status:r.status,deficit:{...r.deficit}})),free_stock:{...state.free}};}
const api={create,cancel,upsert,warehouse,simulate,stats,advice,exportResult,compare};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.ReserveCore=api;
})(typeof globalThis!=='undefined'?globalThis:this);
