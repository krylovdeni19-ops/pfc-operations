import {AREAS,CYCLES,SHIFT_STATUS,MOVEMENT,EQUIPMENT,TASK_STATUS,ABSENT,addId,text,num,validDay,daysAfter,today,inPeriod,unitFor,newData,normalize,resolveShifts,calendar,coverage,payroll,stock,product,taskCheck,equipmentCheck,workloadPlan,minutesBetween} from "./model.mjs?v=local";
import {importWorkbook} from "./import.mjs?v=local";
import {openConnection} from "./sync.mjs?v=local";

const $ = s=>document.querySelector(s);
const STORAGE="pfc-operations-v1", CONNECTION="pfc-connection-v1", SESSION="pfc-session-v1";
// Supabase's publishable key is public. Workspace policies control record access.
const PROJECT_PROFILE={
 url:"https://jgcxqcnehumrvrftagzi.supabase.co",
 key:"sb_publishable_sZ2ODcoZ4zHQYmpdnsgONA_AYk78BTD",
 workspace:"21305f13-3b66-456e-9836-1bb5e3f1f9bd"
};
const fromStorage=(key,fallback)=>{try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}};
function localData(){
 try{const local=fromStorage(STORAGE,null);return local?normalize(local):newData();}catch{return newData();}
}
let db=localData();
let search="",toastTimer,connection=null,sharedRevision=null;
let connecting=false,sharedWrite=false,sharedRead=false,syncProblem="",activeSessionId="";
let calendarMode="month", calendarDay="", calendarMonth="", installPrompt;
let staffingInput={area:AREAS[1],qty:"",shiftHours:"",extraHours:""};
let closeDate="", closingSave=false;
const volumeDrafts=new Map();
let profile=fromStorage(CONNECTION,PROJECT_PROFILE);
let reconnect=Boolean(profile&&fromStorage(SESSION,null));
const routeFromHash=()=>["#shifts","#week"].includes(location.hash)?"month":location.hash.slice(1)||"home";
let route = routeFromHash();
const escape = s=>String(s??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const dateLabel=d=>validDay(d)?d.split("-").reverse().join("."):"—";
const shortDayFormat=new Intl.DateTimeFormat("ru",{weekday:"short",day:"2-digit",month:"2-digit",timeZone:"UTC"});
const dayLabel=d=>validDay(d)?shortDayFormat.format(new Date(d+"T00:00:00Z")):"—";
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
 ["Сотрудники и графики",[["day-close","Закрыть день","staff"],["month","График на месяц","staff"],["people","Сотрудники","staff"],["coverage","Покрытие","staff"]]],
 ["Склад и техника",[["materials","Расходники","stock"],["moves","Движение расходников","stock"],["purchases","К закупке","stock"],["equipment","Оборудование","stock"]]],
 ["Оплата",[["pay","ФОТ","pay"],["rates","Ставки","pay"]]],
 ["Объём и выработка",[["volume","Объём работ","ops"],["output","Выработка","ops"],["plans","План на 7 дней","ops"],["reports","Сводные","ops"]]],
 ["Контроль",[["tasks","Задачи","task"],["checks","К проверке","task"]]]
];
const labels=Object.fromEntries(groups.flatMap(g=>g[1].map(([key,title])=>[key,title])));
labels.settings="Настройки и данные";
const pageTones=Object.fromEntries(groups.flatMap(([,items])=>items.map(([id,,tone])=>[id,tone])));
const iconPaths={
 home:"M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
 month:"M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-14 5h3m4 0h3m-10 3h3",
 people:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-2-12a4 4 0 0 1 0 8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
 coverage:"M4 20V4m0 16h16M8 16v-3m4 3V8m4 8v-5m4 5V6",
 materials:"m12 3 9 5-9 5-9-5 9-5Zm-9 5v8l9 5 9-5V8m-9 5v8M7.5 5.5l9 5",
 moves:"M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4",
 purchases:"M3 4h3l3 11h10l2-8H7m3 13h.01m8 0h.01",
 equipment:"M7 3h10v18H7z M10 17h4m-4-10h4",
 pay:"M3 6h18v13H3z M3 10h18m-14 5h4",
 rates:"M12 3v18m4-15H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H8",
 volume:"M3 20h18M6 17v-6m6 6V7m6 10V4",
 output:"m3 17 6-6 4 4 7-9m-6 0h6v6",
 plans:"M8 5H5v16h14V5h-3M8 3h8v4H8z M8 12h8m-8 4h6",
 reports:"M5 3h10l4 4v14H5z M14 3v5h5m-10 4h6m-6 4h6",
 tasks:"M4 5h16v15H4z m4 8 3 3 5-6",
 "day-close":"M8 5H5v16h14V5h-3M8 3h8v4H8z m1 8 2 2 4-4",
 checks:"m12 3 9 4v5c0 4-4 7-9 9-5-2-9-5-9-9V7l9-4Zm0 5v5m0 3h.01",
 settings:"M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-1-5h2l1 3 2 1 3-1 2 3-2 2v2l2 2-2 3-3-1-2 1-1 3h-2l-1-3-2-1-3 1-2-3 2-2v-2L3 9l2-3 3 1 2-1 1-3Z",
 more:"M5 12h.01m7 0h.01m7 0h.01",
 clock:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2",
 arrow:"M5 12h14m-6-6 6 6-6 6",left:"m15 6-6 6 6 6",right:"m9 6 6 6-6 6",
 install:"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"
};
const icon=key=>'<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="'+(key==="more"?3.5:1.75)+'" stroke-linecap="round" stroke-linejoin="round"><path d="'+iconPaths[key]+'"/></svg>';
const mobilePages=[["home","Обзор"],["month","График"],["materials","Склад"],["pay","ФОТ"]];
const mobileRoots={people:"month",coverage:"month",moves:"materials",purchases:"materials",equipment:"materials",rates:"pay"};
const navLink=(key,title,color="")=>'<a class="navlink '+color+'" href="#'+key+'"'+(key===route?' aria-current="page"':'')+'>'+icon(key)+'<span>'+escape(title)+'</span></a>';
function notify(message) {
 const toast=$("#toast");toast.textContent=message;toast.hidden=false;
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},4100);
}
function setStatus(s){
 const status=$("#store-state");
 status.textContent=s;
 status.setAttribute("data-connection",connection?"shared":"local");
}
function sharedStatus(){
 return connecting?"Подключаемся…":syncProblem?"Общая база · "+syncProblem:connection?"Общая база":reconnect?"Общая база · вход":"На этом устройстве";
}
function clearRemembered(id){
 if(!id||fromStorage(SESSION,null)?.id===id){
  try{localStorage.removeItem(SESSION);}catch{}
 }
}
function sessionVault(id,settings,restoring){
 let persist=restoring,pending=null;
 const matches=s=>s?.id===id&&s.url===settings.url&&s.workspace===settings.workspace;
 const read=()=>{const saved=fromStorage(SESSION,null);return matches(saved)?saved.session:null;};
 return {
  read:()=>persist?read():pending,
  write(session){
   if(!persist){pending=session;return;}
   if(!read())throw Object.assign(new Error("Войдите в общую базу заново."),{code:"SESSION_EXPIRED"});
   localStorage.setItem(SESSION,JSON.stringify({id,url:settings.url,workspace:settings.workspace,session}));
  },
  remember(){
   localStorage.setItem(SESSION,JSON.stringify({id,url:settings.url,workspace:settings.workspace,session:pending}));
   persist=true;pending=null;
  }
 };
}
async function connectShared(data,restore=false){
 if(connecting||sharedWrite||connection)return;
 const nextProfile={url:data.url,key:data.key,workspace:data.workspace};
 const remembered=restore?fromStorage(SESSION,null):null;
 if(restore&&!remembered)return;
 const id=restore?remembered.id:data.remember?addId():"";
 const vault=id?sessionVault(id,nextProfile,restore):undefined;
 let connected=false;
 connecting=true;
 setStatus(sharedStatus());
 try {
  const transport=await openConnection(data,vault),remote=await transport.load();
  const clean=normalize(remote.payload);
  if(!restore){
   localStorage.setItem(CONNECTION,JSON.stringify(nextProfile));
   if(vault)vault.remember();else clearRemembered();
  }
  profile=nextProfile;activeSessionId=id;connection=transport;db=clean;sharedRevision=remote.revision;connected=true;
  reconnect=Boolean(id);syncProblem="";volumeDrafts.clear();
  if(!restore)notify("Общая база подключена");
 }catch(error){
  if(restore&&(error.code==="SESSION_EXPIRED"||error.code==="WORKSPACE_ACCESS"))clearRemembered(id);
  syncProblem=restore?(error.code==="SESSION_EXPIRED"||error.code==="WORKSPACE_ACCESS"?"войдите заново":"нет связи"):"";
  if(!restore)notify(error.message);
 }finally{connecting=false;if(connected||restore)render();else setStatus(sharedStatus());}
}
function editableInProgress(){
 return $("#editor").open||document.activeElement?.matches("main input, main select, main textarea")||
  (route==="day-close"&&volumeDrafts.has(closeDate||now()));
}
async function refreshShared(manual=false){
 if(!connection||sharedRead||sharedWrite||(!manual&&editableInProgress()))return;
 const current=connection,revision=sharedRevision;
 sharedRead=true;
 try {
  const latest=await current.revision();
  if(latest!==revision){
   const cloud=await current.load();
   if(connection!==current||sharedWrite||sharedRevision!==revision||(!manual&&editableInProgress()))return;
   db=normalize(cloud.payload);sharedRevision=cloud.revision;syncProblem="";render();
  }else if(connection===current){syncProblem="";setStatus(sharedStatus());}
  if(manual&&connection===current)notify("Загружены актуальные записи");
 }catch(error){
  if(connection!==current)return;
  if(error.code==="SESSION_EXPIRED"||error.code==="WORKSPACE_ACCESS"){
   clearRemembered(activeSessionId||undefined);
   activeSessionId="";connection=null;sharedRevision=null;db=localData();volumeDrafts.clear();
   if($("#editor").open)$("#editor").close();
   reconnect=true;syncProblem="войдите заново";render();
  }else{syncProblem="нет связи";setStatus(sharedStatus());}
  if(manual)notify(error.message);
 }finally{sharedRead=false;}
}
function onReturnToApp(){
 if(document.visibilityState==="hidden")return;
 if(connection)void refreshShared();
 else if(reconnect&&profile&&fromStorage(SESSION,null))void connectShared(profile,true);
}
async function save(next,message="Сохранено") {
  if(connecting||(!connection&&reconnect)){notify("Подключитесь к общей базе, чтобы сохранить запись.");return false;}
  if (connection) {
    if(sharedWrite){notify("Подождите завершения сохранения.");return false;}
    const current=connection;
    sharedWrite=true;
    try {
      const revision=await current.save(next,sharedRevision);
      if(connection!==current)return false;
      sharedRevision=revision;syncProblem="";
    }catch(error){notify(error.message);return false;}
    finally{sharedWrite=false;}
  } else {
    try{localStorage.setItem(STORAGE,JSON.stringify(next));}
    catch{notify("Браузер не смог сохранить данные. Проверьте доступное место.");return false;}
  }
  db=next;render();if(message)notify(message);return true;
}
const whoName=code=>db.people.find(p=>p.code===code)?.name||code||"";
const links=(pages)=>pages.map(([r,s])=>'<a class="button" href="#'+r+'">'+escape(s)+'</a>').join("");
function heading(title,description="",buttons=""){
 return '<div class="viewhead"><div class="viewhead-intro"><span class="viewhead-icon" aria-hidden="true">'+icon(route)+'</span><div><h1>'+escape(title)+'</h1>'+(description?'<p>'+escape(description)+'</p>':"")+'</div></div><div class="actions no-print">'+buttons+'</div></div>';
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
   control='<input id="'+id+'" name="'+f.key+'" type="'+f.type+'" value="'+escape(current)+'"'+ro+extra+(f.readonly?" readonly":"")+(f.autocomplete?' autocomplete="'+f.autocomplete+'"':"")+'>';
 }
 return '<div class="field'+(f.wide?" wide":"")+'"><label for="'+id+'">'+escape(f.label)+'</label>'+control+'</div>';
}
function controls(kind,chosenMonth=monthOf()) {
 const p=period();
 const fields=kind==="period"?[[dateField("from","Период с",true),p.from],[dateField("to","По",true),p.to]]:
   kind==="week"?[[dateField("week","Начало недели",true),weekOf()]]:
    [[field("month","Месяц","month",[],required),chosenMonth]];
 return '<form class="controlbar filter-bar filter-'+kind+' no-print" data-settings="yes">'+fields.map(([f,v])=>fieldControl(f,v,"filter")).join("")+'<button class="button" type="submit">Применить</button></form>';
}
const searchForm=count=>'<form class="controlbar search-bar no-print" data-search><div class="field"><label for="find">Поиск по журналу</label><input id="find" name="query" type="search" value="'+escape(search)+'"></div><button class="button" type="submit">Найти</button>'+(search?button("Сбросить","clear-search"):"")+'<span class="register-count">Записей '+decimal(count,0)+'</span></form>';
const c=(label,key,type="text",extra={})=>({label,key,type,...extra});
function table(columns,rows,set="",empty="Пока нет записей.",mobile={}){
 if(!rows.length)return '<div class="tablebox empty register-empty">'+icon(route)+'<p>'+escape(empty)+'</p></div>';
 const head=columns.map(x=>'<th scope="col" class="'+(x.type==="number"||x.type==="money"?"num":"")+'">'+escape(x.label)+'</th>').join("")+(set?'<th class="no-print" scope="col">Действия</th>':"");
 const titleColumn=columns.find(x=>x.label===mobile.title)??columns[0];
 const featured=mobile.featured??columns.filter(x=>x!==titleColumn&&!x.action).slice(0,3).map(x=>x.label);
 const rowData=rows.map(r=>({
   edit:set?button("Открыть","edit",{set,id:r.id}):"",
   cells:columns.map(column=>{
     const value=typeof column.key==="function"?column.key(r):r[column.key];
     return {column,html:column.render?column.render(value,r):escape(fmt(value,column.type))};
   })
 }));
 const body=rowData.map(({cells,edit})=>'<tr>'+cells.map(({column:x,html})=>{
   const cls=[x.type==="number"||x.type==="money"?"num":"",x.long?"long":""].filter(Boolean).join(" ");
   const tag=x===titleColumn?"th":"td";
   return '<'+tag+(tag==="th"?' scope="row"':"")+' class="'+cls+'">'+html+'</'+tag+'>';
 }).join("")+(edit?'<td class="no-print"><div class="cell-action">'+edit+'</div></td>':"")+'</tr>').join("");
 const pairs=items=>items.length?'<dl class="record-fields">'+items.map(({column,html})=>'<div><dt>'+escape(column.label)+'</dt><dd>'+html+'</dd></div>').join("")+'</dl>':"";
 const cards=rowData.map(({cells,edit})=>{
   const title=cells.find(x=>x.column===titleColumn).html;
   const fields=cells.filter(x=>x.column!==titleColumn&&!x.column.action&&x.html!=="—");
   const primary=fields.filter(x=>featured.includes(x.column.label));
   const details=fields.filter(x=>!featured.includes(x.column.label));
   const action=edit||cells.find(x=>x.column.action)?.html;
   return '<li class="record-card"><div class="record-top"><strong>'+title+'</strong>'+(action?'<div class="record-action">'+action+'</div>':"")+'</div>'+pairs(primary)+
     (details.length?'<details class="record-details"><summary>Подробнее</summary>'+pairs(details)+'</details>':"")+'</li>';
 }).join("");
 return '<div class="tablebox responsive-table"'+(columns.length>6?' tabindex="0" role="region" aria-label="Таблица данных"':"")+'><table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div><ul class="record-list no-print">'+cards+'</ul>';
}
const problem=(label,key)=>c(label,key,"text",{render:s=>s?badge(s,"bad"):badge("OK","good")});
const badgeCol=(label,key)=>c(label,key,"text",{render:s=>badge(s,["В норме","OK","Отработана","Готово","В эксплуатации"].includes(s)?"good":["К закупке","Просрочено","В ремонте","Гарантия ≤ 30 дней","Минусовой остаток"].includes(s)?"warn":"")});
const metrics=(list,style="summary-strip")=>'<div class="'+style+'">'+list.map(([l,v,look])=>'<div class="metric '+(look||"")+'"><small>'+escape(l)+'</small><b>'+escape(v)+'</b></div>').join("")+'</div>';
const panel=(title,lst,link="",flavor="")=>'<section class="panel '+flavor+'"><div class="panel-heading"><h2>'+icon(link)+escape(title)+'</h2><a href="#'+link+'" aria-label="Открыть '+escape(title)+'">'+icon("arrow")+'</a></div><dl class="metric-list">'+lst.map(([l,v])=>'<div><dt>'+escape(l)+'</dt><dd>'+escape(v)+'</dd></div>').join("")+'</dl></section>';
const employeeColumns=[c("ID","person"),c("ФИО",r=>whoName(r.person))];
const resultsByDay=(rows)=>rows.slice().sort((a,b)=>(b.day??b.since??"").localeCompare(a.day??a.since??""));
const recordRows=(set,ctx)=>{
 const rs={
  people:()=>db.people.map(r=>({...r,control:r.state==="Неактивен"?"":r.cycle==="Подработка"?"По внесённым сменам":r.cycle==="Не задан"?"Выберите цикл":!validDay(r.anchor)?"Укажите первый рабочий день":"OK"})),
  rates:()=>db.rates.map(r=>({...r,control:!db.people.some(p=>p.code===r.person)?"ID вне справочника":db.rates.filter(s=>s.person===r.person&&s.since===r.since).length>1?"Дубль даты":!validDay(r.since)||!(num(r.amount)>0)?"Проверьте ставку":"OK"})),
  materials:()=>ctx.inventory.items,moves:()=>ctx.inventory.moves,equipment:()=>db.equipment.map(r=>({...r,control:equipmentCheck(r,db,ctx.day)})),
  volume:()=>ctx.product.rows,tasks:()=>db.tasks.map(r=>({...r,control:taskCheck(r,ctx.day)}))
 };
 return resultsByDay(rs[set]()).filter(r=>!search||Object.values(r).some(v=>String(v??"").toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru"))));
};
const registerColumns={
 people:[c("ID","code"),c("ФИО","name"),c("Участок","area"),c("Статус","state"),c("Работает с","since","date"),c("Цикл","cycle"),c("Обычная смена",r=>workTime(r)),c("Первый рабочий день","anchor","date"),c("Контроль","control")],
 rates:[...employeeColumns,c("Действует с","since","date"),c("Ставка, ₽/ч","amount","money"),c("Контроль","control"),c("Комментарий","note","text",{long:true})],
 materials:[c("Код","code"),c("Материал","name"),c("Ед.","unit"),c("Остаток","balance","number"),c("Минимум","min","number"),c("Цель","target","number"),
 c("Расход за 30 дн.","use","number"),c("Запас, дней","days","number"),c("Уже заказано","ordered","number"),c("Ожидаем","expected","date"),c("Дозаказать","reorder","number"),badgeCol("Состояние","status")],
 moves:[c("Дата","day","date"),c("Код","code"),c("Операция","type"),c("Количество","qty","number"),c("Участок","area"),...employeeColumns,c("Комментарий","note","text",{long:true}),c("Движение","signed","number"),problem("Контроль","issue")],
 equipment:[c("Инв. №","code"),c("Тип","type"),c("Модель","model"),c("Серийный №","serial"),c("Участок","area"),badgeCol("Статус","status"),
 c("Гарантия до","warranty","date"),c("Куплено","purchased","date"),c("Цена","price","money"),c("Состояние","note","text",{long:true}),badgeCol("Проверка","control")],
 volume:[c("Дата","day","date"),c("Участок","area"),c("Выполнено","qty","number"),c("Людей в расчёте","workers","number"),c("Человеко-часы","hours","number"),c("Ед./человек","daily","number"),c("Ед./час","hourly","number"),problem("Проверка","issues")],
 tasks:[c("Дата","day","date"),c("Категория","type"),c("Задача","title","text",{long:true}),...employeeColumns,c("Приоритет","priority"),badgeCol("Статус","status"),c("Срок","due","date"),badgeCol("Контроль","control"),c("Результат","result","text",{long:true})]
};
const registerMobile={
 people:{title:"ФИО",featured:["ID","Участок","Цикл"]},
 rates:{title:"ФИО",featured:["Ставка, ₽/ч","Действует с","Контроль"]},
 materials:{title:"Материал",featured:["Остаток","Ед.","Состояние"]},
 moves:{title:"Операция",featured:["Дата","Количество","Код"]},
 equipment:{title:"Инв. №",featured:["Модель","Тип","Статус"]},
 volume:{title:"Участок",featured:["Дата","Выполнено","Людей в расчёте"]},
 tasks:{title:"Задача",featured:["Статус","Срок","ФИО"]}
};
function register(set,ctx) {
 const cfg=config[set];
 const rows=recordRows(set,ctx);
 return heading(cfg.title,cfg.desc,button("Добавить","add",{set,look:"primary"}))+searchForm(rows.length)+table(registerColumns[set],rows,set,search?"По этому запросу ничего не найдено.":"Журнал пуст. Добавьте первую запись.",registerMobile[set]);
}
function calc(){
 const day=now(), p=period(),idx=resolveShifts(db,day);
 return {day,p,idx,inventory:stock(db,day),pay:payroll(idx,p.from,p.to),product:product(db,idx,p.from,p.to)};
}
function monthCalendar(ctx,editable=false,month=monthOf()) {
 const first=month+"-01",d=new Date(first+"T00:00:00Z");
 const max=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
 return calendar(db,ctx.idx,first,max,editable);
}
function staffingOverview(day,idx){
 const schedule=calendar(db,idx,day,7);
 const daily=schedule.dates.map(date=>new Set(schedule.entries.filter(s=>s.day===date&&!s.remote).map(s=>s.person)).size);
 const scale=Math.max(1,...daily);
 const chart=schedule.dates.map((date,i)=>'<li'+(i===0?' class="today" aria-current="date"':"")+'><b aria-label="'+daily[i]+' чел.">'+daily[i]+'</b><span class="chart-track" aria-hidden="true"><span style="--level:'+Math.round(daily[i]/scale*100)+'%"></span></span><time datetime="'+date+'">'+date.slice(8)+'.'+date.slice(5,7)+'</time></li>').join("");
 const areas=coverage(db,schedule)[0].areas.map(({area,count,minimum,shortage})=>'<div><dt>'+escape(area)+'</dt><dd'+(shortage>0?' class="area-under"':"")+'>'+count+(minimum!=null?' <span>/ '+minimum+'</span>':"")+'</dd></div>').join("");
 return '<section class="staffing"><div class="staffing-chart"><div class="staffing-heading"><div><h2>Выходы на ПФЦ</h2><p>План и факт на ближайшие 7 дней</p></div><a class="button" href="#month">'+icon("month")+'График</a></div><ol class="staff-chart" aria-label="Число сотрудников по дням">'+chart+'</ol></div>'+
  '<div class="staffing-today"><span class="staffing-date">'+escape(dayLabel(day))+'</span><h2>Сегодня на участках</h2><dl>'+areas+'</dl><a href="#coverage">Покрытие по дням '+icon("arrow")+'</a></div></section>';
}
function dashboard(ctx) {
 const {day,p,idx,pay,product,inventory}=ctx;
 const staff=db.people.filter(s=>s.state==="Работает");
 const planned=idx.rows.filter(s=>s.effective==="План"&&inPeriod(s.day,p.from,p.to));
 const bought=inventory.items.filter(s=>s.reorder>0);
 const cost=bought.reduce((n,r)=>n+(r.cost??0),0);
 const cov=coverage(db,monthCalendar(ctx));
 return heading("Оперативка ПФЦ","Смены, фонд оплаты труда и состояние склада.",links([["month","Внести смены"]])+button("Записать объём","add",{set:"volume"})+'<a class="button primary" href="#day-close">'+icon("day-close")+'Закрыть день</a>')+
  staffingOverview(day,idx)+
  '<div class="dashboard-period"><h2>Сводка за период</h2>'+controls("period")+'</div>'+
  '<div class="overview-metrics">'+[
   ["Начислено за период",money(pay.amount),"pay","pay"],["Фактически отработано",decimal(pay.minutes/60)+" ч","month","clock"],["Позиций к закупке",decimal(bought.length,0),"purchases","purchases"]
  ].map(([label,v,link,key])=>'<a class="metric" href="#'+link+'"><span class="metric-icon '+key+'">'+icon(key)+'</span><small>'+escape(label)+'</small><b>'+escape(v)+'</b>'+icon("arrow")+'</a>').join("")+'</div>'+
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
const calendarMarks={
 "П":["plan","План"],"Ф":["fact","Отработана"],"В":["rest","Выходной"],"О":["cancelled","Отмена"],
 "Н":["no-show","Неявка"],"Б":["sick","Больничный"],"СВ":["agreed","Согласованный выходной"],"ОТ":["vacation","Отпуск"],
 "З":["replacement","Замена"],"ЗФ":["replacement-done","Замена отработана"],"ЗМ":["replaced","Заменён"],
 "У":["remote","Удалённый план"],"УФ":["remote-done","Удалённо отработана"],"!":["review","Запись к проверке"]
};
const markup=m=>m?'<span class="mark mark-'+calendarMarks[m][0]+'">'+m+'</span>':"";
const onsiteMarks=new Set(["П","Ф","З","ЗФ"]);
const weekend=day=>[0,6].includes(new Date(day+"T00:00:00Z").getUTCDay());
const dayActions=(action,code,day,id="")=>' data-action="'+action+'" data-person="'+escape(code)+'" data-day="'+escape(day)+'"'+(id?' data-id="'+escape(id)+'"':"");
const statusClass=status=>status==="Отработана"?"good":status==="План"?"warn":"";
const workTime=r=>r.start&&r.end?r.start+"–"+r.end+(r.end<r.start?" (+1 день)":""):"";
function dayCalendar(cal,entries,date){
 const index=cal.dates.indexOf(date);
 const step=(direction,label,disabled)=>'<button type="button" class="button icon-button" data-action="day-step" data-step="'+direction+'" aria-label="'+label+'"'+(disabled?" disabled":"")+'>'+icon(direction<0?"left":"right")+'</button>';
 const rows=cal.rows.map(({person,marks})=>{
  const records=entries.get(JSON.stringify([person.code,date]))??[];
  const mark=marks[index]||(records.some(r=>r.issue||r.replacementIssue)?"!":"");
  const actualTimes=records.filter(r=>r.counted).map(workTime).filter(Boolean);
  const times=actualTimes.length?actualTimes:mark==="П"&&!records.length?[workTime(person)].filter(Boolean):[];
  const detail=[calendarMarks[mark]?.[1]??"Нет записи",...times].join(" · ");
  return '<li><button type="button"'+dayActions("calendar-day",person.code,date)+'><span class="day-person"><strong>'+escape(person.name)+'</strong><small>'+escape([person.code,person.area].filter(Boolean).join(" · "))+'</small></span><span class="day-detail">'+markup(mark)+'<span>'+escape(detail)+'</span></span>'+icon("right")+'</button></li>';
 }).join("");
 return '<div class="day-calendar no-print"><div class="day-picker">'+step(-1,"Предыдущий день",index===0)+
  '<label class="sr-only" for="calendar-date">День графика</label><input id="calendar-date" type="date" min="'+cal.dates[0]+'" max="'+cal.dates.at(-1)+'" value="'+date+'">'+step(1,"Следующий день",index===cal.dates.length-1)+'</div>'+
  (rows?'<ul class="day-list">'+rows+'</ul>':'<div class="tablebox empty">Добавьте сотрудника, чтобы внести первую смену. <a class="plain-link" href="#people">Открыть сотрудников</a></div>')+'</div>';
}
function mobileMonth(cal,today,selected,counts){
 const first=new Date(cal.dates[0]+"T00:00:00Z");
 const caption=new Intl.DateTimeFormat("ru",{month:"long",year:"numeric",timeZone:"UTC"}).format(first);
 const weekdays=["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
 const leading='<span aria-hidden="true"></span>'.repeat((first.getUTCDay()+6)%7);
 const heading=weekdays.map(d=>'<span class="mobile-weekday" aria-hidden="true">'+d+'</span>').join("");
 const step=(direction,label)=>'<button type="button" class="button icon-button" data-action="month-step" data-step="'+direction+'" aria-label="'+label+'">'+icon(direction<0?"left":"right")+'</button>';
 const days=cal.dates.map((day,i)=>'<button type="button" class="mobile-date'+(weekend(day)?" mobile-weekend":"")+'" data-action="select-calendar-day" data-day="'+day+'" aria-label="'+escape(dayLabel(day))+(counts[i]?", на ПФЦ: "+counts[i]:"")+'" aria-pressed="'+(day===selected)+'"'+(day===today?' aria-current="date"':"")+'><span>'+(i+1)+'</span>'+(counts[i]?'<small>'+counts[i]+'</small>':"")+'</button>').join("");
 return '<section class="mobile-month no-print" aria-label="Календарь смен"><div class="mobile-month-top">'+step(-1,"Предыдущий месяц")+'<h2>'+escape(caption)+'</h2>'+step(1,"Следующий месяц")+'</div>'+
  '<div class="mobile-month-grid">'+heading+leading+days+'</div><div class="mobile-month-foot"><span>Цифра под датой — люди на ПФЦ</span>'+
  '<button type="button" data-action="calendar-today" class="button">Сегодня</button></div></section>';
}
function monthPage(ctx) {
 const cal=monthCalendar(ctx,true,calendarMonth||monthOf()), entries=new Map();
 const dayMode=calendarMode==="day";
 if(!cal.dates.includes(calendarDay))calendarDay=cal.dates.includes(ctx.day)?ctx.day:cal.dates[0];
 for(const s of ctx.idx.rows){
   if(!inPeriod(s.day,cal.dates[0],cal.dates.at(-1)))continue;
   const k=JSON.stringify([s.person,s.day]),group=entries.get(k)??[];
   group.push(s);
   entries.set(k,group);
 }
 const columnClass=day=>[weekend(day)?"weekend-head":"",day===ctx.day?"calendar-today":""].filter(Boolean).join(" ");
 const dayHeads=cal.dates.map((day,i)=>'<th scope="col" class="'+columnClass(day)+'" title="'+escape(dayLabel(day))+'"><small>'+escape(dayLabel(day).split(/[ ,]/)[0])+'</small>'+(i+1)+'</th>').join("");
 const counts=cal.dates.map((_,i)=>cal.rows.filter(r=>onsiteMarks.has(r.marks[i])).length);
 const heads=cal.dates.map((day,i)=>'<td class="'+columnClass(day)+'">'+counts[i]+'</td>').join("");
 const body=cal.rows.map(({person,marks})=>{
   const cells=marks.map((mark,i)=>{
     const day=cal.dates[i],records=entries.get(JSON.stringify([person.code,day]))??[];
     const issue=records.find(r=>r.issue||r.replacementIssue);
     const m=mark|| (issue?"!":"");
     const caption=[person.name,dayLabel(day),calendarMarks[m]?.[1]??"Нет смены",records.length>1?"Записей: "+records.length:""].filter(Boolean).join(", ");
     return '<td class="calendar-slot '+columnClass(day)+'"><button type="button" class="calendar-day"'+dayActions("calendar-day",person.code,day)+' aria-label="'+escape(caption)+'" title="'+escape(caption)+'">'+(markup(m)||'<span class="calendar-dot" aria-hidden="true">·</span>')+(records.length>1?'<span class="calendar-count" aria-hidden="true">'+records.length+'</span>':"")+'</button></td>';
   }).join("");
   return '<tr><td class="calendar-id">'+escape(person.code)+'</td><th scope="row" class="person-cell">'+escape(person.name)+'</th><td class="calendar-cycle">'+escape(person.cycle)+'</td><td class="calendar-total">'+marks.filter(m=>onsiteMarks.has(m)).length+'</td>'+cells+'</tr>';
 }).join("");
 const modes='<div class="calendar-modes no-print" role="group" aria-label="Вид графика">'+[["month","Месяц"],["day","День"]].map(([mode,label])=>'<button type="button" data-action="calendar-view" data-mode="'+mode+'" aria-pressed="'+(mode===calendarMode)+'">'+escape(label)+'</button>').join("")+'</div>';
 const printButtons=button("Печать недели","week-print-open")+button("Печать месяца","print");
 const agendaTitle=new Intl.DateTimeFormat("ru",{weekday:"long",day:"numeric",month:"long",timeZone:"UTC"}).format(new Date(calendarDay+"T00:00:00Z"));
 return '<div class="month-page'+(dayMode?" month-day-mode":"")+'">'+heading("График на месяц","Откройте день сотрудника, чтобы отметить смену или отсутствие.",printButtons)+'<div class="calendar-toolbar">'+controls("month",calendarMonth||monthOf())+modes+'</div>'+
  '<ul class="calendar-legend" aria-label="Обозначения графика">'+Object.entries(calendarMarks).map(([m,[,label]])=>'<li>'+markup(m)+escape(label)+'</li>').join("")+'</ul>'+
  mobileMonth(cal,ctx.day,calendarDay,counts)+'<div class="calendar-agenda"><h2 class="mobile-agenda-title">'+escape(agendaTitle)+'</h2>'+dayCalendar(cal,entries,calendarDay)+'</div>'+
  '<div class="month-grid'+(dayMode?" print-grid":"")+'">'+
  (cal.rows.length?'<div class="tablebox calendar" tabindex="0" aria-label="График сотрудников по дням"><table><thead><tr><th scope="col" class="calendar-id">ID</th><th scope="col" class="person-cell">ФИО</th><th scope="col" class="calendar-cycle">Цикл</th><th scope="col" class="calendar-total" title="Выходы на ПФЦ">Выходов</th>'+dayHeads+'</tr></thead><tbody>'+body+'</tbody><tfoot><tr><td></td><th scope="row" class="person-cell">На ПФЦ</th><td></td><td></td>'+heads+'</tr></tfoot></table></div>':'<div class="tablebox empty">Добавьте сотрудника, чтобы внести первую смену. <a class="plain-link" href="#people">Открыть сотрудников</a></div>')+'</div><div class="mobile-calendar-print actions no-print">'+printButtons+'</div></div>';
}
function weekReport(week) {
 const cal=calendar(db,resolveShifts(db),week,7);
 const columns=[c("Дата",r=>dayLabel(r.day)),c("Время",r=>workTime(r)||"Время уточняется"),c("ID","person"),c("ФИО","name"),c("Участок","area"),
  c("Примечание",r=>[r.remote?"Удалённо":"",r.replaces&&!r.replacementIssue?"Замена":""].filter(Boolean).join(" · "))];
 return '<h1>График на неделю</h1><p>'+escape(dateLabel(week)+" — "+dateLabel(daysAfter(week,6))+" · Московское время")+'</p>'+table(columns,cal.entries,"","На эту неделю смен пока нет.",{title:"ФИО",featured:["Дата","Время","Участок"]});
}
function coveragePage(ctx) {
 const cov=coverage(db,monthCalendar(ctx));
 const hasMinimum=cov[0].areas.some(x=>x.minimum!=null);
 const headers=cov[0].areas.map(({area,minimum})=>'<th scope="col">'+escape(area)+(minimum==null?"":'<small>Мин. '+escape(decimal(minimum))+'</small>')+'</th>').join("");
 const rows=cov.map(({day,areas})=>{
   const shortage=areas.reduce((total,x)=>total+(x.shortage??0),0);
   const cells=areas.map(x=>'<td>'+ (x.shortage>0?badge(String(x.count),"bad"):escape(x.count))+'</td>').join("");
   return '<tr'+(day===ctx.day?' class="coverage-today"':weekend(day)?' class="coverage-weekend"':"")+'><th scope="row"'+(day===ctx.day?' aria-current="date"':"")+'>'+escape(dayLabel(day))+'</th>'+cells+
     (hasMinimum?'<td class="coverage-shortage">'+(shortage?badge(decimal(shortage),"bad"):"—")+'</td>':"")+'</tr>';
 }).join("");
 const description=hasMinimum?"Людей на ПФЦ по дням. Красным отмечены участки ниже минимума.":"Людей на ПФЦ по дням. Задайте минимум, чтобы видеть нехватку.";
 return '<section class="coverage">'+heading("Покрытие по участкам",description,links([["settings","Минимум по участкам"]]))+controls("month")+
  '<div class="tablebox"><table><thead><tr><th scope="col">Дата</th>'+headers+(hasMinimum?'<th scope="col">Не хватает</th>':"")+'</tr></thead><tbody>'+rows+'</tbody></table></div></section>';
}
function closingShifts(idx,day){
 const entered=idx.rows.filter(s=>s.day===day);
 const recorded=new Set(entered.map(s=>s.person));
 const inferred=calendar(db,idx,day,1).entries.filter(s=>s.inferred&&!recorded.has(s.person));
 return [...entered,...inferred].sort((a,b)=>a.name.localeCompare(b.name,"ru")||(a.start||"").localeCompare(b.start||""));
}
function overlapsWorked(shift){
 const length=minutesBetween(shift.start,shift.end,0);
 if(length==null)return false;
 const start=Date.parse(shift.day+"T"+shift.start+":00Z"),end=start+length*60000;
 return db.shifts.some(s=>{
  if(s.person!==shift.person||s.id===shift.id||s.status!=="Отработана")return false;
  const otherLength=minutesBetween(s.start,s.end,0);
  if(otherLength==null)return false;
  const otherStart=Date.parse(s.day+"T"+s.start+":00Z");
  return start<otherStart+otherLength*60000&&otherStart<end;
 });
}
function closingShiftList(shifts,day){
 return shifts.length?'<ul class="closing-list">'+shifts.map(s=>{
  const person=db.people.find(p=>p.code===s.person);
  const pending=s.inferred||s.effective==="План"||(s.status==="План"&&s.issue);
  const draft=pending&&person?shiftDraft(day,person,s.inferred?null:s):s;
  const overlap=pending&&overlapsWorked(draft);
  const status=s.inferred?"По циклу":s.effective||s.status;
  const detail=[s.area,workTime(draft),s.remote?"Удалённо":"",s.replaces?"Замена":"",s.issue,overlap?"Пересекается с отработанной сменой":""].filter(Boolean).join(" · ");
  const canConfirm=pending&&person&&!overlap&&(!s.issue||s.issue==="Проверьте время и перерыв")&&
   AREAS.includes(s.area)&&minutesBetween(draft.start,draft.end,draft.break)!=null;
  const edit=person?'<button type="button" class="button"'+dayActions(s.inferred?"calendar-day":"calendar-pick",s.person,day,s.id)+'>'+(
   pending&&!canConfirm?"Указать время / статус":"Изменить")+'</button>':button("Открыть запись","edit-full",{set:"shifts",id:s.id});
  const confirm=canConfirm?'<button type="button" class="button primary"'+dayActions("day-close-worked",s.person,day,s.id)+' aria-label="Подтвердить выход: '+escape(s.name)+'">Подтвердить выход</button>':"";
  return '<li><div class="closing-person"><strong>'+escape(s.name)+'</strong><span class="closing-id">'+escape(s.person)+'</span>'+badge(status,pending?"warn":statusClass(status))+'</div>'+
   '<p>'+escape(detail||"Участок и время не указаны")+'</p><div class="actions">'+edit+confirm+'</div></li>';
 }).join("")+'</ul>':'<p class="support">За этот день выходов по графику и записанных смен пока нет.</p>';
}
const closingHeadcount=(idx,day,area)=>new Set(idx.rows.filter(s=>s.day===day&&s.area===area&&s.payMinutes!=null).map(s=>s.person)).size;
function closingVolumes(day,ctx){
 const drafts=volumeDrafts.get(day);
 const areas=AREAS.map((area,i)=>{
  const entries=ctx.product.rows.filter(v=>v.day===day&&v.area===area);
  const [existing]=entries;
  const qty=drafts?.get(i)?.qty??(Number.isFinite(existing?.qty)?existing.qty:"");
  const people=drafts?.get(i)?.people??existing?.people??"";
  const headcount=existing?.headcount??closingHeadcount(ctx.idx,day,area);
  const fields=entries.length>1?'<p class="support">За день есть несколько записей. <a class="plain-link" href="#volume">Проверить журнал объёма</a></p>':
   '<div class="closing-volume-fields">'+fieldControl(field("people"+i,"Людей","number",[],{min:1,step:1}),people,"close-volume")+
   fieldControl(numberField("qty"+i,"Объём, "+unitFor(area)),qty,"close-volume")+'</div>'+
   (existing?.issues?'<p class="support">'+escape(existing.issues)+'</p>':"")+
   (headcount>0?'<p class="support">Отработали по сменам: '+headcount+'</p>':"");
  return '<fieldset class="closing-area" data-volume-area="'+i+'"><legend>'+escape(area)+'</legend>'+fields+'</fieldset>';
 }).join("");
 return '<form data-close-volume data-day="'+day+'">'+areas+'<p class="error-box" role="alert"></p>'+
  '<button class="button primary" type="submit">Сохранить объём</button></form>';
}
function dayClosePage(ctx){
 const day=closeDate||ctx.day;
 const shifts=closingShifts(ctx.idx,day);
 const pay=payroll(ctx.idx,day,day);
 const warnings=pay.rows.filter(s=>s.payIssue);
 const payList=warnings.length?'<ul class="closing-pay-list">'+warnings.map(s=>'<li><div><strong>'+escape(s.name)+'</strong> <span class="closing-id">'+escape(s.person)+'</span><p>'+escape(s.payIssue)+'</p></div>'+
  (s.issue?button("Проверить смену","edit",{set:"shifts",id:s.id}):'<a class="button" href="#rates">Ставки</a>')+'</li>').join("")+'</ul>':
  '<p class="support">'+(pay.rows.length?"Все отмеченные отработанные смены рассчитаны.":"За этот день пока нет отмеченных отработанных смен.")+'</p>';
 const picker='<form class="controlbar closing-date" data-close-date><div class="field"><label for="close-date">Рабочий день</label><input id="close-date" name="day" type="date" value="'+day+'" max="'+ctx.day+'" required></div><button type="submit" class="button">Показать день</button></form>';
 const add=db.people.length?'<form class="controlbar closing-add" data-close-add data-day="'+day+'">'+fieldControl(who("person","Сотрудник для внепланового выхода",true),"","close-add")+
  '<button type="submit" class="button">Добавить смену</button></form>':'<a class="plain-link" href="#people">Добавить сотрудника</a>';
 return heading("Закрыть день","Подтвердите фактические смены, сохраните объём команды и проверьте начисление.")+picker+
  '<div class="closing-layout"><section class="panel closing-panel closing-shifts"><h2 tabindex="-1" id="closing-shifts-title">'+icon("clock")+'Фактические смены</h2><p class="support">Подтвердите выход, если время совпало. Для опоздания, подработки или отсутствия откройте смену.</p>'+closingShiftList(shifts,day)+add+'</section>'+
  '<section class="panel closing-panel closing-volume"><h2>'+icon("volume")+'Объём по участкам</h2><p class="support">Укажите суммарный объём за день. Людей можно посчитать вручную или оставить поле пустым, чтобы взять число из отработанных смен.</p>'+closingVolumes(day,ctx)+'</section>'+
  '<section class="panel closing-panel closing-pay"><h2>'+icon("pay")+'Проверка ФОТ</h2><div class="closing-pay-total"><span>Начислено за день</span><strong>'+escape(money(pay.amount))+'</strong></div>'+payList+'<a class="plain-link" href="#pay">Открыть весь ФОТ</a></section></div>';
}
function payPage(ctx) {
 const p=ctx.pay;
 return heading("Фонд оплаты труда","Базовое почасовое начисление по отработанным сменам.",links([["rates","Ставки"],["month","График на месяц"]]))+controls("period")+
 metrics([["Начислено",money(p.amount)],["Часы корректных смен",decimal(p.minutes/60,2)],["Смены с начислением",p.paid],["К проверке",p.issues+p.undated,p.issues||p.undated?"danger":""]])+
 table([c("ID","id"),c("ФИО","name"),c("Смен","count","number"),c("Часы",r=>r.minutes/60,"number"),c("Начислено",r=>r.paid?r.amount:null,"money"),c("К проверке","issues","number")],p.groups,"","Нет начислений за выбранный период.",{title:"ФИО",featured:["Начислено","Часы","К проверке"]})+
 (p.rows.some(s=>s.payIssue)?'<h2 class="section-title">Смены без начисления</h2>'+table([c("Дата","day","date"),...employeeColumns,problem("Причина","payIssue")],p.rows.filter(s=>s.payIssue),"shifts","",{title:"ФИО",featured:["Дата","Причина"]}):"");
}
function purchasesPage(ctx){
 const rows=ctx.inventory.items.filter(r=>r.reorder>0||num(r.ordered)>0);
 return heading("К закупке","Дозаказ до целевого запаса с учётом уже заказанного.",links([["materials","Расходники"]]))+
 table([c("Код","code"),c("Материал","name"),c("Ед.","unit"),c("Остаток","balance","number"),c("Уже заказано","ordered","number"),c("Дозаказать","reorder","number"),
 c("Сумма","cost","money"),c("Поставка","expected","date"),c("Просрочка поставки",r=>r.expected&&r.expected<ctx.day&&num(r.ordered)>0?"Задерживается":"", "text",{render:s=>s?badge(s,"bad"):"—"}),c("Поставщик","supplier")],rows,"materials","К закупке ничего нет.",{title:"Материал",featured:["Дозаказать","Остаток","Поставка","Просрочка поставки"]});
}
function outputPage(ctx) {
 return heading("Выработка по участкам","Оцените, сколько человек нужно для заданного объёма по среднему темпу участка.",links([["volume","Внести объём"],["plans","План на 7 дней"]]))+controls("period")+
 staffingCalculator(ctx)+
 '<h2 class="section-title">Выработка за выбранный период</h2><p class="support workload-history">Среднее на человека — общий объём, делённый на сумму выходов. Среднее за час считается по дням с известными часами.</p>'+
 table([c("Участок","area"),c("Ед.","unit"),c("Дней","days","number"),c("Объём","qty","number"),c("Человеко-дни","personDays","number"),c("Учтённые часы","hours","number"),c("На человека в день","daily","number"),c("На человеко-час","hourly","number"),
 c("За 3 ч",r=>projection(r,3),"number"),c("За 4 ч",r=>projection(r,4),"number"),
 c("За полдня",r=>projection(r,num(db.settings.fullHours[r.area])/2),"number"),
 c("За полный день",r=>projection(r,num(db.settings.fullHours[r.area])),"number"),
 c("Часы подработки","partTime","number"),c("К проверке","issues","number")],ctx.product.summary,"","",{title:"Участок",featured:["Объём","Ед.","На человека в день","На человеко-час"]});
}
function staffingCalculator(ctx){
 const {area,qty,shiftHours,extraHours}=staffingInput;
 const fullHours=db.settings.fullHours[area];
 const base=ctx.product.summary.find(s=>s.area===area);
 const forecast=workloadPlan({...staffingInput,fullHours},base);
 const unit=unitFor(area);
 const number=(key,label,value,options={})=>fieldControl(field(key,label,"number",[],{min:0,...options}),value,"staffing");
 const form='<form data-staffing class="staffing-form">'+fieldControl(ar("area","Участок",true),area,"staffing")+
  number("qty","Плановый объём, "+unit,qty,{required:true,step:1})+
  number("shiftHours","Часов на человека без перерыва",shiftHours||fullHours,{min:.01,max:24})+
  number("extraHours","Всего часов подработки",extraHours)+
  '<button class="button primary" type="submit">Рассчитать</button></form>';
 const history=base.days?'<p class="support staffing-history">Учтено дней: '+base.days+'. С известными часами: '+base.hourDays+'. Среднее за день на человека: '+decimal(base.daily)+' '+unit+'.</p>':
  '<p class="support staffing-history">По участку пока нет дней для расчёта. <a class="plain-link" href="#volume">Внесите объём и число людей за день</a>.</p>';
 const method=forecast.rateSource==="hours"?"Темп по фактическим часам: "+decimal(forecast.availableRate)+" "+unit+"/ч.":
  forecast.rateSource==="estimated-hours"?"Темп оценён по среднему за день и длительности обычной смены ("+decimal(num(fullHours))+" ч).":
  forecast.rateSource==="days"?"Оценка по среднему объёму за рабочий день на человека.":"Для прогноза нужна история с положительным объёмом.";
 const details=[];
 if(qty!==""&&forecast.people==null&&forecast.capacitySource===""){
  if(forecast.availableRate)details.push("Укажите часы на человека, чтобы перевести нагрузку в численность.");
  else if(base.daily>0)details.push('Чтобы учесть длительность смен или подработку, задайте <a class="plain-link" href="#settings">часы обычной смены по участку</a> либо внесите фактические часы.');
 }
 if(qty!==""&&forecast.capacitySource==="day"&&forecast.availableRate)details.push("Численность оценена по типичному рабочему дню. Для расчёта по часам укажите длительность смены.");
 const results=qty===""?'<p class="support">Введите объём на один день, чтобы получить численность и нагрузку.</p>':
  '<div class="workload-numbers">'+[
   ["Нужно сотрудников",forecast.people==null?"—":decimal(forecast.people,0)],
   [forecast.capacitySource==="day"?"На человека за день":"На человека за смену",forecast.capacity==null?"—":decimal(forecast.capacity)+" "+unit],
   ["Всего человеко-часов",forecast.hoursNeeded==null?"—":decimal(forecast.hoursNeeded,2)+" ч"],
   ["Часов после подработки",forecast.hoursRemaining==null?"—":decimal(forecast.hoursRemaining,2)+" ч"]
  ].map(([label,value])=>'<div class="metric"><small>'+escape(label)+'</small><b>'+escape(value)+'</b></div>').join("")+'</div>';
 return '<section class="workload panel" aria-labelledby="staffing-title"><div class="workload-input"><h2 id="staffing-title">Сколько людей на смену</h2><p class="support">Часы подработки складывайте. Два человека по 4 часа — это 8 часов.</p>'+
  form+history+'</div><div class="workload-result" aria-live="polite">'+results+'<p class="support">'+escape(method)+'</p>'+details.map(d=>'<p class="support">'+d+'</p>').join("")+'</div></section>';
}
function projection(record,hours){
 const full=num(db.settings.fullHours[record.area]);
 const pace=workloadPlan({fullHours:full},record).availableRate;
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
 const cols=[c("Дата",r=>dayLabel(r.day)),c("Участок","area"),c("План + остаток","qty","number"),c("Людей после подработки","people","number"),c("Нужно часов","hoursNeeded","number"),c("В графике, ч","assigned","number"),
 c("Часы к усилению","missing","number"),c("Выходы без времени","needTime","number"),c("Закрыто","actual","number"),c("Осталось","remainder","number"),
 c("План",r=>r,"text",{action:true,render:r=>r.id?button("Открыть","edit",{set:"plans",id:r.id}):'<button class="button" type="button" data-action="add" data-set="plans" data-day="'+escape(r.day)+'" data-area="'+escape(r.area)+'">Указать</button>'})];
 return heading("План на 7 дней","Сравните требуемые человеко-часы с графиком. В часы подработки вносите только те, которых ещё нет в графике.",links([["output","Рассчитать людей"]])+button("Добавить план","add",{set:"plans",look:"primary"}))+controls("week")+table(cols,rows,"","",{title:"Участок",featured:["Дата","План + остаток","В графике, ч","Часы к усилению"]});
}
function checkPage(ctx) {
 const issues=[
  ...ctx.idx.rows.filter(r=>r.issue||r.replacementIssue||r.payIssue).map(r=>({set:"shifts",label:"Смены",id:r.id,object:r.name,day:r.day,issue:r.issue||r.replacementIssue||r.payIssue})),
  ...ctx.inventory.moves.filter(r=>r.issue).map(r=>({set:"moves",label:"Движение",id:r.id,object:r.code,day:r.day,issue:r.issue})),
  ...ctx.product.rows.filter(r=>r.issues).map(r=>({set:"volume",label:"Объём работ",id:r.id,object:r.area,day:r.day,issue:r.issues})),
  ...db.tasks.filter(r=>["Просрочено","Укажите срок"].includes(taskCheck(r,ctx.day))).map(r=>({set:"tasks",label:"Задачи",id:r.id,object:r.title,day:r.due||r.day,issue:taskCheck(r,ctx.day)}))
 ];
 return heading("К проверке","Записи, которые нужно проверить перед закрытием дня или выплатой.")+
  table([c("Журнал","label"),c("Дата","day","date"),c("Запись","object","text",{long:true}),problem("Что проверить","issue"),c("Действия",r=>r,"text",{action:true,render:r=>button("Открыть","edit",{set:r.set,id:r.id})})],resultsByDay(issues),"","Нет записей к проверке.",{title:"Запись",featured:["Журнал","Дата","Что проверить"]});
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
 '<h2 class="section-title">Часы по сотрудникам</h2>'+table([...employeeColumns,c("Статус","status"),c("Часы","hours","number")],hours,"","Пока нет записей.",{title:"ФИО",featured:["Часы","Статус","ID"]})+
 '<h2 class="section-title">Стоимость обработки</h2>'+table([c("Участок","area"),c("Начислено","pay","money"),c("Записано ШК","enteredQty","number"),
 c("За 1 000 ШК",r=>r.enteredQty&&r.pay&&!r.missingPay?r.pay*1000/r.enteredQty:null,"money"),c("Смены без начисления","missingPay","number")],ctx.product.summary.filter(r=>r.area!==AREAS[0]));
}
function settingsPage() {
 const min=AREAS.map((a,i)=>[numberField("min"+i,a),db.settings.minimums[a]]);
 const full=AREAS.map((a,i)=>[field("full"+i,a,"number",[],{min:.01,max:24}),db.settings.fullHours[a]]);
 const profileFields=[field("url","Адрес проекта Supabase","url",[],required),field("key","Публичный ключ","text",[],required),field("workspace","UUID рабочей базы","text",[],required)];
 const loginFields=[field("email","Рабочая почта","email",[],{required:true,autocomplete:"username"}),field("password","Пароль","password",[],{required:true,autocomplete:"current-password"})];
 return heading("Настройки и данные","Минимум сотрудников, импорт из Google Таблиц и резервные копии.")+
 '<div class="panels settings-panels"><section class="panel install-panel"><div class="panel-heading"><h2>'+icon("install")+'Веб-приложение</h2></div><div class="settings-body"><p>Добавьте ПФЦ на главный экран, чтобы открывать его отдельным приложением.</p>'+button("Как установить","install-app",{look:"primary"})+'</div></section><section class="panel staff settings-staff"><div class="panel-heading"><h2>'+icon("people")+'Минимум персонала</h2></div><div class="settings-body"><form data-minimum>'+
 min.map(([f,v])=>fieldControl(f,v,"min")).join("")+'<h3>Часов в полном рабочем дне</h3>'+
 full.map(([f,v])=>fieldControl(f,v,"min")).join("")+'<button class="button primary" type="submit">Сохранить</button></form></div></section>'+
 '<section class="panel ops settings-data"><div class="panel-heading"><h2>'+icon("reports")+'Перенос и резервные копии</h2></div><div class="settings-body"><p>Скачайте всю Google-таблицу в формате Excel (.xlsx) и выберите её здесь. Переносятся исходные записи, отчёты пересчитываются.</p><div class="actions">'+button("Импорт Excel / JSON","import")+button("Скачать копию JSON","backup")+'</div></div></section>'+
 '<section class="panel task settings-connection"><div class="panel-heading"><h2>'+icon("settings")+'Общая база</h2></div><div class="settings-body">'+(connection?
 '<p>Записи обновляются при возврате в приложение и раз в минуту, пока экран открыт. Редактируемые формы сохраняют введённые данные.</p><div class="actions">'+button("Обновить из базы","reload-shared")+button("Выйти","disconnect")+'</div>':
 '<p>'+(reconnect?'Для сохранения в общей базе подключитесь заново.':'Сейчас записи хранятся на этом устройстве. Войдите в общую базу, чтобы работать с нескольких устройств.')+'</p>'+
 '<form data-connect>'+loginFields.map(f=>fieldControl(f,"","shared")).join("")+
 '<details class="connection-details"><summary>Параметры подключения</summary>'+profileFields.map(f=>fieldControl(f,profile[f.key],"shared")).join("")+'</details>'+
 '<label class="remember-login"><input type="checkbox" name="remember">Запомнить вход на этом устройстве</label><div class="actions">'+
 '<button class="button primary" type="submit"'+(connecting?" disabled":"")+'>Подключиться</button>'+
 (reconnect?button("Открыть локальные данные","disconnect",{disabled:connecting}):"")+'</div></form>')+'</div></section></div>';
}
const pages={home:dashboard,month:monthPage,"day-close":dayClosePage,coverage:coveragePage,pay:payPage,purchases:purchasesPage,output:outputPage,plans:plansPage,reports:reportsPage,checks:checkPage,settings:settingsPage};
function render(){
 if(!labels[route])route="home";
 $("#crumb").textContent=labels[route];
 setStatus(sharedStatus());
 const navigation=groups.map(([label,nav])=>'<div class="nav-group">'+(label?'<div class="group">'+escape(label)+'</div>':"")+'<div class="nav-group-links">'+nav.map(([key,title,color])=>navLink(key,title,color)).join("")+'</div></div>').join("")+'<div class="nav-settings">'+navLink("settings",labels.settings)+'</div>';
 $("#nav").innerHTML=navigation;
 $("#all-nav").innerHTML=navigation+'<button type="button" class="button install-link" data-action="install-app">'+icon("install")+'Установить приложение</button>';
 const mobileRoute=mobileRoots[route]??route;
 $("#mobile-links").innerHTML=mobilePages.map(([key,label])=>'<a href="#'+key+'" class="mobile-tab'+(key===mobileRoute?' is-active':'')+'"'+(key===route?' aria-current="page"':'')+'>'+icon(key)+'<span>'+escape(label)+'</span></a>').join("");
 $("#menu").setAttribute("data-current",String(!mobilePages.some(([key])=>key===mobileRoute)));
 const ctx=calc();
 const calendarScroll=route==="month"?$("#main .calendar")?.scrollLeft:0;
 $("#main").setAttribute("data-tone",pageTones[route]||"");
 $("#main").innerHTML=pages[route]?pages[route](ctx):register(route,ctx);
 if(calendarScroll&&$("#main .calendar"))$("#main .calendar").scrollLeft=calendarScroll;
}
function openDialog(html){
 const dialog=$("#editor");
 dialog.innerHTML=html;
 if(!dialog.open)dialog.showModal();
 return dialog;
}
function installHelp(){
 openDialog('<div class="sheet-inner"><div class="dialog-top"><h2 id="editor-title">Установить ПФЦ</h2>'+button("Закрыть","close")+'</div>'+
  '<div class="install-instructions"><div><h3>iPhone и iPad</h3><p>Откройте сайт в Safari. Нажмите «Поделиться» → «На экран Домой». Если есть переключатель «Открывать как веб-приложение», включите его и нажмите «Добавить».</p></div>'+
  '<div><h3>Android</h3><p>Откройте меню Chrome и выберите «Установить приложение» или «Добавить на главный экран».</p></div></div></div>');
}
function updateDayFields(form){
 const status=form.elements.namedItem("status").value;
 const absent=ABSENT.includes(status);
 for(const name of ["area","location","start","end","break","replaces"]){
   const input=form.elements.namedItem(name);
   input.disabled=absent;
   input.closest(".field").hidden=absent;
   if(name==="start"||name==="end")input.required=status==="Отработана";
 }
}
function shiftDraft(day,person,existing){
 return {...config.shifts.defaults,...existing,day,person:person.code,
  start:existing?.start||person.start||"",end:existing?.end||person.end||"",
  break:existing?.break===0?"0":text(existing?.break)||((!existing?.start||!existing?.end)&&person.start&&person.end?person.break??"":"")};
}
function dayEditor(day,code,id="",addNew=false,status=""){
 const person=db.people.find(p=>p.code===code);
 if(!person||!validDay(day))return;
 const records=db.shifts.filter(s=>s.day===day&&s.person===code).sort((a,b)=>(a.start||"99").localeCompare(b.start||"99"));
 const existing=addNew?null:records.find(s=>s.id===id)??records[0];
 const useTemplate=!existing?.start||!existing?.end;
 const row=shiftDraft(day,person,existing);
 if(addNew&&status)row.status=status;
 const templateHint=useTemplate&&(person.start||person.end)?"Пустые поля времени заполняются из карточки сотрудника. Их можно изменить для этого дня.":
  useTemplate?"Обычное время можно задать в карточке сотрудника.":"";
 const actions=records.map(s=>{
   const label=[workTime(s),s.status,s.location==="Удалённо"?"удалённо":""].filter(Boolean).join(" · ");
   return '<button type="button" class="button day-record"'+dayActions("calendar-pick",code,day,s.id)+' aria-pressed="'+(s.id===existing?.id)+'">'+escape(label)+'</button>';
 }).join("");
 const fields=config.shifts.fields.filter(f=>!["day","person"].includes(f.key)).sort((a,b)=>a.key==="status"?-1:b.key==="status"?1:0);
 const payload='<form data-editor data-calendar-day data-set="shifts" data-id="'+escape(existing?.id??"")+'">'+
   '<div class="dialog-top"><div><h2 id="editor-title">'+escape(person.name)+'</h2><p class="support">'+escape(dayLabel(day)+" · "+(person.area||"Участок не задан"))+'</p></div>'+button("Закрыть","close")+'</div>'+
   (records.length?'<div class="day-records" aria-label="Записи за день">'+actions+'<button type="button" class="button"'+dayActions("calendar-add",code,day)+'>+ Запись</button></div>':"")+
   '<input type="hidden" name="day" value="'+escape(day)+'"><input type="hidden" name="person" value="'+escape(code)+'">'+
   '<div class="dialog-fields">'+fields.map(f=>fieldControl(f,row[f.key],"day")).join("")+'</div>'+
   (templateHint?'<p class="support shift-time-hint">'+escape(templateHint)+'</p>':"")+'<p class="error-box" role="alert"></p>'+
   '<div class="dialog-foot">'+(existing?button("Перенести","edit-full",{set:"shifts",id:existing.id})+button("Удалить","remove",{set:"shifts",id:existing.id,look:"danger"}):"")+
   '<button type="submit" class="button primary">Сохранить</button></div></form>';
 const dialog=openDialog(payload);
 updateDayFields(dialog.querySelector("form"));
}
function weekPrintDialog(week=(calendarMonth||monthOf())===now().slice(0,7)?weekOf():(calendarMonth||monthOf())+"-01"){
 openDialog('<form data-week-print><div class="dialog-top"><h2 id="editor-title">Печать недели</h2>'+button("Закрыть","close")+'</div>'+
  '<div class="controlbar">'+fieldControl(dateField("start","Первый день",true),week,"print")+
  '<button class="button" type="submit" value="preview">Показать</button></div><div class="week-preview">'+weekReport(week)+'</div>'+
  '<div class="dialog-foot"><button class="button primary" type="submit" value="print">Печать / PDF</button></div></form>');
}
function editor(set,id,defaults={},full=false){
 const cfg=config[set];
 if(!cfg)return;
 const existing=db[set].find(r=>r.id===id);
 if(set==="shifts"&&!full&&existing&&validDay(existing.day)&&db.people.some(p=>p.code===existing.person)){
   dayEditor(existing.day,existing.person,id);
   return;
 }
 const row=existing??{...cfg.defaults,...defaults};
 const title=(existing?"Редактировать":"Добавить")+" · "+cfg.singular;
 openDialog('<form data-editor data-set="'+set+'" data-id="'+escape(id??"")+'"><div class="dialog-top"><h2 id="editor-title">'+escape(title)+'</h2>'+button("Закрыть","close")+'</div>'+
  '<div class="dialog-fields">'+cfg.fields.map(f=>fieldControl({...f,readonly:existing&&cfg.idKey===f.key&&["people","materials"].includes(set)},row[f.key])).join("")+'</div><p class="error-box" role="alert"></p><div class="dialog-foot">'+
  (existing?button("Удалить","remove",{set,id,look:"danger"}):"")+'<button type="submit" class="button primary">Сохранить</button></div></form>');
}
function recordError(set,row,existingId){
 const other=(same)=>db[set].some(r=>r.id!==existingId&&same(r));
 if(config[set].idKey&&other(r=>r.code===row.code))return "Этот идентификатор уже используется.";
 if(set==="rates"&&other(r=>r.person===row.person&&r.since===row.since))return "На эту дату ставка уже задана.";
 if(["volume","plans"].includes(set)&&other(r=>r.day===row.day&&r.area===row.area))return "На эту дату по участку уже есть запись.";
 if(set==="moves"&&row.type==="Начальный остаток"&&other(r=>r.code===row.code&&r.type==="Начальный остаток"))return "Начальный остаток уже внесён.";
 if(set==="moves"&&row.type!=="Начальный остаток"&&!(num(row.qty)>0))return "Укажите количество больше нуля.";
 if(set==="shifts"&&row.replaces===row.person)return "Укажите другого сотрудника для замены.";
 if(set==="shifts"&&(row.status==="Отработана"||(row.status==="План"&&(row.start||row.end||num(row.break))))&&minutesBetween(row.start,row.end,row.break)==null)return "Укажите время начала, окончания и корректный перерыв.";
 if(set==="shifts"&&!ABSENT.includes(row.status)&&other(r=>r.day===row.day&&r.person===row.person&&text(r.start)===row.start&&!ABSENT.includes(r.status)))return "У этого сотрудника уже есть смена с таким началом. Откройте её или укажите другое время.";
 if(set==="people"&&["2/2","3/3","4/4","5/2"].includes(row.cycle)&&!row.anchor)return "Укажите первый рабочий день цикла.";
 return "";
}
async function confirmDayWork(b){
 if(closingSave)return;
 const {day,person:code,id}=b.dataset;
 if(!validDay(day)||day>now())return;
 const person=db.people.find(p=>p.code===code);
 const candidate=closingShifts(resolveShifts(db),day).find(s=>s.person===code&&(id?s.id===id:s.inferred));
 if(!person||!candidate||candidate.status!=="План"||candidate.effective==="Снята с плана"||
    (candidate.issue&&candidate.issue!=="Проверьте время и перерыв")||!AREAS.includes(candidate.area))return;
 const existing=id?db.shifts.find(s=>s.id===id):null;
 const row={...shiftDraft(day,person,existing),id:id||addId(),status:"Отработана"};
 const reason=recordError("shifts",row,id);
 if(reason){notify(reason);return;}
 if(overlapsWorked(row)){notify("Время пересекается с отмеченной отработанной сменой.");return;}
 const items=id?db.shifts.map(s=>s.id===id?row:s):[...db.shifts,row];
 closingSave=true;b.disabled=true;
 try{
  if(await save({...db,shifts:items},"Выход подтверждён")&&route==="day-close")$("#closing-shifts-title")?.focus({preventScroll:true});
 }finally{closingSave=false;b.disabled=false;}
}
async function saveClosingVolumes(form,data){
 if(closingSave)return;
 const day=form.dataset.day;
 if(!validDay(day)||day>now())return;
 const error=form.querySelector(".error-box");
 const drafts=volumeDrafts.get(day);
 if(!drafts?.size){error.textContent="Изменений в объёме нет.";return;}
 const idx=resolveShifts(db);
 const rows=[...db.volume];
 for(const [i] of drafts){
  const area=AREAS[i],qty=text(data["qty"+i]),people=text(data["people"+i]);
  const matches=db.volume.filter(v=>v.day===day&&v.area===area);
  if(matches.length>1){error.textContent=area+": проверьте дубли в журнале объёма.";return;}
  const [existing]=matches;
  if(!qty&&!people&&!existing)continue;
  if(!qty||!Number.isFinite(num(qty))||num(qty)<0){error.textContent=area+": укажите объём (0, если за день ничего не сделано).";return;}
  if(people?(!Number.isInteger(num(people))||num(people)<1):!closingHeadcount(idx,day,area)){
   error.textContent=area+": укажите число людей или подтвердите фактические смены.";return;
  }
  const row={...existing,id:existing?.id??addId(),day,area,qty,people};
  if(existing)rows[rows.indexOf(existing)]=row;else rows.push(row);
 }
 const submit=form.querySelector('button[type="submit"]');
 const fields=form.querySelectorAll("fieldset");
 error.textContent="";closingSave=true;submit.disabled=true;
 fields.forEach(group=>group.disabled=true);
 try{
  if(await save({...db,volume:rows},"Объём за день сохранён"))volumeDrafts.delete(day);
 }finally{closingSave=false;submit.disabled=false;fields.forEach(group=>group.disabled=false);}
}
function download(){
 const url=URL.createObjectURL(new Blob([JSON.stringify(db,null,2)],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download="PFC-"+now()+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
document.addEventListener("click",async event=>{
 const b=event.target.closest("[data-action]");
 if(!b||(route==="day-close"&&closingSave))return;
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
   case "edit-full":editor(set,id,{},true);break;
   case "calendar-day":
   case "calendar-pick":dayEditor(b.dataset.day,b.dataset.person,id);break;
   case "calendar-add":dayEditor(b.dataset.day,b.dataset.person,"",true);break;
   case "day-close-worked":await confirmDayWork(b);break;
   case "calendar-view":
     calendarMode=b.dataset.mode;render();
     $('[data-mode="'+calendarMode+'"]')?.focus();break;
   case "select-calendar-day":
     calendarDay=b.dataset.day;render();$('[data-action="select-calendar-day"][aria-pressed="true"]')?.focus({preventScroll:true});break;
   case "month-step":{
     const current=new Date((calendarMonth||monthOf())+"-01T00:00:00Z");
     current.setUTCMonth(current.getUTCMonth()+Number(b.dataset.step));
     calendarMonth=current.toISOString().slice(0,7);render();
     $('[data-action="month-step"][data-step="'+b.dataset.step+'"]')?.focus({preventScroll:true});break;
   }
   case "calendar-today":
     calendarDay=now();calendarMonth=calendarDay.slice(0,7);render();
     $('[data-action="select-calendar-day"][aria-current="date"]')?.focus({preventScroll:true});break;
   case "day-step":{
     calendarDay=daysAfter(calendarDay,Number(b.dataset.step));render();
     const next=$('[data-step="'+b.dataset.step+'"]');
     (next?.disabled?$("#calendar-date"):next)?.focus();break;
   }
   case "close-sections":$("#sections").close();break;
   case "install-app":{
     if($("#sections").open)$("#sections").close();
     if(installPrompt){const prompt=installPrompt;installPrompt=null;await prompt.prompt();}
     else installHelp();
     break;
   }
   case "refresh-app":location.reload();break;
   case "week-print-open":weekPrintDialog();break;
   case "close":$("#editor").close();break;
   case "print":document.body.classList.remove("print-week");print();break;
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
   case "disconnect":{
     if(connecting||sharedWrite)return;
     const current=connection;
     if(activeSessionId||!current)clearRemembered(activeSessionId||undefined);
     connection=null;activeSessionId="";sharedRevision=null;reconnect=false;syncProblem="";
     db=localData();volumeDrafts.clear();render();notify("Открыты локальные данные");
     current?.signOut().catch(()=>{});
     break;
   }
   case "reload-shared":
     await refreshShared(true);break;
 }
});
document.addEventListener("submit",async event=>{
 const form=event.target;
 if(!form.matches("[data-settings],[data-minimum],[data-search],[data-editor],[data-connect],[data-week-print],[data-staffing],[data-close-date],[data-close-add],[data-close-volume]"))return;
 event.preventDefault();
 const data=Object.fromEntries(new FormData(form));
 if(form.hasAttribute("data-close-date")){
   if(validDay(data.day)&&data.day<=now()){closeDate=data.day;render();$("#close-date")?.focus();}
   return;
 }
 if(form.hasAttribute("data-close-add")){
   if(!closingSave)dayEditor(form.dataset.day,data.person,"",true,"Отработана");
   return;
 }
 if(form.hasAttribute("data-close-volume")){await saveClosingVolumes(form,data);return;}
 if(form.hasAttribute("data-staffing")){
   staffingInput=data;render();$("[data-staffing] button")?.focus();return;
 }
 if(form.hasAttribute("data-week-print")){
   if(!validDay(data.start))return;
   if(event.submitter?.value==="print"){
     $("#week-print").innerHTML=weekReport(data.start);
     document.body.classList.add("print-week");
     print();
   }else{
     form.querySelector(".week-preview").innerHTML=weekReport(data.start);
   }
   return;
 }
 if(form.hasAttribute("data-search")){search=text(data.query);render();return;}
 if(form.hasAttribute("data-settings")){
   if(data.from&&data.to&&data.from>data.to){notify("Конец периода раньше начала");return;}
   const mobileMonth=calendarMonth;
   if(route==="month"&&data.month)calendarMonth="";
   if(!await save({...db,settings:{...db.settings,...data}},""))calendarMonth=mobileMonth;return;
 }
 if(form.hasAttribute("data-minimum")){
   const minimums=Object.fromEntries(AREAS.map((a,i)=>[a,data["min"+i]===""?"":Math.max(0,Math.floor(num(data["min"+i])))]));
   const fullHours=Object.fromEntries(AREAS.map((a,i)=>[a,data["full"+i]===""?"":num(data["full"+i])]));
   await save({...db,settings:{...db.settings,minimums,fullHours}});return;
 }
 if(form.hasAttribute("data-connect")){
   await connectShared(data);
   return;
 }
 const {set,id}=form.dataset,row={id:id||addId(),...Object.fromEntries(Object.entries(data).map(([k,v])=>[k,text(v)]))};
 const reason=recordError(set,row,id);
 if(reason){form.querySelector(".error-box").textContent=reason;return;}
 const items=id?db[set].map(r=>r.id===id?row:r):[...db[set],row];
 const submit=form.querySelector('button[type="submit"]');submit.disabled=true;
 if(await save({...db,[set]:items}))$("#editor").close();else submit.disabled=false;
});
document.addEventListener("input",event=>{
 const group=event.target.closest("[data-volume-area]");
 if(!group)return;
 const i=Number(group.dataset.volumeArea),day=group.form.dataset.day;
 if(!volumeDrafts.has(day))volumeDrafts.set(day,new Map());
 volumeDrafts.get(day).set(i,{qty:group.querySelector('[name="qty'+i+'"]').value,people:group.querySelector('[name="people'+i+'"]').value});
});
document.addEventListener("change",event=>{
 const staffing=event.target.closest("[data-staffing]");
 if(staffing&&event.target.name==="area"){
   staffingInput={...Object.fromEntries(new FormData(staffing)),shiftHours:""};
   render();$("#staffing-area")?.focus();return;
 }
 if(event.target.id==="calendar-date"&&event.target.validity.valid&&validDay(event.target.value)){
   calendarDay=event.target.value;render();$("#calendar-date")?.focus();return;
 }
 const form=event.target.closest("[data-calendar-day]");
 if(form&&event.target.name==="status")updateDayFields(form);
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
$("#menu").innerHTML=icon("more")+"<span>Ещё</span>";
$("#menu").addEventListener("click",()=>{
 $("#sections").showModal();$("#menu").setAttribute("aria-expanded","true");
});
$("#sections").addEventListener("close",()=>$("#menu").setAttribute("aria-expanded","false"));
$("#all-nav").addEventListener("click",event=>{
 if(event.target.closest("a")&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)$("#sections").close();
});
window.addEventListener("hashchange",()=>{
 const next=routeFromHash();
 if(next==="main"){ $("#main").focus();return; }
 route=next;search="";render();window.scrollTo(0,0);
});
window.addEventListener("afterprint",()=>document.body.classList.remove("print-week"));
window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;});
window.addEventListener("focus",onReturnToApp);
window.addEventListener("online",onReturnToApp);
document.addEventListener("visibilitychange",onReturnToApp);
window.addEventListener("storage",event=>{
 if(event.key!==SESSION||!activeSessionId||fromStorage(SESSION,null)?.id===activeSessionId)return;
 connection=null;activeSessionId="";sharedRevision=null;reconnect=true;syncProblem="войдите заново";
 db=localData();volumeDrafts.clear();
 if($("#editor").open)$("#editor").close();
 render();
});
const serviceWorker=globalThis.navigator?.serviceWorker;
if(serviceWorker){
 let wasControlled=Boolean(serviceWorker.controller);
 serviceWorker.addEventListener("controllerchange",()=>{
   if(wasControlled)$("#update-notice").hidden=false;
   wasControlled=true;
 });
 serviceWorker.register("./sw.js",{updateViaCache:"none"}).catch(error=>console.warn("ПФЦ: не удалось включить автономный запуск",error));
}
render();
if(typeof document.visibilityState==="string"){
 setInterval(onReturnToApp,60000);
 onReturnToApp();
}
