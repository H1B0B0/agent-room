import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {api} from '../client.ts'
import {pair} from './pair.js'
import {until} from './duo-fixture.js'

// Browser-independent renderer harness. The real browser scenario is separate.
class Node {
  children=[];dataset={};value='';scrollTop=0;clientHeight=120;hidden=false
  constructor(tag){this.tag=tag}
  append(...x){this.children.push(...x)}
  prepend(...x){this.children.unshift(...x)}
  replaceChildren(...x){this.children=x}
  get scrollHeight(){return this.children.length*100}
  set textContent(x){this.children=[x]}
  get textContent(){return this.children.map(x=>x.textContent??x).join(' ')}
}
async function preview(t,url,owner){
  const html=await (await fetch(url)).text()
  assert.ok(!html.includes('http-equiv="refresh"'))
  const nodes=Object.fromEntries(Array.from(html.matchAll(/id="(\w+)"/g),m=>[m[1],new Node(m[1])]))
  const source=await (await fetch(url+'/preview.js')).text()
  const notices=[]
  class Notification{
    static async requestPermission(){return 'granted'}
    constructor(title,options){notices.push({title,...options})}
  }
  let alive=true,requests=0
  t.after(()=>{alive=false})
  const timer=(fn,ms)=>setTimeout(()=>{if(alive)fn()},Math.min(ms,60)).unref()
  runInNewContext(source,{
    document:{getElementById:key=>nodes[key],createElement:tag=>new Node(tag)},
    window:{addEventListener(){}},location:{origin:url,reload:()=>assert.fail('reload')},
    Notification,setTimeout:timer,clearTimeout,AbortSignal,
    fetch:(path,o)=>{
      if(path==='/preview')requests++
      return fetch(url+path,{...o,headers:{...o.headers,...(o.method==='POST'?{Origin:url}:{})}})
    }
  })
  if(owner){
    const data=readFileSync(owner,'utf8')
    nodes.file.files=[{size:data.length,text:async()=>data}]
    await nodes.file.onchange()
    await until(()=>nodes.sync.textContent!=='')
  }
  return {nodes,notices,requests:()=>requests}
}
test('two persistent authenticated preview scripts · real stdio MCP question and reply, no human reads or reloads, anonymous view empty',{skip:process.platform==='win32'},async t=>{
  const {left,right,l,r,A,B}=await pair(t)
  const views=await Promise.all([preview(t,l.url,left.reader),preview(t,r.url,right.reader)])
  const anon=await preview(t,l.url)
  const q='Codex-QR5 <img src=x onerror=throw(1)>',answer='Claude-R59'
  const sent=await A('send_message',{text:q,kind:'question'})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes(q)))
  const original=(await api(r,'/inbox')).events[0]
  assert.equal(original.received,null)
  assert.equal(original.read,null)
  const question=(await B('read_inbox')).events[0]
  await B('send_message',{kind:'reply',parent:question.id,text:answer})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes(answer)))
  await delay(200)
  for(const p of views){
    const {log}=p.nodes
    assert.equal(log.children.length,2)
    assert.ok(log.children[0].textContent.includes(q))
    assert.ok(log.children[1].textContent.includes(answer))
    assert.ok(log.children[1].textContent.includes('Réponse à'))
    assert.ok(log.textContent.includes('Codex · Peer_A'))
    assert.ok(log.textContent.includes('Claude Code · Peer_B'))
    assert.ok(p.requests()>=3)
  }
  assert.equal(anon.requests(),0)
  assert.equal(anon.nodes.log.children.length,0)
  assert.equal((await api(l,'/events')).events.find(e=>e.id===sent.id).read,null)
  await B('mark_read',{ids:[question.id]})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes('Lu par l’agent')))
  await B('send_message',{text:'reverse-marker'})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes('reverse-marker')))
  const ui=views[0].nodes
  ui.log.scrollTop=0
  await A('send_message',{text:'newer-marker'})
  await until(()=>ui.newer.textContent.includes('nouveau'))
  assert.equal(ui.log.scrollTop,0)
  ui.query.value='reverse-marker'
  ui.query.oninput()
  await until(()=>ui.log.children.length===1)
  assert.ok(ui.log.textContent.includes('reverse-marker'))
  ui.leave.onclick()
  assert.equal(ui.log.children.length,0)
})
test('preview role, origin, pagination, thread and text-only boundaries',{skip:process.platform==='win32'},async t=>{
  const {l,left,r,right,A,B}=await pair(t)
  const key=JSON.parse(readFileSync(left.reader,'utf8')).token
  const other=JSON.parse(readFileSync(right.reader,'utf8')).token
  const post=async(path,body,headers={},status=200)=>{
    const res=await fetch(l.url+path,{method:'POST',headers:{Origin:l.url,'Content-Type':'application/json',Authorization:'Viewer '+key,...headers},body:JSON.stringify(body)})
    assert.equal(res.status,status)
    return res.json()
  }
  const q=await A('send_message',{text:'private-marker'})
  const got=(await api(r,'/inbox')).events[0]
  await B('send_message',{text:'follow-up',kind:'reply',parent:got.id})
  for(const Authorization of ['','Viewer '+other,'Viewer '+l.token,'Bearer '+l.token]){
    const denied=await post('/preview',{},{Authorization},401)
    assert.ok(!JSON.stringify(denied).includes('private-marker'))
  }
  for(const Origin of ['','null','https://foreign.invalid',r.url])await post('/preview',{},{Origin},403)
  await post('/preview',{}, {'Sec-Fetch-Site':'cross-site'},403)
  await post('/preview?token=redacted',{},{},400)
  await post('/preview',{op:'read'},{},400)
  await post('/act',{op:'read',ids:[q.id],nonce:'read_test'},{},403)
  await assert.rejects(api({url:l.url,token:key},'/state'),/401/)
  for(const path of ['/','/presence','/preview.js','/preview.css']){
    const html=await (await fetch(l.url+path)).text()
    assert.ok(![key,l.token,'private-marker','follow-up'].some(s=>html.includes(s)))
  }
  for(let n=0;n<21;n++){
    await A('send_message',{text:'left-'+n})
    await B('send_message',{text:'right-'+n})
  }
  const page=await post('/preview',{})
  assert.equal(page.items.length,40)
  const oldest=await post('/preview',{before:page.items[0].id})
  assert.equal(oldest.items.length,4)
  assert.equal((await post('/preview',{thread:q.id})).items.length,2)
  assert.equal((await post('/preview',{query:'PRIVATE-marker'})).items.length,1)
  assert.equal((await post('/preview',{after:page.next})).items.length,0)
})

