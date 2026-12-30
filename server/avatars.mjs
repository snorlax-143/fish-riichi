import {createConnection} from 'node:net';
import {Problem} from './platform.mjs';

const limit = 64 * 1024;
const number = /^[1-9][0-9]{4,11}$/;
const missing = {
  type:'image/svg+xml',
  data:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#2c526a"/><g fill="#c9e2e6"><circle cx="50" cy="36" r="19"/><path d="M15 95a35 35 0 0 1 70 0"/></g></svg>'),
};

function picture(data, max = limit) {
  if (!Buffer.isBuffer(data) || data.length > max) return;
  const head = data.toString('hex',0,12);
  if (head.startsWith('ffd8ff')) return {data,type:'image/jpeg'};
  if (head.startsWith('89504e470d0a1a0a')) return {data,type:'image/png'};
  if (/^52494646.{8}57454250$/.test(head)) return {data,type:'image/webp'};
}

// Only the dedicated socket worker has internet access on the production
// host. Local development uses the same fixed HTTPS service directly.
export async function fetchQQ(qq, socketPath) {
  if (!number.test(qq)) throw new Error('invalid_qq');
  const signal=AbortSignal.timeout(4500);
  let source;
  if (socketPath) {
    source=createConnection({path:socketPath,signal});
    source.write(qq+'\n');
  } else {
    const res=await fetch('https://q1.qlogo.cn/g?b=qq&nk='+qq+'&s=100',{redirect:'error',signal});
    if (!res.ok || Number(res.headers.get('content-length'))>limit) {
      await res.body?.cancel();
      return;
    }
    source=res.body;
  }
  const chunks=[];
  let n=0;
  for await (const chunk of source) {
    if ((n+=chunk.length)>limit) return;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The number is an unverified display choice. It never identifies a saved
// seat, authorizes a request, or enters the SQLite snapshots or image paths.
export function enter(table, photos, {qq, name, ...input}, code) {
  const optional = code && input.kind==='external' && qq===undefined;
  if (!optional) {
    if (typeof qq!=='string') throw new Problem('invalid_qq');
    qq=qq.normalize('NFKC').trim();
    if (!number.test(qq)) throw new Problem('invalid_qq');
    if (name===undefined || (typeof name==='string' && !name.trim())) name='牌友·'+qq.slice(-4);
    if (typeof name==='string' && name.normalize('NFKC').includes(qq)) throw new Problem('name_contains_qq');
  }
  const player={...input,name};
  const result=code ? table.join(code,player) : table.create(player);
  photos.register(result.state,qq);
  return result;
}

export function portraits(db, clock, load, fishImage) {
  db.exec('PRAGMA foreign_keys=ON');
  db.exec("CREATE TABLE IF NOT EXISTS portraits (id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE, image BLOB) STRICT");
  // Also remove rejected requests, withdrawn seats and displaced guests.
  db.exec("CREATE TEMP TRIGGER prune_portraits AFTER UPDATE OF body ON rooms "+
    "WHEN json_extract(OLD.body,'$.phase')='lobby' BEGIN "+
    "DELETE FROM portraits WHERE room=NEW.code AND id NOT IN ("+
    "SELECT json_extract(value,'$.id') FROM json_each(NEW.body,'$.seats') UNION ALL "+
    "SELECT json_extract(value,'$.id') FROM json_each(NEW.body,'$.requests')); END");
  const add=db.prepare('INSERT INTO portraits(id,room) VALUES(?,?)');
  const put=db.prepare('UPDATE portraits SET image=? WHERE id=?');
  const read=db.prepare('SELECT image FROM portraits JOIN rooms ON rooms.code=portraits.room WHERE id=? AND expires>?');
  const pending=new Map();
  const fish=picture(fishImage,1024*1024);
  if (fishImage && !fish) throw Error('invalid fish portrait');
  function register({me,code},qq) {
    const id=me.id;
    add.run(id,code);
    // Never block the lobby or a long poll while the image is fetched.
    if (!qq || pending.size>=8) return;
    const task=Promise.resolve().then(()=>load(qq)).then(data=>{
      if (pending.has(id) && picture(data)) put.run(data,id);
    }).catch(()=>{}).finally(()=>pending.delete(id));
    pending.set(id,task);
  }
  async function serve(id,res) {
    if (pending.has(id)) await pending.get(id);
    if (res.destroyed || !db.isOpen) return;
    const row=id==='fish'?null:read.get(id,clock());
    if (id!=='fish' && !row) throw new Problem('not_found',404);
    const file=(id==='fish'?fish:row.image && picture(Buffer.from(row.image))) ?? missing;
    res.writeHead(200,{'Content-Type':file.type,'Content-Length':file.data.length,
      'Cache-Control':'private, max-age=300', 'Cross-Origin-Resource-Policy':'same-origin'});
    res.end(file.data);
  }
  return {register,serve,close:()=>pending.clear()};
}
