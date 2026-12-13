import {addId,daysAfter,newData,normalize,text} from "./model.mjs?v=local";

const decoder=new TextDecoder();
const maxXml=16*1024*1024;
const parser=xml=>{
  if (/<!DOCTYPE/i.test(xml)) throw new Error("Неподдерживаемое содержимое Excel.");
  const doc=new DOMParser().parseFromString(xml,"application/xml");
  if(doc.querySelector("parsererror")) throw new Error("Не удалось прочитать лист Excel.");
  return doc;
};
const nodes=(el,name)=>Array.from(el.getElementsByTagNameNS("*",name));
function zipReader(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&view.getUint32(end,true)!==0x06054b50)end--;
  if(end<0||view.getUint32(end,true)!==0x06054b50)throw new Error("Файл не является книгой .xlsx.");
  const entries=new Map();
  for(let i=0,offset=view.getUint32(end+16,true);i<view.getUint16(end+10,true);i++){
    if(view.getUint32(offset,true)!==0x02014b50)throw new Error("Повреждён архив Excel.");
    const length=view.getUint16(offset+28,true), name=decoder.decode(bytes.slice(offset+46,offset+46+length));
    entries.set(name,{size:view.getUint32(offset+24,true),packed:view.getUint32(offset+20,true),method:view.getUint16(offset+10,true),at:view.getUint32(offset+42,true)});
    offset+=46+length+view.getUint16(offset+30,true)+view.getUint16(offset+32,true);
  }
  return async name=>{
    const entry=entries.get(name);
    if(!entry)return null;
    if(entry.size>maxXml)throw new Error("Лист Excel слишком большой для импорта в браузере.");
    const i=entry.at+30+view.getUint16(entry.at+26,true)+view.getUint16(entry.at+28,true), compressed=bytes.slice(i,i+entry.packed);
    if(entry.method===0)return decoder.decode(compressed);
    if(entry.method!==8||typeof DecompressionStream==="undefined")throw new Error("Откройте импорт в актуальной версии браузера.");
    const reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const result=[];
    let size=0;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxXml){await reader.cancel();throw new Error("Размер листа превышает лимит импорта.");}
      result.push(value);
    }
    return new Blob(result).text();
  };
}
const sheetName=s=>text(s).replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u,"");
const normalized=s=>text(s).toLowerCase().replaceAll("ё","е").replace(/\s+/g," ");
const day=v=>{
  if(typeof v==="number"&&v>0&&v<2958466)return daysAfter("1899-12-30",Math.floor(v));
  const m=text(v).match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return m?m[3]+"-"+m[2].padStart(2,"0")+"-"+m[1].padStart(2,"0"):text(v).slice(0,10);
};
const clock=v=>{
  if(typeof v==="number"){
    const m=Math.round((v%1)*1440)%1440;
    return String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
  }
  return text(v).replace(/^(\d):/,"0$1:").slice(0,5);
};
const cycle=v=>{
  if(typeof v!=="number")return text(v);
  const iso=day(v);
  const suffix=Number(iso.slice(8))+"/"+Number(iso.slice(5,7));
  return ["2/2","3/3","4/4","5/2"].includes(suffix)?suffix:"Не задан";
};
const specs={
  "Сотрудники":["people","code",{
    code:"ID",name:"ФИО",area:"Основной участок",state:"Статус",since:["С даты",day],cycle:["График работы",cycle],anchor:["Первый рабочий день цикла",day],
    start:["Обычное начало",clock,"Начало смены"],end:["Обычное окончание",clock,"Обычный конец","Конец смены"],break:["Обычный перерыв, мин","Перерыв, мин"],note:"Примечание"}],
  "Ставки":["rates","person",{person:"ID сотрудника",since:["Действует с",day],amount:"Ставка, ₽/ч",note:"Комментарий"}],
  "Смены":["shifts","person",{day:["Дата",day],person:"ID сотрудника",area:["Другой участок · вручную","Участок работы"],location:"Где работал",status:"Статус",start:["Начало",clock],end:["Конец",clock],break:"Перерыв, мин",note:"Комментарий",replaces:"Кого заменяет · ID"}],
  "Расходники":["materials","code",{code:"Код",name:"Материал",unit:"Ед.",min:"Минимум",target:"Целевой запас",price:"Цена за ед., ₽",ordered:"Уже заказано",supplier:"Поставщик / ссылка"}],
  "Движение":["moves","code",{day:["Дата",day],code:"Код материала",type:"Операция",qty:"Кол-во",area:"Участок работы",person:"Кто записал · ID",place:"Стол / место",note:"Комментарий / документ"}],
  "Оборудование":["equipment","code",{code:"Инв. №",type:"Тип",model:"Модель",serial:"Серийный №",status:"Статус",area:"Участок работы",warranty:["Гарантия до",day],purchased:["Дата покупки",day],price:"Цена, ₽",note:"Комплект / дефект"}],
  "Объём работ":["volume","area",{day:["Дата",day],area:"Участок работы",qty:"Выполнено за день",people:"Людей вручную",hours:"Человеко-часы вручную",note:"Комментарий"}],
  "Задачи":["tasks","title",{day:["Дата",day],type:"Категория",title:"Что случилось / что сделать",person:"Ответственный · ID",priority:"Приоритет",status:"Статус",due:["Срок",day],equipment:"Инв. №",result:"Результат"}]
};
function cellValue(cell,strings){
  if(cell.getAttribute("t")==="inlineStr")return nodes(cell,"t").map(x=>x.textContent).join("");
  const raw=nodes(cell,"v")[0]?.textContent??"";
  switch(cell.getAttribute("t")){
    case "s":return strings[Number(raw)]??"";
    case "str":return raw;
    case "e":return "";
    case "b":return raw==="1";
    default:return raw!==""&&Number.isFinite(Number(raw))?Number(raw):raw;
  }
}
export async function importWorkbook(file) {
  if(file.size>35*1024*1024)throw new Error("Выберите .xlsx размером до 35 МБ.");
  let load;
  try{load=zipReader(new Uint8Array(await file.arrayBuffer()));}
  catch(error){if(error instanceof RangeError)throw new Error("Повреждён файл .xlsx.");throw error;}
  const book=await load("xl/workbook.xml"), rel=await load("xl/_rels/workbook.xml.rels");
  if(!book||!rel)throw new Error("В файле нет листов Excel.");
  const shared=await load("xl/sharedStrings.xml"),strings=shared?nodes(parser(shared),"si").map(x=>nodes(x,"t").map(t=>t.textContent).join("")):[];
  const paths=Object.fromEntries(nodes(parser(rel),"Relationship").map(x=>[x.getAttribute("Id"),x.getAttribute("Target")]));
  const db=newData(false),imported={};
  for(const entry of nodes(parser(book),"sheet")){
    const name=sheetName(entry.getAttribute("name"));
    if(!specs[name]&&name!=="Покрытие")continue;
    const target=paths[entry.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships","id")??entry.getAttribute("r:id")];
    if(!target)continue;
    const xml=await load(target.startsWith("/")?target.slice(1):"xl/"+target.replace(/^\.\//,""));
    if(!xml)continue;
    const data=new Map(nodes(parser(xml),"row").map(row=>[Number(row.getAttribute("r")),Object.fromEntries(nodes(row,"c").map(c=>[c.getAttribute("r").replace(/\d/g,""),cellValue(c,strings)]))]));
    if(name==="Покрытие"){
      const grid=data.get(7)??{}, min=data.get(8)??{};
      for(const col of ["C","D","E"])if(grid[col] in db.settings.minimums&&min[col]!==undefined&&min[col]!=="")db.settings.minimums[grid[col]]=min[col];
      continue;
    }
    const [set,primary,fields]=specs[name];
    const header=Object.fromEntries(Object.entries(data.get(5)??{}).map(([col,label])=>[normalized(label),col]));
    for(const [index,line] of data){
      if(index<6)continue;
      const row={id:addId()};
      for(const [field,source] of Object.entries(fields)){
        const options=Array.isArray(source)?source:[source];
        const cast=typeof options[1]==="function"?options[1]:text;
        const value=options.filter(x=>typeof x==="string").map(label=>line[header[normalized(label)]]).find(x=>x!=null&&x!=="");
        row[field]=cast(value);
      }
      if(!row[primary]&&!(set==="shifts"&&row.day))continue;
      db[set].push(row);
    }
    imported[set]=db[set].length;
  }
  if(!Object.values(imported).some(n=>n>0))throw new Error("Не найдены заполненные журналы ПФЦ. Скачайте таблицу целиком как .xlsx.");
  return {db:normalize(db),imported};
}