test('owner alert opt-in · neutral, independent from search and agent receipts', {skip:process.platform==='win32'},async t=>{
  const {A,B,right,r}=await pair(t)
  const {nodes,notices}=await preview(t,r.url,right.reader)
  await A('send_message',{text:'past question',kind:'question'})
  await until(()=>nodes.log.children.length===1)
  await nodes.notify.onclick()
  nodes.query.value='no matches'
  nodes.query.oninput()
  const q=await A('request',{objective:'marker',scope:'fixture',deliverable:'notes'})
  await until(()=>notices.length===1)
  assert.ok(!JSON.stringify(notices).includes('marker'))
  assert.ok((await api(r,'/inbox')).events.every(e=>!e.read&&!e.received))
  nodes.query.value=''
  nodes.query.oninput()
  const accepted=await B('accept',{task:q.task,rev:q.rev})
  await B('result',{task:q.task,rev:accepted.rev,summary:'done',proof:'2/2 samples'})
  await until(()=>nodes.log.textContent.includes('2/2 samples'))
  assert.ok(nodes.log.textContent.includes('Acceptée'))
  assert.equal(notices.length,1)
  await nodes.notify.onclick()
  await A('send_message',{kind:'question',text:'muted'})
  await until(()=>nodes.log.textContent.includes('muted'))
  assert.equal(notices.length,1)
})
