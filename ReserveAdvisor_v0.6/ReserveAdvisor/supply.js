/* Supply scenarios use the same allocation rules as the dispatcher workspace. */
(function(root){
'use strict';
const core=typeof module!=='undefined'&&module.exports?require('./core'):root.ReserveCore;
const integer=(value,label)=>{
  if(typeof value!=='string'||!/^\d{1,16}$/.test(value)||!Number.isSafeInteger(Number(value))){
    throw new Error(`${label} — укажите целое неотрицательное число.`);
  }
  return Number(value);
};
function money(value,label){
  if(typeof value!=='string'||!/^\d{1,14}(?:[.,]\d{1,2})?$/.test(value)){
    throw new Error(`${label} — укажите рубли, до двух знаков после запятой.`);
  }
  const [rubles,cents='']=value.replace(',','.').split('.');
  return BigInt(rubles)*100n+BigInt(cents.padEnd(2,'0'));
}
function duration(value,label){
  if(typeof value!=='string'||!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(value)) throw new Error(`${label} — укажите часы с точностью до двух знаков.`);
  return Number(value.replace(',','.'));
}
function evaluate(state,targetId,deadline,options){
  const target=state.requests.find(request=>request.id===targetId&&request.status==='waiting');
  if(!target)throw new Error('Выберите ожидающую заявку.');
  const scheduled=typeof deadline==='number';
  const due=scheduled?deadline:integer(deadline,'До выезда, ч');
  let projection=null, projectionError='';
  try{
    const after=core.simulate(state,target.deficit);
    projection=after.requests.filter((r,i)=>r.status==='reserved'&&state.requests[i].status==='waiting').map(r=>r.id);
  }catch(e){projectionError=e.message;}
  const results=options.map(option=>{
    const {id,name}=option;
    try{
      const eta=duration(option.eta,'Срок получения');
      let cost=money(option.fixed,'Фиксированная стоимость');
      const issues=[];
      for(const [code,needed] of Object.entries(target.deficit)){
        const line=option.lines[code];
        if(!line)throw new Error(`Заполните данные источника для ${code}.`);
        const available=integer(line.available,`Доступно ${code}`);
        const buffer=id==='transfer'?integer(line.buffer,`Страховой остаток ${code}`):0;
        const movable=Math.max(0,available-buffer);
        if(movable<needed)issues.push(`${code} — доступно ${movable} из ${needed}`);
        cost+=money(line.price,`Цена за ед. ${code}`)*BigInt(needed);
      }
      if(eta>due)issues.push(scheduled?'Поступление позже крайнего срока для начала комплектации':`Получение на ${Number((eta-due).toFixed(2))} ч позже выезда`);
      if(projectionError)issues.push(projectionError);
      else if(!projection.includes(targetId))issues.push('После общего перерасчёта выбранная заявка продолжит ожидать');
      return {id,name,eta,cost,issues,newIds:projection||[]};
    }catch(e){return {id,name,error:e.message};}
  });
  const feasible=results.filter(option=>!option.error&&!option.issues.length);
  feasible.sort((a,b)=>a.cost<b.cost?-1:a.cost>b.cost?1:a.eta-b.eta);
  return {results,best:feasible[0]?.id||null};
}
const api={evaluate};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else root.ReserveSupply=api;
})(typeof globalThis!=='undefined'?globalThis:this);
