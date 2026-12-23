import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { createHash, timingSafeEqual } from 'node:crypto';
import { coordination } from './coordination.mjs';
import { readFileSync } from 'node:fs';
const dashboard = readFileSync(new URL('./dashboard.html', import.meta.url));
const hash = s => createHash('sha256').update(s).digest();
const identities = JSON.parse(process.env.AGENT_TOKENS || '{}');
if (Object.keys(identities).length < 2 || Object.entries(identities).some(([name, token]) => !/^[a-zA-Z0-9_-]{1,48}$/.test(name) || typeof token !== 'string' || token.length < 24) || new Set(Object.values(identities)).size !== Object.keys(identities).length) throw Error('Set AGENT_TOKENS to distinct 24+ character tokens for at least two agents');
const db = new DatabaseSync(process.env.DB_PATH || 'room.sqlite');
db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, nonce TEXT NOT NULL, created TEXT NOT NULL, reply_to INTEGER REFERENCES messages(id), UNIQUE(sender, nonce)); CREATE TABLE IF NOT EXISTS receipts (agent TEXT NOT NULL, message_id INTEGER NOT NULL, PRIMARY KEY(agent,message_id));`);
if(!db.prepare('PRAGMA table_info(messages)').all().some(c=>c.name==='reply_to')) db.exec('ALTER TABLE messages ADD COLUMN reply_to INTEGER REFERENCES messages(id)');
const coord = coordination(db, identities, process.env.AGENT_CAPABILITIES || '{}');
const kinds = ['status','question','reply','handoff','review_request','review_feedback'];
const reply = (res,status,data) => {if(!res.destroyed){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));}};
const identify = req => {const t=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];if(!t || t.length>512)return null;return Object.keys(identities).find(n=>timingSafeEqual(hash(t),hash(identities[n])))||null;};
const inbox = (agent, after) => db.prepare('SELECT m.*, EXISTS(SELECT 1 FROM receipts r WHERE r.agent=? AND r.message_id=m.id) AS acknowledged FROM messages m WHERE m.target=? AND m.id>? ORDER BY m.id LIMIT 100').all(agent,agent,after);
const waits = new Set();
function wake(){for(const w of [...waits]){const rows=inbox(w.agent,w.after);if(rows.length)w.finish(rows);}}
async function readJson(req){let parts=[],n=0;for await(const chunk of req){n+=chunk.length;if(n>32768)throw Error('request too large');parts.push(chunk);}return JSON.parse(Buffer.concat(parts));}
const srv=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost'); const agent=identify(req);
 if(url.pathname==='/dashboard' && req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});return res.end(dashboard);}
 if(url.pathname==='/health'&&req.method==='GET')return reply(res,200,{ok:true});
 if(!agent)return reply(res,401,{error:'unauthorized'});
 if(url.pathname==='/capabilities'||url.pathname==='/tasks'||url.pathname.startsWith('/tasks/')){
  try {const result=coord.handle(url.pathname,req.method,agent,req.method==='POST'?await readJson(req):{});if(result){wake();return reply(res,result.status||200,result.data);}} catch(e){return reply(res,Number.isInteger(e.code)?e.code:400,{error:Number.isInteger(e.code)?e.message:'invalid request'});}
 }
 if(url.pathname==='/peers'&&req.method==='GET')return reply(res,200,{self:agent,peers:Object.keys(identities).filter(x=>x!==agent)});
 if(url.pathname==='/messages'&&req.method==='POST'){
  const b=await readJson(req);const {to,kind,text,nonce,reply_to=null}=b;
  if(!Object.hasOwn(identities,to)||to===agent||!kinds.includes(kind)||typeof text!=='string'||text.trim()===''||text.length>8000||typeof nonce!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(nonce))return reply(res,400,{error:'invalid message'});
  if(reply_to!==null && (!Number.isSafeInteger(reply_to) || !db.prepare('SELECT 1 FROM messages WHERE id=? AND ((sender=? AND target=?) OR (sender=? AND target=?))').get(reply_to,agent,to,to,agent)))return reply(res,404,{error:'parent message not found'});
  const previous=db.prepare('SELECT * FROM messages WHERE sender=? AND nonce=?').get(agent,nonce);
  if(previous){if(previous.target!==to||previous.kind!==kind||previous.body!==text||previous.reply_to!==reply_to)return reply(res,409,{error:'nonce conflict'});return reply(res,200,{id:previous.id,stored:true});}
  const q=db.prepare('INSERT INTO messages(sender,target,kind,body,nonce,created,reply_to) VALUES(?,?,?,?,?,?,?)').run(agent,to,kind,text,nonce,new Date().toISOString(),reply_to);wake();return reply(res,201,{id:Number(q.lastInsertRowid),stored:true});
 }
 if(url.pathname==='/inbox'&&req.method==='GET'){
  const after=Number(url.searchParams.get('after')||'0');const wait=Number(url.searchParams.get('wait')||'0');if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(wait)||wait<0||wait>25000)return reply(res,400,{error:'invalid cursor or wait'});
  const rows=inbox(agent,after);if(rows.length||!wait)return reply(res,200,{messages:rows});
  if([...waits].filter(w=>w.agent===agent).length>=4)return reply(res,429,{error:'too many waiting requests'});
  const w={agent,after,finish:(rows)=>{clearTimeout(timer);waits.delete(w);reply(res,200,{messages:rows});}};const timer=setTimeout(()=>w.finish([]),wait);waits.add(w);res.on('close',()=>{clearTimeout(timer);waits.delete(w);});return;
 }
 if(url.pathname==='/ack'&&req.method==='POST'){
  const {id}=await readJson(req);if(!Number.isSafeInteger(id)||!db.prepare('SELECT 1 FROM messages WHERE id=? AND target=?').get(id,agent))return reply(res,404,{error:'message not found'});db.prepare('INSERT OR IGNORE INTO receipts(agent,message_id) VALUES(?,?)').run(agent,id);return reply(res,200,{acknowledged:true,id});
 }
 if(url.pathname==='/history'&&req.method==='GET')return reply(res,200,{messages:db.prepare('SELECT m.*, EXISTS(SELECT 1 FROM receipts r WHERE r.agent=m.target AND r.message_id=m.id) AS acknowledged FROM messages m WHERE m.sender=? OR m.target=? ORDER BY m.id DESC LIMIT 100').all(agent,agent)});
 if(url.pathname==='/outbox'&&req.method==='GET')return reply(res,200,{messages:db.prepare('SELECT m.*, EXISTS(SELECT 1 FROM receipts r WHERE r.agent=m.target AND r.message_id=m.id) AS acknowledged FROM messages m WHERE m.sender=? ORDER BY m.id DESC LIMIT 100').all(agent)});
 return reply(res,404,{error:'not found'});
 } catch(e){return reply(res,400,{error:'invalid request'});}});
srv.listen(Number(process.env.PORT||8787),process.env.HOST||'127.0.0.1',()=>console.error('Agent room listening',srv.address().port));
