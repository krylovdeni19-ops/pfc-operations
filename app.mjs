import {AREAS,CYCLES,SHIFT_STATUS,MOVEMENT,EQUIPMENT,TASK_STATUS,ABSENT,addId,text,num,validDay,daysAfter,today,inPeriod,unitFor,newData,normalize,resolveShifts,calendar,coverage,payroll,stock,product,taskCheck,equipmentCheck,workloadPlan} from "./model.mjs";
import {importWorkbook} from "./import.mjs";
import {openConnection} from "./sync.mjs";

const $ = s=>document.querySelector(s);
const STORAGE="pfc-operations-v1", CONNECTION="pfc-connection-v1";
const fromStorage=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
let db;
try{const local=fromStorage(STORAGE,null);db=local?normalize(local):newData();}catch{db=newData();}
let search="",toastTimer,connection=null,sharedRevision=null;
let profile=fromStorage(CONNECTION,null);
let route = location.hash.slice(1)||"home";
const escape = s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const dateLabel=d=>validDay(d)?d.split("-").reverse().join("."):"—";
const dayLabel=d=>validDay(d)?new Intl.DateTimeFormat("ru",{weekday:"short",day:"2-digit",month:"2-digit",timeZone:"UTC"}).format(new Date(d+"T00:00:00Z")):"—";
const decimal=(v,d=1)=>Number.isFinite(v)?new Intl.NumberFormat("ru",{maximumFractionDigits:d}).format(v):"—";
const money=v=>Number.isFinite(v)?new Intl.NumberFormat("ru",{style:"currency",currency:"RUB",maximumFractionDigits:2}).format(v):"—";
const now=()=>today();
const monthOf=()=>db.settings.month||now().slice(0,7);
const period=()=>({from:db.settings.from||now().slice(0,7)+"-01",to:db.settings.to||now()});
const weekOf=()=>db.settings.week||daysAfter(now(),-((new Date(now()+"T00:00:00Z").getUTCDay()+6)%7));
const field=(key,label,type="text",options={},flags={})=>({key,label,type,options,...flags});
const required={required:true};
const days={type:"date"};
const info=(str)=>'<p class="support">'+escape(str)+'</p>';
const fmt=(raw,type="text")=>{
  if(raw==null||raw==="")return "—";
  if(type==="date")return dateLabel(raw);
  if(type==="money")return money(num(raw));
  if(type==="number")return decimal(num(raw),2);
  return String(raw);
};
const badge=(s,look="")=>s?'<span class="badge '+look+'">'+escape(s)+'</span>':"—";
const button=(caption,action,attrs={})=>'<button type="button" class="button '+escape(attrs.look||"")+'" data-action="'+action+'"'+(attrs.set?' data-set="'+escape(attrs.set)+'"':"")+(attrs.id?' data-id="'+escape(attrs.id)+'"':"")+(attrs.disabled?" disabled":"")+'>'+escape(caption)+'</button>';
const pOpts=()=>db.people.map(p=>[p.code,p.name+" · "+p.code]);
const mOpts=()=>db.materials.map(m=>[m.code,m.name+" · "+m.code]);
const eqOpts=()=>db.equipment.map(e=>[e.code,(e.model||e.type)+" · "+e.code]);
const ar=(key="area",label="Участок",need=false)=>field(key,label,"select",AREAS,{required:need});
const who=(key="person",label="Сотрудник",need=false)=>field(key,label,"select",pOpts,{required:need});
const dateField=(key,label="Дата",need=false)=>field(key,label,"date",[],{required:need});
const numberField=(key,label,min=0)=>field(key,label,"number",[],{min});
const note=(key="note",label="Комментарий")=>field(key,label,"textarea",[],{wide:true});
const config={
 people:{title:"Сотрудники",singular:"Сотрудник",desc:"Основной участок, формат работы и цикл. Время из карточки используется для прогноза циклических смен.",idKey:"code",defaults:{area:AREAS[0],state:"Работает",cycle:"Не задан"},fields:[
  field("code","ID сотрудника","text",[],required),field("name","ФИО","text",[],required),ar("area","Основной участок",true),
  field("state","Статус","select",["Работает","Неактивен"],required),dateField("since","Работает с"),field("cycle","График работы","select",CYCLES,required),dateField("anchor","Первый рабочий день цикла"),
  field("start","Обычное начало","time"),field("end","Обычное окончание","time"),numberField("break","Обычный перерыв, мин"),note()]},
 rates:{title:"Ставки",singular:"Ставка",desc:"При изменении создайте запись с новой датой начала. Старые смены сохранят прежнюю ставку.",defaults:{since:now()},fields:[who("person","Сотрудник",true),dateField("since","Действует с",true),field("amount","₽ в час","number",[],{min:.01,required:true}),note()]},
 shifts:{title:"Смены",singular:"Смена",desc:"Одна запись на интервал. Для отсутствия время можно пропустить. Основной участок подставляется из карточки.",defaults:{day:now(),status:"План",location:"На ПФЦ"},fields:[
  dateField("day","Дата начала",true),who("person","Сотрудник",true),ar("area","Другой участок вручную"),
  field("location","Где работал","select",["На ПФЦ","Удалённо"]),field("status","Статус","select",SHIFT_STATUS,required),
  field("start","Начало","time"),field("end","Окончание","time"),numberField("break","Перерыв, мин"),who("replaces","Кого заменяет"),note()]},
 materials:{title:"Расходники",singular:"Материал",desc:"Остатки берутся из движения. Укажите минимум, целевой запас и объём уже заказанных материалов.",idKey:"code",fields:[
  field("code","Код","text",[],required),field("name","Наименование","text",[],required),field("unit","Единица учёта","text",[],required),numberField("min","Минимум"),numberField("target","Целевой запас"),numberField("price","Цена за единицу, ₽"),numberField("ordered","Уже заказано"),
  dateField("expected","Ожидаемая доставка"),field("supplier","Поставщик / ссылка")]},
 moves:{title:"Движение расходников",singular:"Операция",desc:"Запишите один начальный остаток для каждого материала. После этого вносите поступления, выдачу, списания и корректировки.",defaults:{day:now(),type:"Поступление"},fields:[
  dateField("day","Дата",true),field("code","Материал","select",mOpts,required),field("type","Операция","select",MOVEMENT,required),field("qty","Количество","number",[],{required:true,min:0}),ar(),who("person","Кто записал"),field("place","Стол / место"),note()]},
 equipment:{title:"Оборудование",singular:"Оборудование",desc:"Реестр по инвентарным и серийным номерам, с контролем дублей и гарантии.",idKey:"code",defaults:{status:"В эксплуатации"},fields:[
  field("code","Инвентарный №","text",[],required),field("type","Тип","select",["ТСД","Сканер-кольцо","Планшет","Принтер","Другое"],required),field("model","Модель"),field("serial","Серийный №"),ar(),
  field("status","Статус","select",EQUIPMENT,required),dateField("warranty","Гарантия до"),dateField("purchased","Дата покупки"),numberField("price","Цена, ₽"),note("note","Комплект / дефект")]},
 volume:{title:"Объём работ",singular:"Дневной объём",desc:"Запишите общий объём по участку. Число людей можно ввести вручную или взять из отработанных смен.",defaults:{day:now()},fields:[
  dateField("day","Дата",true),ar("area","Участок",true),field("qty","Выполнено за день","number",[],{required:true,min:0}),field("people","Людей вручную","number",[],{min:1,step:1}),numberField("hours","Человеко-часы вручную",.01),note()]},
 tasks:{title:"Задачи и инциденты",singular:"Задача",desc:"Поручения, поломки, закупки и пересчёты с ответственными и сроками.",defaults:{day:now(),type:"Организация",priority:"Обычный",status:"Открыто"},fields:[
  dateField("day","Дата",true),field("type","Категория","select",["Поломка","Закупка","Пересчёт","Организация","Передача смены","Другое"],required),
  field("title","Задача","textarea",[],{wide:true,required:true}),who("person","Ответственный"),
  field("priority","Приоритет","select",["Низкий","Обычный","Высокий"],required),field("status","Статус","select",TASK_STATUS,required),
  dateField("due","Срок"),field("equipment","Оборудование","select",eqOpts),note("result","Результат")]},
 plans:{title:"План на 7 дней",singular:"План участка",desc:"Планируемый приход и входящий остаток по участкам. Нагрузка рассчитывается по накопленной выработке.",defaults:{day:now()},fields:[
  dateField("day","Дата",true),ar("area","Участок",true),numberField("qty","Ожидаемый объём"),numberField("backlog","Входящий остаток"),numberField("extraHours","Подтверждённые часы подработки"),numberField("fullHours","Рабочих часов на человека"),note()]}
};
const groups=[
 ["",[["home","Обзор",""]]],
 ["Сотрудники и графики",[["shifts","Смены","staff"],["people","Сотрудники","staff"],["week","График на неделю","staff"],["month","График на месяц","staff"],["coverage","Покрытие","staff"]]],
 ["Склад и техника",[["materials","Расходники","stock"],["moves","Движение расходников","stock"],["purchases","К закупке","stock"],["equipment","Оборудование","stock"]]],
 ["Оплата",[["pay","ФОТ","pay"],["rates","Ставки","pay"]]],
 ["Объём и выработка",[["volume","Объём работ","ops"],["output","Выработка","ops"],["plans","План на 7 дней","ops"],["reports","Сводные","ops"]]],
 ["Контроль",[["tasks","Задачи","task"],["checks","К проверке","task"]]]
];
const labels=Object.fromEntries(groups.flatMap(g=>g[1].map(([key,title])=>[key,title])));
labels.settings="Настройки и данные";
function notify(message) {
 const toast=$("#toast");toast.textContent=message;toast.hidden=false;
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},4100);
}
function setStatus(s){$("#store-state").textContent=s;}
async function save(next,message="Сохранено") {
  if (connection) {
    try { sharedRevision=await connection.save(next,sharedRevision); }
    catch(error){notify(error.message);return false;}
  } else {
    try{localStorage.setItem(STORAGE,JSON.stringify(next));}
    catch{notify("Браузер не смог сохранить данные. Проверьте доступное место.");return false;}
  }
  db=next;render();if(message)notify(message);return true;
}
const whoName=code=>db.people.find(p=>p.code===code)?.name||code||"";
const links=(pages)=>pages.map(([r,s])=>'<a class="button" href="#'+r+'">'+escape(s)+'</a>').join("");
function heading(title,description="",buttons=""){
 return '<div class="viewhead"><div><h1>'+escape(title)+'</h1>'+(description?'<p>'+escape(description)+'</p>':"")+'</div><div class="actions no-print">'+buttons+'</div></div>';
}
function fieldControl(f,value,context="edit"){
 const id=context+"-"+f.key, current=String(value??"");
 const opts=typeof f.options==="function"?f.options():f.options??[];
 const ro=f.required?" required":"";
 let control;
 if(f.type==="select"){
   const data=opts.map(x=>Array.isArray(x)?x:[x,x]);
   if(current&&!data.some(x=>x[0]===current))data.unshift([current,current+" · из записи"]);
   control='<select id="'+id+'" name="'+f.key+'"'+ro+'><option value="">Выбрать</option>'+data.map(([v,l])=>'<option value="'+escape(v)+'"'+(String(v)===current?" selected":"")+'>'+escape(l)+'</option>').join("")+'</select>';
 }else if(f.type==="textarea"){control='<textarea id="'+id+'" name="'+f.key+'"'+ro+'>'+escape(current)+'</textarea>';}
 else{
   const extra=f.type==="number"?' step="'+(f.step??"any")+'"'+(f.min!=null?' min="'+f.min+'"':"")+(f.max!=null?' max="'+f.max+'"':""):"";
   control='<input id="'+id+'" name="'+f.key+'" type="'+f.type+'" value="'+escape(current)+'"'+ro+extra+(f.readonly?" readonly":"")+'>';
 }
 return '<div class="field'+(f.wide?" wide":"")+'"><label for="'+id+'">'+escape(f.label)+'</label>'+control+'</div>';
}
function controls(kind) {
 const p=period();
 const fields=kind==="period"?[[dateField("from","Период с",true),p.from],[dateField("to","По",true),p.to]]:
   kind==="week"?[[dateField("week","Начало недели",true),weekOf()]]:
    [[field("month","Месяц","month",[],required),monthOf()]];
 return '<form class="controlbar no-print" data-settings="yes">'+fields.map(([f,v])=>fieldControl(f,v,"filter")).join("")+'<button class="button" type="submit">Применить</button></form>';
}
const searchForm=()=>'<form class="controlbar no-print" data-search><div class="field"><label for="find">Поиск по журналу</label><input id="find" name="query" type="search" value="'+escape(search)+'"></div><button class="button" type="submit">Найти</button>'+(search?button("Сбросить","clear-search"):"")+'</form>';
const c=(label,key,type="text",extra={})=>({label,key,type,...extra});
function table(columns,rows,set="",empty="Пока нет записей."){
 if(!rows.length)return '<div class="tablebox empty">'+escape(empty)+'</div>';
 const head=columns.map(x=>'<th scope="col" class="'+(x.type==="number"||x.type==="money"?"num":"")+'">'+escape(x.label)+'</th>').join("")+(set?'<th class="no-print" scope="col">Действия</th>':"");
 const body=rows.map(r=>'<tr>'+columns.map(x=>{
   const cls=[x.type==="number"||x.type==="money"?"num":"",x.long?"long":""].filter(Boolean).join(" ");
   const value=typeof x.key==="function"?x.key(r):r[x.key];
   return '<td class="'+cls+'">'+(x.render?x.render(value,r):escape(fmt(value,x.type)))+'</td>';
 }).join("")+(set?'<td class="no-print"><div class="cell-action">'+button("Открыть","edit",{set,id:r.id})+'</div></td>':"")+'</tr>').join("");
 return '<div class="tablebox"><table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}
const problem=(label,key)=>c(label,key,"text",{render:s=>s?badge(s,"bad"):badge("OK","good")});
const badgeCol=(label,key)=>c(label,key,"text",{render:s=>badge(s,["В норме","OK","Отработана","Готово","В эксплуатации"].includes(s)?"good":["К закупке","Просрочено","В ремонте","Гарантия ≤ 30 дней","Минусовой остаток"].includes(s)?"warn":"")});
const metrics=(list,style="summary-strip")=>'<div class="'+style+'">'+list.map(([l,v,look])=>'<div class="metric '+(look||"")+'"><small>'+escape(l)+'</small><b>'+escape(v)+'</b></div>').join("")+'</div>';
const panel=(title,lst,link="",flavor="")=>'<section class="panel '+flavor+'"><div class="panel-heading"><h2>'+escape(title)+'</h2>'+(link?'<a href="#'+link+'">Открыть</a>':"")+'</div><dl class="metric-list">'+lst.map(([l,v])=>'<div><dt>'+escape(l)+'</dt><dd>'+escape(v)+'</dd></div>').join("")+'</dl></section>';
const employeeColumns=[c("ID","person"),c("ФИО",r=>whoName(r.person))];
const resultsByDay=(rows)=>rows.slice().sort((a,b)=>(b.day??b.since??"").localeCompare(a.day??a.since??""));
const recordRows=(set,ctx)=>{
 const rs={
  people:()=>db.people.map(r=>({...r,control:r.state==="Неактивен"?"":r.cycle==="Подработка"?"По внесённым сменам":r.cycle==="Не задан"?"Выберите цикл":!validDay(r.anchor)?"Укажите первый рабочий день":"OK"})),
  rates:()=>db.rates.map(r=>({...r,control:!db.people.some(p=>p.code===r.person)?"ID вне справочника":db.rates.filter(s=>s.person===r.person&&s.since===r.since).length>1?"Дубль даты":!validDay(r.since)||!(num(r.amount)>0)?"Проверьте ставку":"OK"})),
  shifts:()=>ctx.idx.rows, materials:()=>ctx.inventory.items,moves:()=>ctx.inventory.moves,equipment:()=>db.equipment.map(r=>({...r,control:equipmentCheck(r,db,ctx.day)})),
  volume:()=>ctx.product.rows,tasks:()=>db.tasks.map(r=>({...r,control:taskCheck(r,ctx.day)}))
 };
 return resultsByDay(rs[set]()).filter(r=>!search||Object.values(r).some(v=>String(v??"").toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru"))));
};
const registerColumns={
 people:[c("ID","code"),c("ФИО","name"),c("Участок","area"),c("Статус","state"),c("Работает с","since","date"),c("Цикл","cycle"),c("Первый рабочий день","anchor","date"),c("Контроль","control")],
 rates:[...employeeColumns,c("Действует с","since","date"),c("Ставка, ₽/ч","amount","money"),c("Контроль","control"),c("Комментарий","note","text",{long:true})],
 shifts:[c("Дата","day","date"),...employeeColumns,c("Участок","area"),c("Где работал",r=>r.remote?"Удалённо":"На ПФЦ"),badgeCol("Статус",r=>r.effective||r.status),
 c("Начало","start"),c("Конец","end"),c("Перерыв, мин","break","number"),c("Часы",r=>r.counted?r.minutes/60:null,"number"),c("Кого заменяет",r=>r.replaces?whoName(r.replaces):""),c("Начислено","amount","money"),problem("Проверка",r=>r.issue||r.replacementIssue||r.payIssue)],
 materials:[c("Код","code"),c("Материал","name"),c("Ед.","unit"),c("Остаток","balance","number"),c("Минимум","min","number"),c("Цель","target","number"),
 c("Расход за 30 дн.","use","number"),c("Запас, дней","days","number"),c("Уже заказано","ordered","number"),c("Ожидаем","expected","date"),c("Дозаказать","reorder","number"),badgeCol("Состояние","status")],
 moves:[c("Дата","day","date"),c("Код","code"),c("Операция","type"),c("Количество","qty","number"),c("Участок","area"),...employeeColumns,c("Комментарий","note","text",{long:true}),c("Движение","signed","number"),problem("Контроль","issue")],
 equipment:[c("Инв. №","code"),c("Тип","type"),c("Модель","model"),c("Серийный №","serial"),c("Участок","area"),badgeCol("Статус","status"),
 c("Гарантия до","warranty","date"),c("Куплено","purchased","date"),c("Цена","price","money"),c("Состояние","note","text",{long:true}),badgeCol("Проверка","control")],
 volume:[c("Дата","day","date"),c("Участок","area"),c("Выполнено","qty","number"),c("Людей в расчёте","workers","number"),c("Человеко-часы","hours","number"),c("Ед./человек","daily","number"),c("Ед./час","hourly","number"),problem("Проверка","issues")],
 tasks:[c("Дата","day","date"),c("Категория","type"),c("Задача","title","text",{long:true}),...employeeColumns,c("Приоритет","priority"),badgeCol("Статус","status"),c("Срок","due","date"),badgeCol("Контроль","control"),c("Результат","result","text",{long:true})]
};
function register(set,ctx) {
 const cfg=config[set];
 return heading(cfg.title,cfg.desc,button("Добавить","add",{set,look:"primary"}))+searchForm()+table(registerColumns[set],recordRows(set,ctx),set,search?"По этому запросу ничего не найдено.":"Журнал пуст. Добавьте первую запись.");
}
function calc(){
 const day=now(), p=period(),idx=resolveShifts(db,day);
 return {day,p,idx,inventory:stock(db,day),pay:payroll(idx,p.from,p.to),product:product(db,idx,p.from,p.to)};
}
function monthCalendar(ctx) {
 const first=monthOf()+"-01",d=new Date(first+"T00:00:00Z");
 const max=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 return calendar(db,ctx.idx,first,max);
}
function dashboard(ctx) {
 const {day,p,idx,pay,product,inventory}=ctx;
 const staff=db.people.filter(s=>s.state==="Работает");
 const planned=idx.rows.filter(s=>s.effective==="План"&&inPeriod(s.day,p.from,p.to));
 const bought=inventory.items.filter(s=>s.reorder>0);
 const cost=bought.reduce((n,r)=>n+(r.cost??0),0);
 const cov=coverage(db,monthCalendar(ctx));
 return heading("Оперативка ПФЦ","Смены, деньги, объём работ и состояние запасов за один взгляд.",links([["shifts","Внести смены"],["volume","Записать объём"]]))+controls("period")+
  '<section class="hero"><div class="hero-intro"><strong>Склад сегодня</strong><small>'+escape(dayLabel(day))+' · Москва</small></div>'+[
   ["Начислено за период",money(pay.amount),""],["Фактически отработано",decimal(pay.minutes/60)+" ч",""],["Позиций к закупке",decimal(bought.length,0),bought.length?"danger":""]
  ].map(([label,v,look])=>'<div class="metric '+look+'"><small>'+escape(label)+'</small><b>'+escape(v)+'</b></div>').join("")+'</section>'+
  '<div class="panels">'+
  panel("Сотрудники и графики",[
    ["Действующие сотрудники",staff.length],["На подработке",staff.filter(s=>s.cycle==="Подработка").length],["Часы запланированных смен",decimal(planned.reduce((n,s)=>n+(s.minutes??0),0)/60)],
    ["Дней ниже минимума за месяц",Object.values(db.settings.minimums).some(x=>x!=="")?cov.filter(d=>d.areas.some(a=>a.shortage>0)).length:"Задайте нормы"]],"coverage","staff")+
  panel("Объём и выработка",product.summary.map(s=>[s.area,decimal(s.enteredQty,0)+" "+s.unit]).concat([["Строки объёма к проверке",product.summary.reduce((n,s)=>n+s.issues,0)]]),"output","ops")+
  panel("Склад и закупки",[
    ["Сумма по указанным ценам",money(cost)],["Без начального остатка",inventory.items.filter(s=>s.balance==null).length],["Минусовые остатки",inventory.items.filter(s=>s.balance<0).length],["Ошибки в движении",inventory.moves.filter(s=>s.issue).length]],"purchases","stock")+
  panel("Начисления",[
    ["Смены с начислением",pay.paid],["Смены к проверке",pay.issues],["Смены без даты",pay.undated],["Из них за подработку",money(pay.rows.filter(s=>s.format==="Подработка").reduce((n,s)=>n+(s.amount??0),0))]],"pay","pay")+
  panel("Оборудование",EQUIPMENT.map(s=>[s,db.equipment.filter(e=>e.status===s).length]),"equipment","stock")+
  panel("Задачи",[["В работе",db.tasks.filter(s=>s.status==="В работе").length],["Просрочено",db.tasks.filter(s=>taskCheck(s,day)==="Просрочено").length],["Срок сегодня",db.tasks.filter(s=>taskCheck(s,day)==="Срок сегодня").length]],"tasks","task")+"</div>";
}
const markStyles={"П":"plan","Ф":"fact","В":"rest","О":"away","Н":"away","Б":"away","СВ":"away","ОТ":"away","З":"plan","ЗФ":"fact","ЗМ":"away","У":"remote","УФ":"remote"};
const legends={"П":"План","Ф":"Факт","В":"Выходной","О":"Отмена","Н":"Неявка","Б":"Больничный","СВ":"Согласованный выходной","ОТ":"Отпуск","З":"Замена","ЗФ":"Факт замены","ЗМ":"Заменён","У":"Удалённый план","УФ":"Удалённый факт"};
const markup=m=>m?'<span class="mark mark-'+markStyles[m]+'" title="'+legends[m]+'">'+m+'</span>':"";
function monthPage(ctx) {
 const cal=monthCalendar(ctx), onsite=new Set(["П","Ф","З","ЗФ"]);
 const dayHeads=cal.dates.map((day,i)=>'<th class="'+([0,6].includes(new Date(day+"T00:00:00Z").getUTCDay())?"weekend-head":"")+'" title="'+dayLabel(day)+'">'+(i+1)+'</th>').join("");
 const heads=cal.dates.map((_,i)=>"<th>"+cal.rows.filter(r=>onsite.has(r.marks[i])).length+"</th>").join("");
 const body=cal.rows.map(r=>'<tr><td class="person-cell">'+escape(r.person.name)+'</td><td>'+escape(r.person.code)+'</td><td>'+escape(r.person.cycle)+'</td><td>'+r.marks.filter(m=>onsite.has(m)).length+'</td>'+r.marks.map(m=>'<td>'+markup(m)+'</td>').join("")+'</tr>').join("");
 return heading("График на месяц","Циклы, подтверждённые выходы и отклонения. В итог входят выходы на ПФЦ.",button("Печать","print"))+controls("month")+
  '<div class="legend">'+Object.entries(legends).map(([m,l])=>'<span>'+markup(m)+escape(l)+'</span>').join("")+'</div>'+
  (cal.rows.length?'<div class="tablebox calendar"><table><thead><tr><th class="person-cell" colspan="4">Всего выходят</th>'+heads+'</tr><tr><th class="person-cell">ФИО</th><th>ID</th><th>Цикл</th><th>Выходов</th>'+dayHeads+'</tr></thead><tbody>'+body+'</tbody></table></div>':'<div class="tablebox empty">Добавьте сотрудников и назначьте цикл или внесите смены.</div>');
}
function weekPage(ctx) {
 const week=weekOf(),cal=calendar(db,ctx.idx,week,7);
 const columns=[c("Дата",r=>dayLabel(r.day)),c("Время",r=>r.start&&r.end?r.start+"–"+r.end+(r.end<r.start?" (+1 день)":""):"Время уточняется"),c("ID","person"),c("ФИО","name"),c("Участок","area"),
  c("Примечание",r=>[r.remote?"Удалённо":"",r.replaces&&!r.replacementIssue?"Замена":""].filter(Boolean).join(" · "))];
 return heading("График на неделю",dateLabel(week)+" — "+dateLabel(daysAfter(week,6))+" · Московское время",button("Печать / PDF","print"))+controls("week")+table(columns,cal.entries,"","На эту неделю смен пока нет.");
}
function coveragePage(ctx) {
 const cov=coverage(db,monthCalendar(ctx));
 const headers=[c("Дата",r=>dayLabel(r.day)),...AREAS.map(a=>c(a,r=>r.areas.find(x=>x.area===a),"text",{render:x=>badge(x.minimum==null?String(x.count):x.count+" / "+x.minimum,x.shortage>0?"bad":x.minimum==null?"":"good")})),c("Не хватает",r=>r.areas.some(x=>x.minimum!=null)?r.areas.reduce((n,x)=>n+(x.shortage??0),0):null,"number")];
 return heading("Покрытие по участкам","На ПФЦ: назначено / минимум. Удалённая работа исключена.",links([["settings","Задать минимум"]]))+controls("month")+table(headers,cov);
}
function payPage(ctx) {
 const p=ctx.pay;
 return heading("Фонд оплаты труда","Базовое почасовое начисление по отработанным сменам.",links([["rates","Ставки"],["shifts","Смены"]]))+controls("period")+
 metrics([["Начислено",money(p.amount)],["Часы корректных смен",decimal(p.minutes/60,2)],["Смены с начислением",p.paid],["К проверке",p.issues+p.undated,p.issues||p.undated?"danger":""]])+
 table([c("ID","id"),c("ФИО","name"),c("Смен","count","number"),c("Часы",r=>r.minutes/60,"number"),c("Начислено",r=>r.paid?r.amount:null,"money"),c("К проверке","issues","number")],p.groups)+
 (p.rows.some(s=>s.payIssue)?'<h2 class="section-title">Смены без начисления</h2>'+table([c("Дата","day","date"),...employeeColumns,problem("Причина","payIssue")],p.rows.filter(s=>s.payIssue),"shifts"):"");
}
function purchasesPage(ctx){
 const rows=ctx.inventory.items.filter(r=>r.reorder>0||num(r.ordered)>0);
 return heading("К закупке","Дозаказ до целевого запаса с учётом уже заказанного.",links([["materials","Расходники"]]))+
 table([c("Код","code"),c("Материал","name"),c("Ед.","unit"),c("Остаток","balance","number"),c("Уже заказано","ordered","number"),c("Дозаказать","reorder","number"),
 c("Сумма","cost","money"),c("Поставка","expected","date"),c("Просрочка поставки",r=>r.expected&&r.expected<ctx.day&&num(r.ordered)>0?"Задерживается":"", "text",{render:s=>s?badge(s,"bad"):"—"}),c("Поставщик","supplier")],rows,"materials","К закупке ничего нет.");
}
function outputPage(ctx) {
 return heading("Выработка по участкам","Общий объём и число людей за день. Почасовой показатель использует только дни с известными часами.",links([["volume","Внести объём"],["plans","План загрузки"]]))+controls("period")+
 table([c("Участок","area"),c("Ед.","unit"),c("Дней","days","number"),c("Объём","qty","number"),c("Человеко-дни","personDays","number"),c("Учтённые часы","hours","number"),c("На человека в день","daily","number"),c("На человеко-час","hourly","number"),
 c("За 3 ч",r=>projection(r,3),"number"),c("За 4 ч",r=>projection(r,4),"number"),
 c("За полдня",r=>projection(r,num(db.settings.fullHours[r.area])/2),"number"),
 c("За полный день",r=>projection(r,num(db.settings.fullHours[r.area])),"number"),
 c("Часы подработки","partTime","number"),c("К проверке","issues","number")],ctx.product.summary);
}
function projection(record,hours){
 const full=num(db.settings.fullHours[record.area]);
 const pace=record.hourly??(full>0&&record.daily!=null?record.daily/full:null);
 return pace!=null&&hours>0?pace*hours:null;
}
function workBacklog(ctx,row) {
 const previous=db.plans.find(p=>p.area===row.area&&p.day===daysAfter(row.day,-1));
 if (!previous) return "";
 const done=ctx.product.rows.find(s=>s.area===row.area&&s.day===previous.day&&(!s.issues||s.issues==="Укажите число людей"));
 return done?Math.max(0,(num(previous.qty)??0)+(num(previous.backlog)??0)-done.qty):"";
}
function plansPage(ctx) {
 const from=weekOf(),cal=calendar(db,ctx.idx,from,7),cov=coverage(db,cal);
 const rows=cal.dates.flatMap(day=>AREAS.map(area=>{
   const saved=db.plans.find(r=>r.day===day&&r.area===area);
   const base=ctx.product.summary.find(s=>s.area===area);
   const plan=saved?workloadPlan({...saved,fullHours:saved.fullHours||db.settings.fullHours[area]},base):{};
   const onSite=cov.find(d=>d.day===day).areas.find(a=>a.area===area);
   const actual=ctx.product.rows.find(s=>s.area===area&&s.day===day&&!s.issues)?.qty;
   return {id:saved?.id,day,area,baseline:base?.daily,...plan,actual,assigned:onSite.hours,missing:plan.hoursNeeded!=null?Math.max(0,plan.hoursNeeded-onSite.hours-(num(saved?.extraHours)??0)):null,
     needTime:onSite.withoutTime,remainder:plan.qty!=null&&actual!=null?Math.max(plan.qty-actual,0):null};
 }));
 const cols=[c("Дата",r=>dayLabel(r.day)),c("Участок","area"),c("План + остаток","qty","number"),c("Нужно людей","people","number"),c("Нужно часов","hoursNeeded","number"),c("В графике, ч","assigned","number"),
 c("Часы к усилению","missing","number"),c("Выходы без времени","needTime","number"),c("Закрыто","actual","number"),c("Осталось","remainder","number"),
 c("План",r=>r,"text",{render:r=>r.id?button("Открыть","edit",{set:"plans",id:r.id}):'<button class="button" type="button" data-action="add" data-set="plans" data-day="'+escape(r.day)+'" data-area="'+escape(r.area)+'">Указать</button>'})];
 return heading("План на 7 дней","Введите ожидаемый объём и входящий остаток. Сравните с часами персонала по графику.",button("Добавить план","add",{set:"plans",look:"primary"}))+controls("week")+table(cols,rows);
}
function checkPage(ctx) {
 const issues=[
  ...ctx.idx.rows.filter(r=>r.issue||r.replacementIssue||r.payIssue).map(r=>({set:"shifts",label:"Смены",id:r.id,object:r.name,day:r.day,issue:r.issue||r.replacementIssue||r.payIssue})),
  ...ctx.inventory.moves.filter(r=>r.issue).map(r=>({set:"moves",label:"Движение",id:r.id,object:r.code,day:r.day,issue:r.issue})),
  ...ctx.product.rows.filter(r=>r.issues).map(r=>({set:"volume",label:"Объём работ",id:r.id,object:r.area,day:r.day,issue:r.issues})),
  ...db.tasks.filter(r=>["Просрочено","Укажите срок"].includes(taskCheck(r,ctx.day))).map(r=>({set:"tasks",label:"Задачи",id:r.id,object:r.title,day:r.due||r.day,issue:taskCheck(r,ctx.day)}))
 ];
 return heading("К проверке","Записи, которые нужно проверить перед закрытием дня или выплатой.")+
  table([c("Журнал","label"),c("Дата","day","date"),c("Запись","object","text",{long:true}),problem("Что проверить","issue"),c("Действия",r=>r,"text",{render:r=>button("Открыть","edit",{set:r.set,id:r.id})})],resultsByDay(issues),"","Нет записей к проверке.");
}
function reportsPage(ctx){
 const moves=[];
 for(const r of ctx.inventory.moves.filter(x=>!x.issue&&inPeriod(x.day,ctx.p.from,ctx.p.to))){
   const existing=moves.find(x=>x.code===r.code&&x.type===r.type);
   if(existing)existing.qty+=num(r.qty);else moves.push({code:r.code,type:r.type,qty:num(r.qty)});
 }
 const hours=[];
 for(const s of ctx.idx.rows.filter(x=>inPeriod(x.day,ctx.p.from,ctx.p.to)&&x.counted)){
   const row=hours.find(r=>r.person===s.person&&r.status===s.status);
   if(row)row.hours+=(s.minutes??0)/60;else hours.push({person:s.person,status:s.status,hours:(s.minutes??0)/60});
 }
 return heading("Сводные","Движение материалов по операциям и часы сотрудников по статусам.")+controls("period")+
 '<h2 class="section-title">Расходники</h2>'+table([c("Код","code"),c("Операция","type"),c("Количество","qty","number")],moves)+
 '<h2 class="section-title">Часы по сотрудникам</h2>'+table([...employeeColumns,c("Статус","status"),c("Часы","hours","number")],hours)+
 '<h2 class="section-title">Стоимость обработки</h2>'+table([c("Участок","area"),c("Начислено","pay","money"),c("Записано ШК","enteredQty","number"),
 c("За 1 000 ШК",r=>r.enteredQty&&r.pay&&!r.missingPay?r.pay*1000/r.enteredQty:null,"money"),c("Смены без начисления","missingPay","number")],ctx.product.summary.filter(r=>r.area!==AREAS[0]));
}
function settingsPage() {
 const min=AREAS.map((a,i)=>[numberField("min"+i,a),db.settings.minimums[a]]);
 const full=AREAS.map((a,i)=>[field("full"+i,a,"number",[],{min:.01,max:24}),db.settings.fullHours[a]]);
 const profileFields=[field("url","Адрес проекта Supabase","url",[],required),field("key","Публичный ключ","text",[],required),field("workspace","UUID рабочей базы","text",[],required)];
 const loginFields=[field("email","Рабочая почта","email",[],required),field("password","Пароль","password",[],required)];
 return heading("Настройки и данные","Минимум сотрудников, импорт из Google Таблиц и резервные копии.")+
 '<div class="panels"><section class="panel staff"><div class="panel-heading"><h2>Минимум персонала</h2></div><div class="settings-body"><form data-minimum>'+
 min.map(([f,v])=>fieldControl(f,v,"min")).join("")+'<h3>Часов в полном рабочем дне</h3>'+
 full.map(([f,v])=>fieldControl(f,v,"min")).join("")+'<button class="button primary" type="submit">Сохранить</button></form></div></section>'+
 '<section class="panel ops"><div class="panel-heading"><h2>Перенос и резервные копии</h2></div><div class="settings-body"><p>Скачайте всю Google-таблицу в формате Excel (.xlsx) и выберите её здесь. Переносятся исходные записи, отчёты пересчитываются.</p><div class="actions">'+button("Импорт Excel / JSON","import")+button("Скачать копию JSON","backup")+'</div></div></section>'+
 '<section class="panel task"><div class="panel-heading"><h2>Общая база</h2></div><div class="settings-body">'+(connection?
 '<p>Подключена общая база. Записи открываются после входа.</p>'+button("Обновить из базы","reload-shared")+button("Выйти","disconnect"):
 '<p>Сейчас записи доступны на этом устройстве. После настройки общей базы войдите рабочей учётной записью.</p><form data-connect>'+profileFields.map(f=>fieldControl(f,profile?.[f.key],"shared")).join("")+loginFields.map(f=>fieldControl(f,"","shared")).join("")+'<button class="button primary" type="submit">Подключиться</button></form>')+'</div></section></div>';
}
const pages={home:dashboard,month:monthPage,week:weekPage,coverage:coveragePage,pay:payPage,purchases:purchasesPage,output:outputPage,plans:plansPage,reports:reportsPage,checks:checkPage,settings:settingsPage};
function render(){
 if(!labels[route])route="home";
 $("#crumb").textContent=labels[route];
 setStatus(connection?"Общая база":"На этом устройстве");
 $("#nav").innerHTML=groups.map(([label,nav])=>(label?'<div class="group">'+escape(label)+'</div>':"")+nav.map(([key,title,color])=>'<a class="navlink" href="#'+key+'"'+(key===route?' aria-current="page"':'')+'><span class="navmark '+color+'" aria-hidden="true"></span>'+escape(title)+'</a>').join("")).join("");
 const ctx=calc();
 $("#main").innerHTML=pages[route]?pages[route](ctx):register(route,ctx);
}
function editor(set,id,defaults={}){
 const cfg=config[set];
 if(!cfg)return;
 const existing=db[set].find(r=>r.id===id);
 const dialog=$("#editor");
 const row=existing??{...cfg.defaults,...defaults};
 const title=(existing?"Редактировать":"Добавить")+" · "+cfg.singular;
 dialog.innerHTML='<form data-editor data-set="'+set+'" data-id="'+escape(id??"")+'"><div class="dialog-top"><h2 id="editor-title">'+escape(title)+'</h2>'+button("Закрыть","close")+'</div>'+
  '<div class="dialog-fields">'+cfg.fields.map(f=>fieldControl({...f,readonly:existing&&cfg.idKey===f.key&&["people","materials"].includes(set)},row[f.key])).join("")+'</div><p class="error-box" role="alert"></p><div class="dialog-foot">'+
  (existing?button("Удалить","remove",{set,id,look:"danger"}):"")+'<button type="submit" class="button primary">Сохранить</button></div></form>';
 dialog.showModal();
}
function recordError(set,row,existingId){
 const other=(same)=>db[set].some(r=>r.id!==existingId&&same(r));
 if(config[set].idKey&&other(r=>r.code===row.code))return "Этот идентификатор уже используется.";
 if(set==="rates"&&other(r=>r.person===row.person&&r.since===row.since))return "На эту дату ставка уже задана.";
 if(["volume","plans"].includes(set)&&other(r=>r.day===row.day&&r.area===row.area))return "На эту дату по участку уже есть запись.";
 if(set==="moves"&&row.type==="Начальный остаток"&&other(r=>r.code===row.code&&r.type==="Начальный остаток"))return "Начальный остаток уже внесён.";
 if(set==="moves"&&row.type!=="Начальный остаток"&&!(num(row.qty)>0))return "Укажите количество больше нуля.";
 if(set==="shifts"&&row.replaces===row.person)return "Укажите другого сотрудника для замены.";
 if(set==="people"&&["2/2","3/3","4/4","5/2"].includes(row.cycle)&&!row.anchor)return "Укажите первый рабочий день цикла.";
 return "";
}
function download(){
 const url=URL.createObjectURL(new Blob([JSON.stringify(db,null,2)],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download="PFC-"+now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
document.addEventListener("click",async event=>{
 const b=event.target.closest("[data-action]");
 if(!b)return;
 const set=b.dataset.set,id=b.dataset.id;
 switch(b.dataset.action){
   case "add":{
     const defaults={};
     if(b.dataset.day) defaults.day=b.dataset.day;
     if(b.dataset.area) defaults.area=b.dataset.area;
     if(set==="plans"&&defaults.day&&defaults.area)defaults.backlog=workBacklog(calc(),defaults);
     editor(set,null,defaults);break;
   }
   case "edit":editor(set,id);break;
   case "close":$("#editor").close();break;
   case "print":print();break;
   case "clear-search":search="";render();break;
   case "backup":download();break;
   case "import":$("#import-file").click();break;
   case "remove":{
     const row=db[set].find(x=>x.id===id);
     if(!row)return;
     if(set==="people"&&[...db.shifts,...db.rates,...db.tasks,...db.moves].some(x=>x.person===row.code||x.replaces===row.code)){notify("У сотрудника есть связанные записи. Выберите статус «Неактивен».");return;}
     if(set==="materials"&&db.moves.some(x=>x.code===row.code)){notify("Для материала есть операции движения.");return;}
     if(!confirm("Удалить запись?"))return;
     if(await save({...db,[set]:db[set].filter(x=>x.id!==id)},"Запись удалена"))$("#editor").close();
     break;
   }
   case "disconnect":connection=null;sharedRevision=null;db=fromStorage(STORAGE,null)?normalize(fromStorage(STORAGE,null)):newData();render();notify("Открыты локальные данные");break;
   case "reload-shared":
     try{const cloud=await connection.load();db=normalize(cloud.payload);sharedRevision=cloud.revision;render();notify("Загружены актуальные записи");}catch(e){notify(e.message);}break;
 }
});
document.addEventListener("submit",async event=>{
 const form=event.target;
 if(!form.matches("[data-settings],[data-minimum],[data-search],[data-editor],[data-connect]"))return;
 event.preventDefault();
 const data=Object.fromEntries(new FormData(form));
 if(form.hasAttribute("data-search")){search=text(data.query);render();return;}
 if(form.hasAttribute("data-settings")){
   if(data.from&&data.to&&data.from>data.to){notify("Конец периода раньше начала");return;}
   await save({...db,settings:{...db.settings,...data}},"");return;
 }
 if(form.hasAttribute("data-minimum")){
   const minimums=Object.fromEntries(AREAS.map((a,i)=>[a,data["min"+i]===""?"":Math.max(0,Math.floor(num(data["min"+i])))]));
   const fullHours=Object.fromEntries(AREAS.map((a,i)=>[a,data["full"+i]===""?"":num(data["full"+i])]));
   await save({...db,settings:{...db.settings,minimums,fullHours}});return;
 }
 if(form.hasAttribute("data-connect")){
   try {
     setStatus("Подключаемся…");
     const transport=await openConnection(data);
     const remote=await transport.load();
     const clean=normalize(remote.payload);
     profile={url:data.url,key:data.key,workspace:data.workspace};
     localStorage.setItem(CONNECTION,JSON.stringify(profile));
     connection=transport;db=clean;sharedRevision=remote.revision;render();notify("Общая база подключена");
   }catch(error){setStatus("На этом устройстве");notify(error.message);}
   return;
 }
 const {set,id}=form.dataset,row={id:id||addId(),...Object.fromEntries(Object.entries(data).map(([k,v])=>[k,text(v)]))};
 const reason=recordError(set,row,id);
 if(reason){form.querySelector(".error-box").textContent=reason;return;}
 const items=id?db[set].map(r=>r.id===id?row:r):[...db[set],row];
 const submit=form.querySelector('button[type="submit"]');submit.disabled=true;
 if(await save({...db,[set]:items}))$("#editor").close();else submit.disabled=false;
});
$("#import-file").addEventListener("change",async event=>{
 const file=event.target.files[0];event.target.value="";
 if(!file)return;
 try{
   const excel=file.name.toLowerCase().endsWith(".xlsx");
   const loaded=excel?await importWorkbook(file):{db:normalize(JSON.parse(await file.text()))};
   const count=Object.keys(config).reduce((n,k)=>n+loaded.db[k].length,0);
   if(!confirm("Заменить текущий набор данных импортом? Записей в файле: "+count+"."))return;
   await save(loaded.db,"Импортировано записей: "+count);
 }catch(error){notify(error instanceof SyntaxError?"Повреждён файл JSON.":error.message);}
});
$("#menu").addEventListener("click",()=>{
 const opened=$(".sidebar").classList.toggle("open");$("#menu").setAttribute("aria-expanded",String(opened));
});
window.addEventListener("hashchange",()=>{
 route=location.hash.slice(1)||"home";search="";$(".sidebar").classList.remove("open");$("#menu").setAttribute("aria-expanded","false");render();window.scrollTo(0,0);
});
render();
