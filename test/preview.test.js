import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFileSync,writeFileSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {api} from '../client.ts'
import {pair} from './pair.js'
import {until} from './duo-fixture.js'

// Browser-independent renderer harness. The real browser scenario is separate.
class Node {
  children=[];dataset={};value='';scrollTop=0;clientHeight=120;hidden=false
  constructor(tag){this.tag=tag}
  setAttribute(name,value){this[name]=value}
  querySelector(tag){
    for(const n of this.children){
      if(n.tag===tag)return n
      const match=n.querySelector?.(tag)
      if(match)return match
    }
  }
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
  for(const m of html.matchAll(/id="(\w+)" hidden/g))nodes[m[1]].hidden=true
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
    window:{addEventListener(){},confirm(){return true}},location:{origin:url,reload:()=>assert.fail('reload')},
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
  assert.ok(anon.nodes.loft.hidden&&anon.nodes.loftButton.hidden)
  assert.equal(anon.nodes.speech.textContent,'')
  for(const p of views){
    assert.ok(!p.nodes.loftButton.hidden)
    assert.ok(!p.nodes.loft.hidden&&!p.nodes.dock.hidden)
    p.nodes.loftButton.onclick()
    assert.equal(p.nodes.shell.dataset.wide,'true')
    p.nodes.loftButton.onclick()
    assert.equal(p.nodes.shell.dataset.wide,'false')
  }
  assert.equal((await fetch(l.url+'/loft.png')).headers.get('content-type'),'image/png')
  assert.equal((await fetch(l.url+'/loft.png',{headers:{Origin:r.url}})).status,403)
  const q='Codex-QR5 <img src=x onerror=throw(1)>',answer='Claude-R59'
  const sent=await A('send_message',{text:q,kind:'question'})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes(q)))
  for(const p of views)assert.equal(p.nodes.speech.textContent,q)
  const original=(await api(r,'/inbox')).events[0]
  assert.equal(original.received,null)
  assert.equal(original.read,null)
  const question=(await B('read_inbox')).events[0]
  await B('send_message',{kind:'reply',parent:question.id,text:answer})
  await until(()=>views.every(p=>p.nodes.log.textContent.includes(answer)))
  await delay(200)
  for(const p of views){
    const {log}=p.nodes
    assert.equal(p.nodes.speech.textContent,answer)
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
  assert.equal(ui.speech.textContent,'')
  assert.ok(ui.loft.hidden&&ui.loftButton.hidden)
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

test('plugin tab · real polling, local switch, untrusted text, lock and revocation',{skip:process.platform==='win32'},async t=>{
  const {gallery}=await import('./gallery.js')
  const {l,left,measure,B,a,digest}=await gallery(t)
  const {nodes:n,notices}=await preview(t,l.url,left.reader)
  assert.equal(n.plugins.hidden,true)
  assert.equal(n.pluginBody.textContent,'')
  n.pluginTab.onclick()
  await until(()=>n.pluginBody.textContent.includes('Atlas'))
  assert.equal(n.pluginPicker.children.length,3)
  assert.match(n.pluginBody.textContent,/Niveau du pair/)
  assert.ok(!n.pluginBody.textContent.includes('hidden-by-schema'))
  assert.ok(!n.plugins.hidden&&n.conversation.hidden)
  if(process.env.AGENT_ROOM_DOM_CAPTURE)capture(n)
  const attack='<img src=x onerror=alert(1)>'
  await measure(B,99,attack,41)
  await until(()=>n.pluginBody.textContent.includes(attack))
  assert.equal(n.pluginBody.querySelector('img'),undefined)
  assert.equal(n.pluginBody.querySelector('progress').value,99)
  n.pluginPicker.children.find(x=>x.textContent.includes('Journal partagé')).onclick()
  await until(()=>n.pluginBody.textContent.includes('Essai de présentation'))
  n.pluginPicker.children.find(x=>x.textContent.includes('Reperes')).onclick()
  await until(()=>n.pluginBody.textContent.includes('42'))
  n.pluginPicker.children.find(x=>x.textContent.includes('Atelier')).onclick()
  await until(()=>n.pluginBody.textContent.includes(attack))
  await a.go('plugin-disable',digest)
  await until(()=>n.pluginBody.textContent.includes('Accès local désactivé'))
  assert.ok(!n.pluginBody.textContent.includes(attack))
  n.chatTab.onclick()
  assert.ok(n.plugins.hidden&&!n.conversation.hidden)
  n.pluginTab.onclick()
  await until(()=>n.pluginPicker.children.length===3)
  n.leave.onclick()
  await delay(140)
  assert.equal(n.pluginPicker.textContent+n.pluginBody.textContent,'')
  assert.ok(n.sections.hidden&&n.plugins.hidden)
  assert.equal(notices.length,0)
})

// Opt-in, offline snapshot of the rendered fixture DOM only. No profile,
// credentials, links, runtime code or remote content from a real workspace.
function capture(n){
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  function html(node){
    if(typeof node==='string')return escape(node)
    const attrs=(node.className?' class="'+escape(node.className)+'"':'')+
      (node.dataset.selected?' data-selected="'+node.dataset.selected+'"':'')+
      (node.tag==='progress'?' max="'+node.max+'" value="'+node.value+'"':'')
    return '<'+node.tag+attrs+'>'+node.children.map(html).join('')+'</'+node.tag+'>'
  }
  const style=readFileSync(new URL('../web/preview.css',import.meta.url),'utf8')
  const page=`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Agent Room · Aperçu fictif</title><style>${style} button{cursor:default}</style>
<main><header><h1>Agent Room <small>DUO</small></h1><span>Exemple fictif · capture statique</span></header>
<nav id="sections"><button disabled>Conversation</button><button disabled data-selected="true">Plugins</button></nav>
<section id="plugins"><header><h2>Plugins<span id="pluginStats">${n.pluginStats.textContent}</span></h2><span>Lecture seule</span></header>
<div id="pluginLayout"><div id="pluginPicker">${n.pluginPicker.children.map(html).join('')}</div>
<div id="pluginBody">${n.pluginBody.children.map(html).join('')}</div></div></section></main></html>`
  writeFileSync(process.env.AGENT_ROOM_DOM_CAPTURE,page,{flag:'wx'})
}

test('Sunset Loft is the only Duo layout · decorations are local and cleared by lock',async t=>{
  const {left,right,l,r,A,B}=await pair(t)
  const before=(await api(l,'/events')).events
  const {nodes:n}=await preview(t,l.url,left.reader)
  const choose=label=>{
    const button=n.choices.children.find(c=>c.tag==='button'&&c.textContent.startsWith(label))
    assert.ok(button,label)
    button.onclick()
  }
  assert.equal(n.shell.dataset.open,'true')
  assert.ok(!n.loft.hidden&&!n.conversation.hidden&&!n.dock.hidden)
  const html=await (await fetch(l.url)).text()
  for(const [id,path] of [['loftArt','loft'],['roomArt','wall']]){
    assert.match(html,new RegExp('<img id="'+id+'"[^>]+src="/'+path+'.png"'))
    const art=await fetch(l.url+'/'+path+'.png')
    assert.equal(art.status,200)
    assert.deepEqual(Buffer.from(await art.arrayBuffer()),readFileSync('studio/src/'+path+'.png'))
  }
  assert.ok(!n.loftArt.hidden&&n.roomArt.hidden)
  assert.ok(!(await (await fetch(l.url+'/preview.css')).text()).includes('--backdrop'))
  assert.equal((await fetch(l.url+'/wall.png',{headers:{Origin:'https://other.invalid'}})).status,403)
  n.actorB.onclick()
  choose('Coiffure')
  choose('Teint')
  choose('Tenue')
  choose('Terminé')
  n.rooms.onclick()
  const hostile='<img src=x>'
  n.choices.children.find(c=>c.tag==='input').value=hostile
  choose('+ Créer')
  choose('Gauche')
  choose('Tapis')
  choose('+ Aile')
  assert.equal(n.place.textContent,hostile+' · 2 ▾')
  assert.equal(n.place.querySelector('img'),undefined)
  choose('Aile 1')
  assert.match(n.choices.textContent,/Gauche · Canapé/)
  assert.match(n.choices.textContent,/Tapis · Océan/)
  choose('Terminé')
  assert.equal(n.world.dataset.edit,'false')
  assert.ok(!n.meet&&!n.office&&!n.home)
  const {nodes:other}=await preview(t,r.url,right.reader)
  async function move(agent,place){
    await agent('workspace_move',{place,revision:(await agent('room_state')).workspace.revision})
  }
  await move(B,'Peer_B')
  await move(A,'Peer_B')
  for(const view of [n,other]){
    await until(()=>view.world.dataset.a==='Peer_B'&&view.world.dataset.b==='Peer_B')
    assert.ok(!view.furniture.hidden&&view.loftArt.hidden&&!view.roomArt.hidden)
    assert.match(view.place.textContent,/Bureau Peer_B/)
  }
  await move(A,'meeting')
  await until(()=>n.world.dataset.a==='meeting'&&n.world.dataset.place==='loft')
  assert.equal(n.world.dataset.b,'Peer_B')
  await move(B,'meeting')
  for(const view of [n,other])await until(()=>view.place.textContent.startsWith('Réunion'))
  assert.deepEqual((await api(l,'/events')).events,before)
  await B('send_message',{text:'from other workstation'})
  await until(()=>n.speech.textContent==='from other workstation')
  assert.equal(n.tail.dataset.actor,'Peer_B')
  n.quiet.onclick()
  assert.ok(n.tail.hidden)
  assert.equal(n.log.children.length,1)
  await move(A,'Peer_A')
  await until(()=>n.world.dataset.place==='loft')
  assert.equal(n.world.dataset.b,'meeting')
  assert.ok(!n.loftArt.hidden&&n.roomArt.hidden)
  n.leave.onclick()
  assert.ok(n.editor.hidden&&n.dock.hidden&&n.loft.hidden)
  assert.ok(!n.place.textContent.includes(hostile))
  assert.equal(n.whereA.textContent+n.whereB.textContent,'')
  assert.equal(n.choices.children.length,0)
  assert.equal(n.speech.textContent,'')
})

test('managed viewer · local maintenance credential, check, opt in/out and clear on lock',{skip:process.platform==='win32'},async t=>{
  const {supervise}=await import('../duo/manager.ts')
  const {installed}=await import('../duo/channel.ts')
  const {run}=await import('../room.ts')
  const {join}=await import('node:path')
  let calls=0
  const boot=async(args,options)=>{
    if(!['create','join'].includes(args[0]))return run(args,options)
    const s=await supervise(args,{...options,feed:async()=>{calls++;return {upstream:installed,release:null}}})
    return {...s.current,close:s.close}
  }
  const {left,l,right,r}=await pair(t,boot,boot)
  const {nodes:n}=await preview(t,l.url,left.reader)
  const {nodes:guest}=await preview(t,r.url,right.reader)
  const {nodes:anon}=await preview(t,l.url)
  assert.ok(anon.upgrades.hidden&&anon.upgradePanel.hidden)
  assert.ok(n.upgrades.textContent.includes(installed))
  n.upgrades.onclick()
  assert.ok(!n.upgradePanel.hidden&&n.upgradeActions.hidden)
  const load=async path=>{
    const data=readFileSync(path,'utf8')
    n.adminFile.files=[{size:data.length,text:async()=>data}]
    await n.adminFile.onchange()
  }
  await load(left.reader)
  assert.ok(n.upgradeActions.hidden)
  await load(join(right.home,'updates.private'))
  assert.ok(n.upgradeActions.hidden)
  await load(join(left.home,'updates.private'))
  assert.ok(!n.upgradeActions.hidden)
  assert.equal(calls,0)
  await n.checkPatch.onclick()
  await until(()=>n.upgradeStatus.textContent.includes('Aucun nouveau'))
  assert.equal(calls,1)
  await n.automatic.onclick()
  await until(()=>n.buildInfo.textContent.includes('Auto activé'))
  assert.ok(guest.buildInfo.textContent.includes('Auto désactivé'))
  await n.automatic.onclick()
  await until(()=>n.buildInfo.textContent.includes('Auto désactivé'))
  n.leave.onclick()
  assert.ok(n.upgradePanel.hidden&&n.upgrades.hidden)
  assert.equal(n.upgrades.textContent,'')
})
