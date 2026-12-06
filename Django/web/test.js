'use strict';
const assert=require('node:assert/strict'),C=require('./core'),demo=require('./demo.json');
let n=0;function test(name,fn){fn();console.log('OK '+name);n++;}
const result=s=>JSON.parse(JSON.stringify(C.exportResult(s)));
const base=C.create(demo);
test('demo: порядок, статусы, дефицит и остатки',()=>assert.deepEqual(result(base),{requests:[{id:'R103',status:'reserved',deficit:{}},{id:'R101',status:'reserved',deficit:{}},{id:'R102',status:'waiting',deficit:{CORD:2,ONT:2}},{id:'R104',status:'reserved',deficit:{}}],free_stock:{CORD:2,ONT:2,ADAPTER:1}}));
test('demo: отмена R101',()=>assert.deepEqual(result(C.cancel(base,'R101')),{requests:[{id:'R103',status:'reserved',deficit:{}},{id:'R101',status:'cancelled',deficit:{}},{id:'R102',status:'reserved',deficit:{}},{id:'R104',status:'reserved',deficit:{}}],free_stock:{CORD:0,ONT:1,ADAPTER:0}}));
test('исходное состояние не изменилось',()=>assert.deepEqual(result(base),result(C.create(demo))));
test('полное пополнение обеспечивает все заявки',()=>assert.equal(C.stats(C.simulate(base,C.advice(base).full)).coverage,100));
test('частичное пополнение не создаёт частичный резерв',()=>assert.equal(C.stats(C.simulate(base,{CORD:2})).reserved,3));
test('ожидающую заявку отменить нельзя',()=>assert.throws(()=>C.cancel(base,'R102')));
test('повторно отменить нельзя',()=>assert.throws(()=>C.cancel(C.cancel(base,'R101'),'R101')));
test('при равном приоритете порядок id',()=>assert.equal(C.create({stock:{A:1},requests:[{id:'R2',priority:1,items:{A:1}},{id:'R1',priority:1,items:{A:1}}]}).requests[0].id,'R1'));
test('нет частичного резервирования и нет блокировки последующих заявок',()=>{const s=C.create({stock:{A:2,B:0},requests:[{id:'1',priority:1,items:{A:2,B:1}},{id:'2',priority:2,items:{A:1}}]});assert.equal(s.requests[0].status,'waiting');assert.equal(s.requests[1].status,'reserved');assert.equal(s.free.A,1);assert.equal(s.requests[0].deficit.A,1);});
for(const [name,mut] of [['отрицательный остаток',d=>d.stock.CORD=-1],['нецелый остаток',d=>d.stock.CORD=1.5],['неизвестный материал',d=>d.requests[0].items.X=1],['дубликат заявки',d=>d.requests[1].id=d.requests[0].id],['некорректный приоритет',d=>d.requests[0].priority=4],['нулевое количество',d=>d.requests[0].items.ADAPTER=0]])test('валидация: '+name,()=>{const d=structuredClone(demo);mut(d);assert.throws(()=>C.create(d));});
test('500 заявок, 100 материалов, 20 позиций; инварианты и детерминизм',()=>{const stock=Object.fromEntries(Array.from({length:100},(_,i)=>['M'+i,80]));const requests=Array.from({length:500},(_,i)=>({id:'R'+String(i).padStart(3,'0'),priority:i%3+1,items:Object.fromEntries(Array.from({length:20},(_,j)=>['M'+((i+j)%100),1]))}));let s=C.create({stock,requests});const verify=()=>{for(const [c,n] of Object.entries(s.stock)){assert.ok(s.free[c]>=0);assert.equal(s.free[c]+s.requests.filter(r=>r.status==='reserved').reduce((a,r)=>a+(r.items[c]||0),0),n);}};verify();assert.deepEqual(result(s),result(C.create({stock,requests:requests.slice().reverse()})));for(let i=0;i<20;i++){const r=s.requests.find(r=>r.status==='reserved');s=C.cancel(s,r.id);verify();}assert.equal(C.stats(C.simulate(s,C.advice(s).full)).coverage,100);});
test('Advisor: три разных стратегии, прогноз без изменения склада',()=>{
 const s=C.create({stock:{A:0,B:1,C:0},requests:[{id:'R1',priority:1,items:{A:5}},{id:'R2',priority:2,items:{B:1,C:1}},{id:'R3',priority:3,items:{C:1}}]});
 const before=result(s),a=C.advice(s);assert.deepEqual(a.targeted,{A:5});assert.deepEqual(a.quick,{C:1});assert.equal(a.plans[1].units,'1');assert.deepEqual(a.plans[1].newIds,['R2']);assert.equal(a.plans[2].coverage,100);assert.deepEqual(result(s),before);
});
test('Advisor: равный минимум — больше новых резервов при одинаковом количестве',()=>{
 const s=C.create({stock:{A:0,B:0,C:1},requests:[{id:'1',priority:1,items:{A:2}},{id:'2',priority:2,items:{B:2}},{id:'3',priority:3,items:{B:2,C:1}}]});
 // При минимальной сумме две единицы больше одного резерва невозможно; ничья решается порядком.
 assert.deepEqual(C.advice(s).quick,{A:2});
});
test('Advisor: полный план учитывает конкуренцию за общий остаток',()=>{
 const s=C.create({stock:{A:1,B:0},requests:[{id:'1',priority:1,items:{A:1,B:1}},{id:'2',priority:2,items:{A:1,B:1}}]});
 assert.deepEqual({...C.advice(s).full},{A:1,B:2});assert.equal(C.stats(C.simulate(s,C.advice(s).full)).reserved,2);
});
test('Advisor: пустой набор не порождает рекомендации',()=>assert.equal(C.advice(C.create({stock:{},requests:[]})).plans.length,0));
test('Advisor: исчерпывающая проверка минимума на маленьких наборах',()=>{
 let seed=7;const rand=n=>{seed=(seed*1664525+1013904223)>>>0;return seed%n;};
 for(let t=0;t<60;t++){const s=C.create({stock:{A:rand(3),B:rand(3)},requests:Array.from({length:4},(_,i)=>({id:String(i),priority:1+rand(3),items:{A:1+rand(3),B:1+rand(3)}}))});const base=C.stats(s);if(!base.waiting)continue;let min=Infinity;for(let a=0;a<=3;a++)for(let b=0;b<=3;b++)if(C.stats(C.simulate(s,{A:a,B:b})).reserved>base.reserved)min=Math.min(min,a+b);assert.equal(Number(C.advice(s).plans[1].units),min);}
});
test('MVP работает при суммарном спросе выше диапазона отдельного количества',()=>{
 const max=Number.MAX_SAFE_INTEGER;
 const input={stock:{A:max,B:0},requests:[{id:'1',priority:1,items:{A:max}},{id:'2',priority:2,items:{A:1}},{id:'3',priority:3,items:{B:2}}]};
 const s=C.create(input), a=C.advice(s);
 assert.equal(s.free.A,0);
 assert.deepEqual({...a.needed},{A:'1',B:'2'});
 assert.deepEqual(a.plans.map(plan=>plan.id),['quick']);
 assert.deepEqual({...a.quick},{B:2});
 assert.equal(C.cancel(s,'1').free.A,max-1);
});
test('Advisor: сумма спроса выше 2^53 рассчитана точно',()=>{
 const max=Number.MAX_SAFE_INTEGER;
 const s=C.create({stock:{A:0},requests:[{id:'1',priority:1,items:{A:max}},{id:'2',priority:2,items:{A:max}}]});
 assert.equal(C.advice(s).needed.A,'18014398509481982');
});
const supply=require('./supply');
const line=(available,price,buffer='0')=>({available,price,buffer});
const option=(id,eta,fixed,lines)=>({id,name:id,eta,fixed,lines});
const transfer=option('transfer','4','300',{CORD:line('4','0','2'),ONT:line('4','0','2')});
const purchase=option('purchase','8','10,20',{CORD:line('3','70.10'),ONT:line('2','500')});
test('Закупка или перемещение: доступность, точная цена, срок и неизменность складского снимка',()=>{
 const before=result(base);
 const quote=supply.evaluate(base,'R102','8',[transfer,purchase]);
 assert.equal(quote.best,'transfer');
 assert.equal(quote.results[1].cost,115040n);
 assert.deepEqual(quote.results[0].newIds,['R102']);
 assert.deepEqual(result(base),before);
});
test('Сценарий поставки учитывает страховой резерв и опоздание',()=>{
 const restricted={...transfer,lines:{...transfer.lines,ONT:line('4','0','3')}};
 const quote=supply.evaluate(base,'R102','6',[restricted,purchase]);
 assert.equal(quote.best,null);
 assert.deepEqual(quote.results.map(r=>r.issues),[['ONT — доступно 1 из 2'],['Получение на 2 ч позже выезда']]);
});
test('Сценарий поставки не обещает целевую заявку, если материалы получит заявка выше в очереди',()=>{
 const s=C.create({stock:{A:0},requests:[{id:'first',priority:1,items:{A:1}},{id:'target',priority:3,items:{A:1}}]});
 const quote=supply.evaluate(s,'target','6',[option('purchase','2','0',{A:line('1','1')})]);
 assert.equal(quote.best,null);
 assert.deepEqual(quote.results[0].newIds,['first']);
 assert.match(quote.results[0].issues[0],/продолжит ожидать/);
});
test('Сценарий поставки исключает ненадёжные данные и решает ничью по сроку',()=>{
 const invalid={...purchase,lines:{...purchase.lines,CORD:line('3','-1')}};
 const quote=supply.evaluate(base,'R102','8',[invalid,transfer]);
 assert.equal(quote.best,'transfer');
 assert.match(quote.results[0].error,/Цена за ед/);
 assert.throws(()=>supply.evaluate(base,'R102','',[transfer]),/До выезда/);
 const faster={...purchase,eta:'2',fixed:'300',lines:{CORD:line('3','0'),ONT:line('2','0')}};
 assert.equal(supply.evaluate(base,'R102','8',[transfer,faster]).best,'purchase');
});
console.log(`Passed: ${n}`);
