import test from "node:test";
import assert from "node:assert/strict";
import {newData,today} from "../model.mjs";
import {openConnection} from "../sync.mjs";

test("календарь и закрытие дня используют общие журналы смен, объёма и ФОТ",async()=>{
  const mock=new Map(), listeners=new Map(), events=new Map();
  const node=selector=>{
    if(!mock.has(selector))mock.set(selector,{innerHTML:"",textContent:"",open:false,showModal(){this.open=true;},querySelector:()=>node("form"),classList:{add(){},remove(){},toggle(){return false;}},setAttribute(){},addEventListener(){},focus(){}});
    return mock.get(selector);
  };
  const db=newData(false),day=today();
  const makeFields=new Map();
  node("form").elements={namedItem(name){
    if(!makeFields.has(name))makeFields.set(name,{value:"Отработана",closest:()=>({})});
    return makeFields.get(name);
  }};
  db.people=[{id:"p",code:"A",name:"Тестовый сотрудник",area:"Приемка",state:"Работает",cycle:"2/2",anchor:day,start:"08:00",end:"20:00",break:40},
    {id:"p2",code:"B",name:"Подработка без смен",area:"Приемка",state:"Работает",cycle:"Подработка",start:"22:00",end:"05:00",break:30},
    {id:"p3",code:"C",name:"Выход по циклу",area:"Приемка",state:"Работает",cycle:"2/2",anchor:day,start:"09:00",end:"17:00",break:30}];
  db.rates=[{id:"r",person:"A",since:day,amount:250}];
  db.shifts=[{id:"s",person:"A",day,status:"Отработана",start:"09:00",end:"21:00",break:60},{id:"plan",person:"A",day,status:"План",break:0}];
  db.volume=[{id:"v",day,area:"Приемка",qty:2000,note:"Сохранить примечание",hours:11}];
  let saved=db;
  const descriptors=new Map();
  for(const [name,value] of Object.entries({
    document:{querySelector:node,addEventListener:(name,fn)=>events.set(name,fn)},
    window:{addEventListener:(name,fn)=>listeners.set(name,fn),scrollTo(){}},
    location:{hash:"#home"},
    localStorage:{getItem:k=>k==="pfc-operations-v1"?JSON.stringify(saved):null,setItem:(k,value)=>{saved=JSON.parse(value);}},
    FormData:class {constructor(form){return Object.entries(form.values);}},
    setTimeout:()=>0
  })){
    descriptors.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{value,configurable:true});
  }
  try{
    await import("../app.mjs");
    assert.match(node("#main").innerHTML,/Число сотрудников по дням/);
    assert.match(node("#mobile-links").innerHTML,/href="#month"/);
    assert.match(node("#all-nav").innerHTML,/href="#settings"/);
    const pages=["home","people","month","day-close","coverage","materials","moves","purchases","equipment","pay","rates","volume","output","plans","reports","tasks","checks","settings"];
    for(const id of pages){
      globalThis.location.hash="#"+id;
      listeners.get("hashchange")();
      assert.match(node("#main").innerHTML,/<h1>/,id);
      assert.doesNotMatch(node("#main").innerHTML,/\b(?:NaN|undefined)\b/,id);
    }
    globalThis.location.hash="#pay";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/2\s750/);
    assert.match(node("#main").innerHTML,/<table>[\s\S]*?<ul class="record-list no-print">/);
    assert.match(node("#main").innerHTML,/<strong>Тестовый сотрудник<\/strong>[\s\S]*?<dt>Начислено<\/dt>/);
    globalThis.location.hash="#people";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/<form class="controlbar search-bar/);
    assert.match(node("#main").innerHTML,/<ul class="record-list no-print">[\s\S]*?class="record-action"[\s\S]*?data-set="people"/);
    assert.match(node("#main").innerHTML,/<details class="record-details"><summary>Подробнее<\/summary>/);
    globalThis.location.hash="#plans";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/<ul class="record-list no-print">[\s\S]*?class="record-action"[\s\S]*?data-set="plans"/);
    globalThis.location.hash="#output";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/Сколько людей на смену/);
    assert.match(node("#main").innerHTML,/data-staffing/);
    for(const old of ["#week","#shifts"]){
      globalThis.location.hash=old;listeners.get("hashchange")();
      assert.match(node("#main").innerHTML,/График на месяц/);
      assert.doesNotMatch(node("#nav").innerHTML,/href="#(?:week|shifts)"/);
    }
    assert.match(node("#main").innerHTML,/Подработка без смен/);
    const click=(action,params={})=>events.get("click")({target:{closest:()=>({dataset:{action,...params}})}});
    assert.match(node("#main").innerHTML,/aria-label="Календарь смен"/);
    assert.match(node("#main").innerHTML,/data-action="select-calendar-day" data-day="\d{4}-\d{2}-\d{2}"/);
    const firstOfMonth=day.slice(0,7)+"-01";
    await click("select-calendar-day",{day:firstOfMonth});
    assert.match(node("#main").innerHTML,new RegExp('data-day="'+firstOfMonth+'"[^>]*aria-pressed="true"'));
    await click("month-step",{step:"1"});
    assert.doesNotMatch(node("#main").innerHTML,new RegExp('data-action="select-calendar-day" data-day="'+firstOfMonth+'"'));
    await click("calendar-today");
    assert.match(node("#main").innerHTML,new RegExp('data-day="'+day+'"[^>]*aria-pressed="true" aria-current="date"'));
    await click("calendar-day",{day,person:"A"});
    assert.match(node("#editor").innerHTML,/data-id="s"/);
    assert.match(node("#editor").innerHTML,/value="09:00"/);
    await click("calendar-pick",{day,person:"A",id:"plan"});
    assert.match(node("#editor").innerHTML,/id="day-start" [^>]+value="08:00"/);
    assert.match(node("#editor").innerHTML,/id="day-end" [^>]+value="20:00"/);
    assert.match(node("#editor").innerHTML,/id="day-break" [^>]+value="0"/);
    await click("calendar-add",{day,person:"A"});
    assert.match(node("#editor").innerHTML,/data-id=""/);
    await click("calendar-day",{day,person:"B"});
    assert.match(node("#editor").innerHTML,/name="person" value="B"/);
    assert.match(node("#editor").innerHTML,/id="day-start" [^>]+value="22:00"/);
    assert.match(node("#editor").innerHTML,/id="day-end" [^>]+value="05:00"/);
    assert.match(node("#editor").innerHTML,/id="day-break" [^>]+value="30"/);
    node('[data-mode="day"]').focus=()=>{};
    await click("calendar-view",{mode:"day"});
    assert.match(node("#main").innerHTML,/class="day-calendar no-print"/);
    assert.match(node("#main").innerHTML,/id="calendar-date"[^>]*value="\d{4}-\d{2}-\d{2}"/);
    assert.match(node("#main").innerHTML,/class="month-grid print-grid"/);
    await click("week-print-open");
    assert.match(node("#editor").innerHTML,/Печать \/ PDF/);
    globalThis.location.hash="#day-close";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/Пересекается с отработанной сменой/);
    await click("day-close-worked",{day,person:"C"});
    assert.equal(saved.shifts.filter(s=>s.person==="C"&&s.status==="Отработана").length,1);
    assert.match(node("#main").innerHTML,/Нет ставки на дату/);
    await click("day-close-worked",{day,person:"C"});
    assert.equal(saved.shifts.filter(s=>s.person==="C").length,1);
    const values={qty1:"5000",people1:"2"};
    const volumeForm={
      dataset:{day},values,matches:()=>true,hasAttribute:name=>name==="data-close-volume",
      querySelector:node,querySelectorAll:()=>[]
    };
    const area={
      form:volumeForm,dataset:{volumeArea:"1"},
      querySelector:selector=>({value:values[selector.includes("qty")?"qty1":"people1"]})
    };
    events.get("input")({target:{closest:()=>area}});
    await events.get("submit")({target:volumeForm,preventDefault(){}});
    assert.deepEqual(saved.volume,[{id:"v",day,area:"Приемка",qty:"5000",people:"2",hours:11,note:"Сохранить примечание"}]);
    globalThis.location.hash="#output";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/2\s500/);
  }finally{
    for(const [name,descriptor] of descriptors)if(descriptor)Object.defineProperty(globalThis,name,descriptor);else delete globalThis[name];
  }
});

