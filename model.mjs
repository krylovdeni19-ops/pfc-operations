export const AREAS = ["Администрирование","Приемка","Сборка / Раскладка"];
export const CYCLES = ["2/2","3/3","4/4","5/2","Подработка","Не задан"];
export const ABSENT = ["Отмена","Неявка","Больничный","Согласованный выходной","Отпуск"];
export const SHIFT_STATUS = ["План","Отработана",...ABSENT];
export const MOVEMENT = ["Начальный остаток","Поступление","Выдача","Списание","Корректировка +","Корректировка -"];
export const EQUIPMENT = ["В эксплуатации","В ремонте","Списано"];
export const TASK_STATUS = ["Открыто","В работе","Готово","Отменено"];
export const COLLECTIONS = ["people","rates","shifts","materials","moves","equipment","volume","tasks","plans"];
const DAY = 86400000;
export const text = value => String(value ?? "").trim();
export const num = value => value == null || text(value) === "" ? null : Number(String(value).replace(",","."));
export const finite = value => typeof value === "number" && Number.isFinite(value);
export const round = (value, places = 2) => Math.round((value + Number.EPSILON) * 10 ** places) / 10 ** places;
const dayStamp = day => Date.parse(day + "T00:00:00Z");
export const daysAfter = (day,n) => new Date(dayStamp(day) + n * DAY).toISOString().slice(0,10);
export const validDay = x => /^\d{4}-\d{2}-\d{2}$/.test(x ?? "") && Number.isFinite(dayStamp(x)) && daysAfter(x,0) === x;
export const daysBetween = (a,b) => Math.round((dayStamp(b)-dayStamp(a))/DAY);
export const today = () => {
  const parts = new Intl.DateTimeFormat("en",{timeZone:"Europe/Moscow",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  return ["year","month","day"].map(type => parts.find(part => part.type === type).value).join("-");
};
export const inPeriod = (day,from,to) => validDay(day) && day >= from && day <= to;
export const unitFor = area => area === AREAS[0] ? "задач" : "ШК";
export const findPerson = (db,id) => db.people.find(person => person.code === text(id));
const findMaterial = (db,id) => db.materials.find(item => item.code === text(id));
const key = (...parts) => JSON.stringify(parts);
const pushIndex = (map,k,value) => {
  if (!map.has(k)) map.set(k,[]);
  map.get(k).push(value);
};
export const addId = () => globalThis.crypto?.randomUUID?.() ?? Date.now()+"-"+Math.random().toString(36).slice(2);
export function newData(seed = true) {
  const db = {schema:1,settings:{minimums:Object.fromEntries(AREAS.map(a=>[a,""])),fullHours:Object.fromEntries(AREAS.map(a=>[a,""])),month:"",from:"",to:"",week:""}};
  for (const name of COLLECTIONS) db[name] = [];
  if (seed) db.materials = [["Маркеры","шт."],["Ножи","шт."],["ВБ-этикетки","рул."],["TRBX-этикетки","рул."]].map(([name,unit],i)=>({id:addId(),code:"RM-00"+(i+1),name,unit}));
  return db;
}
export function normalize(raw) {
  if (!raw || typeof raw!=="object" || raw.schema!==1 || COLLECTIONS.some(k=>!Array.isArray(raw[k]))) throw new Error("Выберите резервную копию учёта ПФЦ.");
  const db = newData(false);
  for (const k of COLLECTIONS) {
    if (raw[k].some(row=>!row || typeof row!=="object" || Array.isArray(row))) throw new Error("Повреждён журнал «"+k+"».");
    const seen=new Set();
    db[k]=raw[k].map(row=>{
      const id=text(row.id);
      if (!id || seen.has(id)) throw new Error("Повтор или отсутствие ID записи в журнале «"+k+"».");
      seen.add(id);
      return {...row,id};
    });
  }
  for (const k of ["from","to","week"]) db.settings[k]=validDay(raw.settings?.[k])?raw.settings[k]:"";
  db.settings.month=/^\d{4}-\d{2}$/.test(raw.settings?.month??"")&&validDay(raw.settings.month+"-01")?raw.settings.month:"";
  for (const a of AREAS) {
    const v=num(raw.settings?.minimums?.[a]);
    db.settings.minimums[a]=Number.isInteger(v)&&v>=0?v:"";
    const h=num(raw.settings?.fullHours?.[a]);
    db.settings.fullHours[a]=h>0&&h<=24?h:"";
  }
  return db;
}
export function minutesBetween(start,end,breakValue=0) {
  const hm = x => /^\d\d:\d\d$/.test(x??"") && +x.slice(0,2)<24 && +x.slice(3)<60 ? +x.slice(0,2)*60 + +x.slice(3) : NaN;
  const a=hm(start),b=hm(end),pause=num(breakValue)??0;
  const duration=(b-a+1440)%1440;
  return finite(duration)&&finite(pause)&&pause>=0&&duration>pause?duration-pause:null;
}
export function rateAt(db,person,date) {
  const rates=db.rates.filter(r=>r.person===person&&validDay(r.since)).sort((a,b)=>b.since.localeCompare(a.since));
  const current=rates.find(r=>r.since<=date);
  if (!current) return {error:rates.length?"Первая ставка с "+rates.at(-1).since:"Нет ставки на дату"};
  if (rates.filter(r=>r.since===current.since).length!==1 || !(num(current.amount)>0)) return {error:"Проверьте ставки"};
  return {since:current.since,amount:num(current.amount)};
}
export function resolveShifts(db,now=today()) {
  const employeeMap=new Map(db.people.map(p=>[p.code,p]));
  const byDay=new Map(),relief=new Map(),startCounts=new Map();
  for (const s of db.shifts) {
    if (s.status==="План"||s.status==="Отработана") {
      const k=key(s.day,s.person,s.start);
      startCounts.set(k,(startCounts.get(k)??0)+1);
    }
  }
  const rows=db.shifts.map(s=>{
    const person=employeeMap.get(s.person),area=s.area||person?.area||"";
    const working=s.status==="План"||s.status==="Отработана";
    const minutes=working?minutesBetween(s.start,s.end,s.break):null;
    const pause=num(s.break);
    const planWithoutTime=s.status==="План"&&!s.start&&!s.end&&(pause===null||pause===0);
    let issue="";
    if (!validDay(s.day)||!s.person||!SHIFT_STATUS.includes(s.status)) issue="Проверьте дату, сотрудника и статус";
    else if (!person) issue="ID вне справочника";
    else if (working&&!AREAS.includes(area)) issue="Укажите участок";
    else if (working&&!planWithoutTime&&minutes==null) issue="Проверьте время и перерыв";
    else if (working&&startCounts.get(key(s.day,s.person,s.start))>1) issue="Дубль начала смены";
    const row={...s,area,name:person?.name||s.person,format:person?.cycle,issue,minutes,working,remote:s.location==="Удалённо"};
    if (!issue) pushIndex(byDay,key(s.day,s.person),row);
    return row;
  });
  for (const row of rows) {
    row.replacementIssue="";
    if (row.replaces) {
      if (row.issue||!row.working||row.person===row.replaces||!employeeMap.has(row.replaces)) row.replacementIssue="Проверьте ID замены и смену";
      else if (row.status==="План"&&(byDay.get(key(row.day,row.person))??[]).some(s=>["Больничный","Согласованный выходной","Отпуск"].includes(s.status))) row.replacementIssue="На этот день отмечено отсутствие";
      else pushIndex(relief,key(row.day,row.replaces),row);
    }
  }
  for (const row of rows) {
    const away=(byDay.get(key(row.day,row.person))??[]).some(s=>["Больничный","Согласованный выходной","Отпуск"].includes(s.status));
    row.effective=row.issue?"":row.status==="План"&&(away||relief.has(key(row.day,row.person)))?"Снята с плана":row.status;
    row.counted=row.effective==="План"||row.effective==="Отработана";
    const worked=row.status==="Отработана";
    row.payMinutes=worked&&!row.issue&&row.day<=now?row.minutes:null;
    const rate=row.payMinutes!=null?rateAt(db,row.person,row.day):null;
    row.payIssue=worked?(row.issue|| (row.day>now?"Будущая смена":rate?.error??"")):"";
    row.rate=rate?.amount??null;
    row.amount=rate?.amount!=null?round(row.payMinutes*rate.amount/60):null;
    row.rateSince=rate?.since??"";
  }
  return {rows,byDay,relief};
}
export function cycleDay(person,day) {
  if (person.state==="Неактивен"||!validDay(person.anchor)||day<person.anchor||(validDay(person.since)&&day<person.since)) return "";
  const config={"2/2":[2,2],"3/3":[3,3],"4/4":[4,4],"5/2":[5,2]}[person.cycle];
  if (!config) return "";
  return daysBetween(person.anchor,day)%(config[0]+config[1])<config[0]?"П":"В";
}
export function calendar(db,shiftIndex,from,count,editable=false) {
  const dates=Array.from({length:count},(_,i)=>daysAfter(from,i));
  const rows=[],entries=[];
  const existing=new Set(shiftIndex.rows.filter(s=>(editable||s.counted)&&dates.includes(s.day)).map(s=>s.person));
  for (const person of db.people) {
    if ((person.state==="Неактивен"||(!editable&&person.cycle==="Подработка"))&&!existing.has(person.code)) continue;
    const marks=[];
    for (const day of dates) {
      const k=key(day,person.code), actual=shiftIndex.byDay.get(k)??[];
      const work=actual.filter(s=>s.counted);
      const main=work.find(s=>!s.remote&&s.status==="Отработана")??work.find(s=>!s.remote)??work.find(s=>s.status==="Отработана")??work[0];
      if (main) {
        entries.push(...work);
        marks.push(main.remote?main.status==="Отработана"?"УФ":"У":main.replaces&&!main.replacementIssue?main.status==="Отработана"?"ЗФ":"З":main.status==="Отработана"?"Ф":"П");
        continue;
      }
      const absent=["Больничный","Согласованный выходной","Отпуск","Неявка","Отмена"].find(status=>actual.some(s=>s.status===status));
      if (absent) {
        marks.push({"Больничный":"Б","Согласованный выходной":"СВ","Отпуск":"ОТ","Неявка":"Н","Отмена":"О"}[absent]);
        continue;
      }
      if ((shiftIndex.relief.get(k)??[]).some(s=>s.counted)) { marks.push("ЗМ"); continue; }
      const mark=cycleDay(person,day);
      marks.push(mark);
      if (mark==="П") {
        entries.push({day,person:person.code,name:person.name,area:person.area,status:"План",start:person.start,end:person.end,minutes:minutesBetween(person.start,person.end,person.break),inferred:true});
      }
    }
    rows.push({person,marks});
  }
  return {dates,rows,entries:entries.sort((a,b)=>a.day.localeCompare(b.day)||(a.start||"99").localeCompare(b.start||"99")||a.name.localeCompare(b.name,"ru"))};
}
export function coverage(db,cal) {
  return cal.dates.map(day=>{
    const areas=AREAS.map(area=>{
      const entries=cal.entries.filter(s=>s.day===day&&s.area===area&&!s.remote);
      const minimum=num(db.settings.minimums[area]);
      const count=new Set(entries.map(s=>s.person)).size;
      return {area,count,minimum,shortage:minimum==null?null:Math.max(0,minimum-count),hours:entries.reduce((n,s)=>n+(s.minutes??0),0)/60,withoutTime:entries.filter(s=>s.minutes==null).length};
    });
    return {day,areas};
  });
}
export function payroll(shiftIndex,from,to) {
  const rows=shiftIndex.rows.filter(s=>s.status==="Отработана"&&inPeriod(s.day,from,to));
  const groups=new Map();
  for (const s of rows) {
    const entry=groups.get(s.person)??{id:s.person,name:s.name,count:0,minutes:0,amount:0,issues:0,paid:0};
    entry.count++;entry.minutes+=s.payMinutes??0;entry.amount+=s.amount??0;entry.issues+=s.payIssue?1:0;entry.paid+=s.amount==null?0:1;groups.set(s.person,entry);
  }
  return {rows,groups:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,"ru")),amount:round(rows.reduce((n,s)=>n+(s.amount??0),0)),paid:rows.filter(s=>s.amount!=null).length,issues:rows.filter(s=>s.payIssue).length,minutes:rows.reduce((n,s)=>n+(s.payMinutes??0),0),undated:shiftIndex.rows.filter(s=>s.status==="Отработана"&&!validDay(s.day)).length};
}
export function stock(db,now=today()) {
  const openCount=new Map(),moves=db.moves.map(raw=>{
    if (raw.type==="Начальный остаток") openCount.set(raw.code,(openCount.get(raw.code)??0)+1);
    return {...raw};
  });
  for(const m of moves) {
    const q=num(m.qty);
    m.issue=!findMaterial(db,m.code)?"Проверьте код":!validDay(m.day)||m.day>now?"Проверьте дату":!MOVEMENT.includes(m.type)?"Проверьте операцию":!finite(q)||q<0||(q===0&&m.type!=="Начальный остаток")?"Проверьте количество":m.type==="Начальный остаток"&&openCount.get(m.code)>1?"Дубль начального остатка":"";
    m.signed=m.issue?null:["Выдача","Списание","Корректировка -"].includes(m.type)?-q:q;
  }
  const items=db.materials.map(item=>{
    const known=moves.filter(r=>r.code===item.code&&!r.issue);
    const balance=known.some(r=>r.type==="Начальный остаток")?known.reduce((n,r)=>n+r.signed,0):null;
    const use=known.filter(r=>r.day>=daysAfter(now,-29)&&r.type==="Выдача").reduce((n,r)=>n+num(r.qty),0);
    const min=num(item.min),target=num(item.target);
    const reorder=balance!=null&&balance>=0&&finite(min)&&finite(target)&&min>=0&&target>=min&&balance<=min?Math.max(0,target-balance-(num(item.ordered)||0)):null;
    return {...item,balance,use,days:balance>=0&&balance!=null&&use>0?balance*30/use:null,reorder,
      cost:reorder>0&&finite(num(item.price))?round(reorder*num(item.price)):null,
      status:balance==null?"Внести остаток":balance<0?"Минусовой остаток":!finite(min)||!finite(target)||target<min?"Указать нормы":reorder>0?"К закупке":reorder===0?"В заказе / проверить":"В норме"};
  });
  return {moves,items};
}
export function product(db,idx,from,to) {
  const byDate=new Map(),dup=new Map();
  for (const s of idx.rows) if (s.payMinutes!=null) pushIndex(byDate,key(s.day,s.area),s);
  for (const v of db.volume) dup.set(key(v.day,v.area),(dup.get(key(v.day,v.area))??0)+1);
  const rows=db.volume.map(v=>{
    const tracked=byDate.get(key(v.day,v.area))??[],headcount=new Set(tracked.map(s=>s.person)).size;
    const manual=num(v.people);
    const workers=manual??headcount;
    const enteredHours=num(v.hours);
    const hours=enteredHours>0?enteredHours:headcount>0&&headcount===workers?tracked.reduce((n,s)=>n+s.payMinutes,0)/60:null;
    const qty=num(v.qty),issues=!validDay(v.day)||!AREAS.includes(v.area)||!finite(qty)||qty<0?"Проверьте дату, участок и объём":dup.get(key(v.day,v.area))>1?"Дубль даты и участка":!Number.isInteger(workers)||workers<=0?"Укажите число людей":"";
    return {...v,qty,workers,hours,headcount,issues,daily:!issues?qty/workers:null,hourly:!issues&&hours>0?qty/hours:null,partTime:tracked.filter(s=>s.format==="Подработка").reduce((n,s)=>n+s.payMinutes,0)/60};
  });
  const summary=AREAS.map(area=>{
    const data=rows.filter(v=>v.area===area&&inPeriod(v.day,from,to));
    const good=data.filter(v=>!v.issues),hourly=good.filter(v=>v.hours>0);
    const total=good.reduce((n,v)=>n+v.qty,0), personDays=good.reduce((n,v)=>n+v.workers,0);
    const hours=hourly.reduce((n,v)=>n+v.hours,0);
    const pay=idx.rows.filter(s=>s.area===area&&s.status==="Отработана"&&inPeriod(s.day,from,to));
    return {area,unit:unitFor(area),days:good.length,hourDays:hourly.length,qty: total,enteredQty:data.filter(v=>!v.issues||v.issues==="Укажите число людей").reduce((n,v)=>n+v.qty,0),personDays,hours,daily:personDays?total/personDays:null,hourly:hours?hourly.reduce((n,v)=>n+v.qty,0)/hours:null,issues:data.filter(v=>v.issues).length,
      partTime:good.reduce((n,v)=>n+v.partTime,0),pay:round(pay.reduce((n,s)=>n+(s.amount??0),0)),missingPay:pay.filter(s=>s.amount==null).length};
  });
  return {rows,summary};
}
export function taskCheck(t,now=today()) {
  if (["Готово","Отменено"].includes(t.status)) return "Закрыто";
  if (!validDay(t.due)) return "Укажите срок";
  return t.due<now?"Просрочено":t.due===now?"Срок сегодня":"В работе";
}
export function equipmentCheck(item,db,now=today()) {
  if (!item.code||!item.type||!item.status) return "Заполните инв. №, тип и статус";
  if (db.equipment.filter(x=>x.code===item.code).length>1) return "Дубль инв. №";
  if (item.serial&&db.equipment.filter(x=>x.serial===item.serial).length>1) return "Дубль серийного №";
  if (item.status!=="Списано"&&validDay(item.warranty)&&item.warranty>=now&&item.warranty<=daysAfter(now,30)) return "Гарантия ≤ 30 дней";
  return "OK";
}
export function workloadPlan(input,baseline) {
  const qty=(num(input.qty)??0)+(num(input.backlog)??0), extra=num(input.extraHours)??0;
  const full=num(input.fullHours), shift=num(input.shiftHours)??full;
  const measured=baseline?.hourly>0?baseline.hourly:null;
  const daily=baseline?.daily>0?baseline.daily:null;
  const rate=measured??(daily&&full>0?daily/full:null);
  const shiftCapacity=rate&&shift>0?rate*shift:null;
  const hoursNeeded=qty===0?0:rate?qty/rate:null;
  const hoursRemaining=hoursNeeded==null?null:Math.max(0,hoursNeeded-extra);
  const canUseDaily=daily!=null&&(shift==null||shift===full)&&(!extra||rate);
  const capacity=shiftCapacity??(canUseDaily?daily:null);
  const remainingVolume=Math.max(0,qty-(rate??0)*extra);
  const ratio=capacity?remainingVolume/capacity:null;
  const people=qty===0||hoursRemaining===0?0:ratio==null?null:Math.ceil(ratio-ratio*Number.EPSILON*4);
  return {qty,hoursNeeded,hoursRemaining,people,capacity,availableRate:rate,
    capacitySource:shiftCapacity!=null?"shift":capacity!=null?"day":"",
    rateSource:measured?"hours":rate?"estimated-hours":daily?"days":""};
}
