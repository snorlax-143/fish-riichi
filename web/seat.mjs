// Private to this origin and table path. A room code is never a credential.
// Keep the active seat per tab. Only opted-in devices keep a resumable copy.
const roomNumber = s => typeof s==='string' && /^[1-9]\d{5}$/.test(s);
function valid(s) {
  return roomNumber(s?.room) && typeof s.token==='string' && /^[\w-]{43}$/.test(s.token);
}
const day = 86400_000;

export function seatStore(prefix) {
  const key='fish-riichi-seat-v1'+prefix;
  let connection;
  function open() {
    return connection ??= new Promise((resolve,reject)=>{
      const request=indexedDB.open('fish-riichi-device-v1'+prefix,1);
      const timer=setTimeout(()=>reject(Error('storage_unavailable')),2000);
      request.onupgradeneeded=()=>request.result.createObjectStore('rooms',{keyPath:'room'});
      request.onerror=request.onblocked=()=>{clearTimeout(timer);reject(Error('storage_unavailable'))};
      request.onsuccess=()=>{
        clearTimeout(timer);
        const db=request.result;
        db.onversionchange=()=>{db.close();connection=null};
        resolve(db);
      };
    }).catch(e=>{connection=null;throw e});
  }
  async function stored(fn) {
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('rooms','readwrite');
      const rooms=tx.objectStore('rooms');
      let result;
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(Error('storage_unavailable'));
      const request=rooms.getAll();
      request.onsuccess=()=>{
        const all=[];
        for (const row of request.result) {
          if (!valid(row) || !Number.isFinite(row.until) || row.until<=Date.now()) rooms.delete(row.room);
          else all.push(row);
        }
        result=fn(rooms,all);
      };
    });
  }
  function active(){
    try {
      const s=JSON.parse(sessionStorage.getItem(key));
      if(valid(s))return s;
    } catch { /* ephemeral browser */ }
  }
  function tab(s) {
    try { sessionStorage.setItem(key,JSON.stringify(s));return true; }
    catch { return false; }
  }
  async function save(s, fresh=false, ttl=day) {
    const inTab=tab(s);
    if (!s.remember) return inTab?'tab':'none';
    try {
      await stored((rooms,all)=>{
        // An older tab must never replace a newer seat in a reused room.
        const prev=all.find(r=>r.room===s.room);
        if (!fresh && (!prev || prev.token!==s.token)) return;
        rooms.put({room:s.room,token:s.token,remember:true,until:Date.now()+Math.min(day,ttl)});
      });
      return 'device';
    } catch { return inTab?'tab':'none'; }
  }
  function forget(s) {
    try { if (active()?.token===s.token) sessionStorage.removeItem(key); } catch {}
    return stored((rooms,all)=>{
      if(all.some(r=>r.room===s.room && r.token===s.token))rooms.delete(s.room);
    }).catch(()=>{});
  }
  async function recover(invitation='') {
    const current=active();
    if(current && (!invitation||invitation===current.room))return [current];
    try {
      return await stored((_,all)=>all.filter(s=>!invitation||invitation===s.room)
        .sort((a,b)=>b.until-a.until).map(({room,token})=>({room,token,remember:true})));
    } catch { return []; }
  }
  return {tab,save,forget,recover};
}