test("клиент общей базы обрабатывает конфликт сохранения",async()=>{
  const original=globalThis.fetch;
  const calls=[];
  globalThis.fetch=async (url,options)=>{
    calls.push({url,method:options.method,body:options.body});
    if(url.includes("/auth/"))return Response.json({access_token:"test-access",refresh_token:"test-refresh",expires_in:3600});
    if(url.includes("/rpc/"))return Response.json({code:"40001"},{status:409});
    return Response.json([{payload:newData(false),revision:7}]);
  };
  try{
    const transport=await openConnection({url:"https://example.supabase.co",key:"sb_publishable_test",workspace:"00000000-0000-0000-0000-000000000001",email:"test@example.com",password:"test"});
    const result=await transport.load();
    assert.equal(result.revision,7);
    await assert.rejects(transport.save(result.payload,result.revision),/изменены другим пользователем/);
    assert.equal(JSON.parse(calls.at(-1).body).expected_revision,7);
  }finally{globalThis.fetch=original;}
});

test("общая база восстанавливает вход по сеансу и проверяет версию отдельным запросом",async()=>{
  const original=globalThis.fetch;
  let stored={access:"old-access",refresh:"old-refresh",expiresAt:0};
  const calls=[];
  globalThis.fetch=async (url,options)=>{
    calls.push({url,options});
    if(url.includes("/auth/"))return Response.json({access_token:"new-access",refresh_token:"new-refresh",expires_in:3600});
    return Response.json([{revision:8}]);
  };
  try{
    const config={url:"https://example.supabase.co",key:"sb_publishable_test",workspace:"00000000-0000-0000-0000-000000000001"};
    const transport=await openConnection(config,{read:()=>stored,write:value=>{stored=value;}});
    assert.equal(await transport.revision(),8);
    assert.match(calls[0].url,/grant_type=refresh_token/);
    assert.deepEqual(JSON.parse(calls[0].options.body),{refresh_token:"old-refresh"});
    assert.equal(stored.refresh,"new-refresh");
    assert.match(calls[1].url,/select=revision&/);
    assert.equal(calls[1].options.headers.Authorization,"Bearer new-access");
    stored=null;
    await assert.rejects(transport.revision(),{code:"SESSION_EXPIRED"});
    assert.equal(calls.length,2);
  }finally{globalThis.fetch=original;}
});
