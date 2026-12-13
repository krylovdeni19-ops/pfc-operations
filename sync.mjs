export async function openConnection({url,key,workspace,email,password}) {
  let base;
  try { base=new URL(url); } catch { throw new Error("Проверьте адрес проекта Supabase."); }
  if(base.protocol!=="https:"||base.username||base.password||base.pathname!=="/"||base.search||base.hash) throw new Error("Введите HTTPS-адрес проекта без пути.");
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(workspace??"")) throw new Error("Проверьте UUID рабочей базы.");
  if(!key||key.startsWith("sb_secret_")) throw new Error("Нужен публичный ключ Supabase.");
  if(key.split(".").length===3){
    try{
      const payload=JSON.parse(atob(key.split(".")[1].replaceAll("-","+").replaceAll("_","/")));
      if(payload.role!=="anon")throw Error();
    }catch{throw new Error("Нужен публичный ключ anon.");}
  }
  const origin=base.origin;
  let token,refresh,expiresAt=0;
  async function grant(kind,body) {
    let response;
    try{response=await fetch(origin+"/auth/v1/token?grant_type="+kind,{method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify(body)});}
    catch{throw new Error("Не удалось подключиться к серверу. Проверьте адрес и интернет.");}
    if(!response.ok)throw new Error(kind==="password"?"Вход не выполнен. Проверьте рабочую почту и пароль.":"Сеанс истёк. Войдите заново.");
    const result=await response.json();
    token=result.access_token;refresh=result.refresh_token;expiresAt=Date.now()+Number(result.expires_in||3600)*1000;
  }
  await grant("password",{email,password});
  async function request(path,method="GET",body) {
    if(Date.now()>expiresAt-60000)await grant("refresh_token",{refresh_token:refresh});
    let response;
    try{response=await fetch(origin+path,{method,headers:{apikey:key,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});}
    catch{throw new Error("Связь с общей базой потеряна. Повторите после восстановления сети.");}
    let result=null;
    try{result=await response.json();}catch{}
    if(!response.ok){
      if(result?.code==="40001")throw new Error("Данные уже изменены другим пользователем. Закройте форму, обновите базу и повторите изменение.");
      if(response.status===401||response.status===403)throw new Error("Нет доступа к рабочей базе. Проверьте права учётной записи.");
      throw new Error("Общая база не приняла запрос. Проверьте настройку базы и права.");
    }
    return result;
  }
  return {
    async load(){
      const rows=await request("/rest/v1/pfc_workspaces?select=payload,revision&id=eq."+encodeURIComponent(workspace));
      if(!Array.isArray(rows)||rows.length!==1)throw new Error("Рабочая база не найдена или нет доступа.");
      return rows[0];
    },
    async save(payload,revision){
      const result=await request("/rest/v1/rpc/pfc_save","POST",{workspace_id:workspace,expected_revision:revision,data:payload});
      if(!Number.isSafeInteger(result))throw new Error("Сервер не подтвердил сохранение. Обновите общую базу.");
      return result;
    }
  };
}
