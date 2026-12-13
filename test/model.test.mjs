import test from "node:test";
import assert from "node:assert/strict";
import {newData,normalize,resolveShifts,minutesBetween,calendar,coverage,payroll,stock,product,cycleDay,rateAt,workloadPlan,AREAS} from "../model.mjs";

const day="2026-12-13";
const someone=(code,area=AREAS[1],cycle="2/2")=>({code,name:"Сотрудник "+code,area,cycle,anchor:day,state:"Работает",start:"09:00",end:"21:00",break:60});
const shift=(person,overrides={})=>({id:"s"+person,day,person,status:"Отработана",start:"09:00",end:"21:00",break:60,...overrides});
test("ночь, дата начала и историческая почасовая ставка",()=>{
  assert.equal(minutesBetween("22:00","06:00",30),450);
  assert.equal(minutesBetween("09:00","09:00",0),null);
  const db=newData(false);db.people=[someone("001")];
  db.rates=[{person:"001",since:"2026-12-01",amount:250},{person:"001",since:"2026-12-14",amount:400}];
  db.shifts=[shift("001",{start:"22:00",end:"06:00",break:30})];
  const p=payroll(resolveShifts(db,day),day,day);
  assert.equal(p.amount,1875);
  assert.equal(p.minutes,450);
  assert.equal(rateAt(db,"001","2026-11-30").error,"Первая ставка с 2026-12-01");
  assert.equal(rateAt(db,"1",day).error,"Нет ставки на дату");
});

test("согласованный выходной, замена, подработка и удалённая работа",()=>{
  const db=newData(false);db.people=[someone("1"),someone("2",AREAS[1],"Подработка"),someone("3",AREAS[0],"Подработка")];
  db.shifts=[shift("1",{id:"s1-plan",status:"План"}),shift("1",{id:"s1-away",status:"Согласованный выходной",start:"",end:""}),shift("2",{replaces:"1",status:"План"}),shift("3",{location:"Удалённо"})];
  db.settings.minimums[AREAS[1]]=2;
  const idx=resolveShifts(db,day);
  const cal=calendar(db,idx,day,2);
  assert.deepEqual(cal.rows.map(r=>r.marks),[["СВ","П"],["З",""],["УФ",""]]);
  assert.equal(cal.entries.length,3);
  const ledger=coverage(db,cal);
  assert.equal(ledger[0].areas[1].count,1);
  assert.equal(ledger[0].areas[1].shortage,1);
  assert.equal(ledger[0].areas[0].count,0);
  assert.equal(idx.rows.find(r=>r.id==="s1-plan").effective,"Снята с плана");
});

test("2/2, 3/3, 4/4 и 5/2, дни до первого выхода",()=>{
  for(const [cycle,days] of [["2/2",2],["3/3",3],["4/4",4],["5/2",5]]){
    const r=someone("1",AREAS[0],cycle);
    assert.equal(cycleDay(r,"2026-12-12"),"");
    const marks=calendar({...newData(false),people:[r]},{rows:[],byDay:new Map(),relief:new Map()},day,10).rows[0].marks;
    assert.deepEqual(marks.slice(0,days),Array(days).fill("П"));
    assert.equal(marks[days],"В");
  }
});

test("календарь позволяет назначить подработку без ранее внесённых смен",()=>{
  const db=newData(false);
  db.people=[someone("2",AREAS[1],"Подработка")];
  assert.equal(calendar(db,resolveShifts(db,day),day,1).rows.length,0);
  assert.equal(calendar(db,resolveShifts(db,day),day,1,true).rows[0].marks[0],"");
  db.shifts=[shift("2",{status:"План",start:"",end:"",break:""})];
  const idx=resolveShifts(db,day);
  const cal=calendar(db,idx,day,1,true);
  assert.equal(cal.rows[0].marks[0],"П");
  assert.equal(cal.entries[0].minutes,null);
  assert.equal(coverage(db,cal)[0].areas[1].withoutTime,1);
  assert.equal(payroll(idx,day,day).paid,0);
});

test("учёт запасов и дозаказ",()=>{
  const db=newData(false);db.materials=[{code:"X",min:5,target:20,ordered:3,price:12.5}];
  db.moves=[{day,code:"X",type:"Начальный остаток",qty:10},{day,code:"X",type:"Поступление",qty:12},{day,code:"X",type:"Выдача",qty:18}];
  const item=stock(db,day).items[0];
  assert.equal(item.balance,4);
  assert.equal(item.reorder,13);
  assert.equal(item.cost,162.5);
  db.moves.push({day,code:"X",type:"Начальный остаток",qty:10});
  assert.equal(stock(db,day).items[0].balance,null);
});

test("объём команды без часов, среднее по человеко-дням и почасовой срез",()=>{
  const db=newData(false);
  db.volume=[{day:"2026-12-12",area:AREAS[1],qty:5000,people:2},{day,area:AREAS[1],qty:3000,people:1,hours:5}];
  const p=product(db,resolveShifts(db,day),"2026-12-01",day);
  assert.equal(p.rows[0].daily,2500);
  assert.equal(p.rows[0].hourly,null);
  const a=p.summary[1];
  assert.equal(a.daily,8000/3);
  assert.equal(a.hourly,600);
  assert.equal(a.hourDays,1);
  assert.equal(workloadPlan({qty:7500},a).people,3);
  assert.equal(workloadPlan({qty:6000,extraHours:4},a).people,2);
  const withPartTime=workloadPlan({qty:6000,fullHours:8,shiftHours:5,extraHours:4},a);
  assert.equal(withPartTime.capacity,3000);
  assert.equal(withPartTime.hoursNeeded,10);
  assert.equal(withPartTime.hoursRemaining,6);
  assert.equal(withPartTime.people,2);
});
test("потребность из общего объёма и выходов, в том числе без почасовой истории",()=>{
  const db=newData(false);
  db.volume=[{day,area:AREAS[1],qty:5000,people:2}];
  const base=product(db,resolveShifts(db,day),day,day).summary[1];
  const daily=workloadPlan({qty:7000},base);
  assert.equal(daily.capacity,2500);
  assert.equal(daily.people,3);
  assert.equal(daily.hoursNeeded,null);
  assert.equal(workloadPlan({qty:7500,shiftHours:4},base).people,null);
  const shorter=workloadPlan({qty:7500,fullHours:8,shiftHours:4,extraHours:4},base);
  assert.equal(shorter.hoursNeeded,24);
  assert.equal(shorter.capacity,1250);
  assert.equal(shorter.people,5);
  assert.equal(workloadPlan({qty:1250,fullHours:8,extraHours:4},base).people,0);
  assert.equal(workloadPlan({qty:6000},{}).people,null);
});
test("резервная копия должна иметь версию и неповторяющиеся ID",()=>{
  assert.throws(()=>normalize({}));
  const db=newData(false);db.people=[{id:"1"},{id:"1"}];
  assert.throws(()=>normalize(db),/Повтор/);
});
