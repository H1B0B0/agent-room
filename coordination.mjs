// The coordinator records work intent and ownership, never grants machine access or executes work.
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/;
const nonceOk = /^[a-zA-Z0-9_-]{8,100}$/;
const textOk = (v, max=2000) => typeof v==='string' && v.trim().length>0 && v.length<=max;
const fail=(code,error)=>Object.assign(new Error(error),{code});
export function coordination(db, identities, config = '{}') {
 const capabilities=JSON.parse(config);
 if(!capabilities || typeof capabilities!=='object' || Array.isArray(capabilities) || Object.entries(capabilities).some(([k,v])=>!Object.hasOwn(identities,k)||!Array.isArray(v)||v.length>32||v.some(x=>typeof x!=='string'||!slug.test(x))||new Set(v).size!==v.length))throw Error('AGENT_CAPABILITIES must map known agent names to arrays of nonsecret capability labels');
 const caps=a=>Object.hasOwn(capabilities,a)?capabilities[a]:[];
 db.exec(`CREATE TABLE IF NOT EXISTS tasks(ticket TEXT PRIMARY KEY,title TEXT NOT NULL, creator TEXT NOT NULL, owner TEXT NOT NULL, priority TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY AUTOINCREMENT, ticket TEXT NOT NULL REFERENCES tasks(ticket), requester TEXT NOT NULL, recipient TEXT NOT NULL, kind TEXT NOT NULL, capability TEXT, context TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', nonce TEXT NOT NULL, result TEXT, created TEXT NOT NULL, updated TEXT NOT NULL, UNIQUE(requester,nonce));
 CREATE UNIQUE INDEX IF NOT EXISTS one_active_request ON requests(ticket) WHERE status IN ('pending','accepted');
 CREATE TABLE IF NOT EXISTS task_events(id INTEGER PRIMARY KEY AUTOINCREMENT,ticket TEXT NOT NULL,request_id INTEGER,actor TEXT NOT NULL,event TEXT NOT NULL,created TEXT NOT NULL);`);
 const task=t=>db.prepare('SELECT * FROM tasks WHERE ticket=?').get(t);
 const request=id=>db.prepare('SELECT * FROM requests WHERE id=?').get(id);
 const visible=(t,a)=>t&&(t.creator===a||t.owner===a||db.prepare('SELECT 1 FROM requests WHERE ticket=? AND (recipient=? OR requester=?)').get(t.ticket,a,a));
 const at=()=>new Date().toISOString();
 const event=(t,id,a,e)=>db.prepare('INSERT INTO task_events(ticket,request_id,actor,event,created) VALUES(?,?,?,?,?)').run(t,id,a,e,at());
 const message=(sender,target,kind,body,key)=>db.prepare('INSERT INTO messages(sender,target,kind,body,nonce,created) VALUES(?,?,?,?,?,?)').run(sender,target,kind,JSON.stringify(body),'coord:'+key,at());
 const transaction=f=>{db.exec('BEGIN IMMEDIATE');try{const r=f();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;}};
 const check=(condition,code,err)=>{if(!condition)throw fail(code,err);};
 function handle(path,method,a,b={}){
  if(path==='/capabilities'&&method==='GET')return {data:{peers:Object.keys(identities).map(name=>({name,capabilities:caps(name),self:name===a})),note:'Owner-declared labels only; not permission or proof of access.'}};
  if(path==='/tasks'&&method==='GET'){
   const rows=db.prepare('SELECT * FROM tasks ORDER BY created DESC').all().filter(t=>visible(t,a));
   return {data:{tasks:rows.map(t=>({...t,requests:db.prepare('SELECT * FROM requests WHERE ticket=? AND (requester=? OR recipient=?) ORDER BY id').all(t.ticket,a,a),events:db.prepare('SELECT id,request_id,actor,event,created FROM task_events WHERE ticket=? ORDER BY id').all(t.ticket)}))}};
  }
  if(method!=='POST'||!path.startsWith('/tasks/'))return null;
  if(path==='/tasks/claim')return transaction(()=>{
   const {ticket,title,priority='normal'}=b;
   check(typeof ticket==='string'&&slug.test(ticket)&&textOk(title,160)&&['normal','urgent'].includes(priority),400,'invalid task');
   const prev=task(ticket);if(prev){check(prev.creator===a&&prev.title===title&&prev.priority===priority,409,'ticket already exists');return {data:{task:prev,duplicate:true}};}
   db.prepare('INSERT INTO tasks(ticket,title,creator,owner,priority,created) VALUES(?,?,?,?,?,?)').run(ticket,title,a,a,priority,at());event(ticket,null,a,'claimed');return {status:201,data:{task:task(ticket)}};
  });
  if(path==='/tasks/request')return transaction(()=>{
   const {ticket,to,kind,capability=null,context,nonce}=b;
   check(typeof ticket==='string'&&slug.test(ticket)&&Object.hasOwn(identities,to)&&to!==a&&['test','handoff','help'].includes(kind)&&textOk(context)&&typeof nonce==='string'&&nonceOk.test(nonce),400,'invalid request');
   check(capability===null||(typeof capability==='string'&&slug.test(capability)),400,'invalid capability');
   check(kind!=='test'||capability!==null,400,'test requests need a capability label');
   const prev=db.prepare('SELECT * FROM requests WHERE requester=? AND nonce=?').get(a,nonce);
   if(prev){check(prev.ticket===ticket&&prev.recipient===to&&prev.kind===kind&&prev.capability===capability&&prev.context===context,409,'nonce conflict');return {data:{request:prev,duplicate:true}};}
   const t=task(ticket);check(t&&t.owner===a,404,'task not owned by sender');check(t.status==='open',409,'task closed');
   check(capability===null||caps(to).includes(capability),422,'recipient has not declared required capability');
   check(!db.prepare("SELECT 1 FROM requests WHERE ticket=? AND status IN ('pending','accepted')").get(ticket),409,'an active request already exists');
   const now=at(), id=Number(db.prepare('INSERT INTO requests(ticket,requester,recipient,kind,capability,context,nonce,created,updated) VALUES(?,?,?,?,?,?,?,?,?)').run(ticket,a,to,kind,capability,context,nonce,now,now).lastInsertRowid);
   event(ticket,id,a,'requested');message(a,to,'task_request',{request_id:id,ticket,kind,capability,context,priority:t.priority},`${id}:requested`);return {status:201,data:{request:request(id)}};
  });
  if(['/tasks/accept','/tasks/decline','/tasks/result'].includes(path))return transaction(()=>{
   const {request_id:id}=b;check(Number.isSafeInteger(id),400,'invalid request identifier');const r=request(id);check(r&&r.recipient===a,404,'request not found');const t=task(r.ticket);const next=path.endsWith('accept')?'accepted':path.endsWith('decline')?'declined':'completed';
   const result=next==='completed'?b.result:null;if(next==='completed')check(textOk(result,4000),400,'result required');
   if(r.status===next){check(next!=='completed'||r.result===result,409,'different result already stored');return {data:{request:r,task:t,duplicate:true}};}
   check(next==='completed'?r.status==='accepted':r.status==='pending',409,'invalid state transition');
   check(t.status==='open'&&t.owner===(r.kind==='handoff'&&next==='completed'?a:r.requester),409,'task owner changed');
   if(next==='accepted'){check(r.capability===null||caps(a).includes(r.capability),422,'required capability no longer declared');if(r.kind==='handoff')db.prepare('UPDATE tasks SET owner=? WHERE ticket=?').run(a,r.ticket);}
   if(next==='completed'&&r.kind==='handoff')db.prepare("UPDATE tasks SET status='done' WHERE ticket=?").run(r.ticket);
   db.prepare('UPDATE requests SET status=?, result=?, updated=? WHERE id=?').run(next,result,at(),id);event(r.ticket,id,a,next);message(a,r.requester,'task_'+next,{request_id:id,ticket:r.ticket,kind:r.kind,status:next,result,owner:task(r.ticket).owner},`${id}:${next}`);
   return {data:{request:request(id),task:task(r.ticket)}};
  });
  if(path==='/tasks/cancel')return transaction(()=>{
   const r=request(b.request_id);check(r&&r.requester===a,404,'request not found');if(r.status==='cancelled')return {data:{request:r,duplicate:true}};check(r.status==='pending',409,'only pending requests may be cancelled');db.prepare("UPDATE requests SET status='cancelled',updated=? WHERE id=?").run(at(),r.id);event(r.ticket,r.id,a,'cancelled');message(a,r.recipient,'task_cancelled',{request_id:r.id,ticket:r.ticket},`${r.id}:cancelled`);return {data:{request:request(r.id)}};
  });
  if(path==='/tasks/finish')return transaction(()=>{
   const t=task(b.ticket);check(t&&t.owner===a,404,'task not owned');if(t.status==='done')return {data:{task:t,duplicate:true}};check(!db.prepare("SELECT 1 FROM requests WHERE ticket=? AND status IN ('pending','accepted')").get(t.ticket),409,'active request');db.prepare("UPDATE tasks SET status='done' WHERE ticket=?").run(t.ticket);event(t.ticket,null,a,'finished');return {data:{task:task(t.ticket)}};
  });
  return null;
 }
 return {handle};
}
