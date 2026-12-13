import test from "node:test";
import assert from "node:assert/strict";
import {newData,today} from "../model.mjs";
import {openConnection} from "../sync.mjs";

test("интерфейс рендерит все разделы на данных управления ПФЦ",async()=>{
  const mock=new Map(), listeners=new Map();
  const node=selector=>{
    if(!mock.has(selector))mock.set(selector,{innerHTML:"",textContent:"",classList:{add(){},remove(){},toggle(){return false;}},setAttribute(){},addEventListener(){}});
    return mock.get(selector);
  };
  const db=newData(false),day=today();
  db.people=[{id:"p",code:"A",name:"Тестовый сотрудник",area:"Приемка",state:"Работает",cycle:"2/2",anchor:day}];
  db.rates=[{id:"r",person:"A",since:day,amount:250}];
  db.shifts=[{id:"s",person:"A",day,status:"Отработана",start:"09:00",end:"21:00",break:60}];
  db.volume=[{id:"v",day,area:"Приемка",qty:2000}];
  const descriptors=new Map();
  for(const [name,value] of Object.entries({
    document:{querySelector:node,addEventListener(){}},
    window:{addEventListener:(name,fn)=>listeners.set(name,fn),scrollTo(){}},
    location:{hash:"#home"},
    localStorage:{getItem:k=>k==="pfc-operations-v1"?JSON.stringify(db):null}
  })){
    descriptors.set(name,Object.getOwnPropertyDescriptor(globalThis,name));
    Object.defineProperty(globalThis,name,{value,configurable:true});
  }
  try{
    await import("../app.mjs");
    const pages=["home","shifts","people","week","month","coverage","materials","moves","purchases","equipment","pay","rates","volume","output","plans","reports","tasks","checks","settings"];
    for(const id of pages){
      globalThis.location.hash="#"+id;
      listeners.get("hashchange")();
      assert.match(node("#main").innerHTML,/<h1>/,id);
      assert.doesNotMatch(node("#main").innerHTML,/\b(?:NaN|undefined)\b/,id);
    }
    globalThis.location.hash="#pay";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/2\s750/);
    globalThis.location.hash="#week";listeners.get("hashchange")();
    assert.match(node("#main").innerHTML,/Тестовый сотрудник/);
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
