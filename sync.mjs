export async function openConnection({url,key,workspace,email,password},sessionStore) {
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
  let session,renewing;
  async function grant(kind,body) {
    let response;
    try{response=await fetch(origin+"/auth/v1/token?grant_type="+kind,{method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:JSON.stringify(body)});}
    catch{throw new Error("Не удалось подключиться к серверу. Проверьте адрес и интернет.");}
    if(!response.ok){
      if(kind==="password")throw new Error("Вход не выполнен. Проверьте рабочую почту и пароль.");
      if([400,401,403].includes(response.status))throw Object.assign(new Error("Сеанс истёк. Войдите заново."),{code:"SESSION_EXPIRED"});
      throw new Error("База временно недоступна. Повторите подключение позже.");
    }
    const result=await response.json();
    if(!result.access_token||!result.refresh_token)throw new Error("Сервер не подтвердил вход.");
    session={access:result.access_token,refresh:result.refresh_token,expiresAt:Date.now()+Number(result.expires_in||3600)*1000};
    sessionStore?.write(session);
  }
  async function renew(){
    async function readOrRefresh(){
      if(sessionStore)session=sessionStore.read();
      if(!session?.refresh)throw Object.assign(new Error("Войдите в общую базу заново."),{code:"SESSION_EXPIRED"});
      if(Date.now()>session.expiresAt-60000)await grant("refresh_token",{refresh_token:session.refresh});
    }
    if(!renewing){
      const locks=sessionStore&&globalThis.navigator?.locks;
      renewing=(locks?locks.request("pfc-session-"+origin+"-"+workspace,readOrRefresh):readOrRefresh()).finally(()=>{renewing=null;});
    }
    await renewing;
  }
  if(email)await grant("password",{email,password});else await renew();
  async function request(path,method="GET",body) {
    await renew();
    let response;
    try{response=await fetch(origin+path,{method,headers:{apikey:key,Authorization:"Bearer "+session.access,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});}
    catch{throw new Error("Связь с общей базой потеряна. Повторите после восстановления сети.");}
    let result=null;
    try{result=await response.json();}catch{}
    if(!response.ok){
      if(result?.code==="40001")throw Object.assign(new Error("Данные уже изменены другим пользователем. Закройте форму, обновите базу и повторите изменение."),{code:"REVISION_CONFLICT"});
      if(response.status===401||response.status===403)throw Object.assign(new Error("Нет доступа к рабочей базе. Проверьте права учётной записи."),{code:"WORKSPACE_ACCESS"});
      throw new Error("Общая база не приняла запрос. Проверьте настройку базы и права.");
    }
    return result;
  }
  async function workspaceRow(columns){
      const rows=await request("/rest/v1/pfc_workspaces?select="+columns+"&id=eq."+encodeURIComponent(workspace));
      if(!Array.isArray(rows)||rows.length!==1)throw Object.assign(new Error("Рабочая база не найдена или нет доступа."),{code:"WORKSPACE_ACCESS"});
      return rows[0];
  }
  return {
    load:()=>workspaceRow("payload,revision"),
    async revision(){
      return (await workspaceRow("revision")).revision;
    },
    async save(payload,revision){
      const result=await request("/rest/v1/rpc/pfc_save","POST",{workspace_id:workspace,expected_revision:revision,data:payload});
      if(!Number.isSafeInteger(result))throw new Error("Сервер не подтвердил сохранение. Обновите общую базу.");
      return result;
    },
    async signOut(){
      if(session?.access)await fetch(origin+"/auth/v1/logout?scope=local",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+session.access}});
    }
  };
}
