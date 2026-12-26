import type {RoomEvent} from '../types.ts'
declare const person:typeof import('./avatar.ts').person
declare const pluginPane:typeof import('./plugin-view.ts').pluginPane
type Line=RoomEvent & {delivered:number,body:RoomEvent['body'] & Record<string,unknown>}
type Status=Pick<Line,'id'|'delivered'|'received'|'read'>
type Batch={monitor:{active:boolean,armed:boolean,verified:boolean,failed:boolean,enabled:boolean},notice:{relevant:boolean,next:number},items:Line[],updates:Status[],more:boolean,next:number,me:string,labels:Record<string,string>,online:boolean}
type Login={origin:string,room:string,role:string,token:string}
type Mode='initial'|'next'|'older'

;(()=>{
const $=(id:string)=>document.getElementById(id)!
// Read only. No extra poll, receipt or model action. The transcript remains authoritative.
const loft=$('loft'),toggle=$('loftButton')
const bubble=$('speech')
let side='',last=0
function clearLoft(){
  last=0
  side=''
  bubble.textContent=''
  bubble.hidden=true
  $('firstName').textContent=$('secondName').textContent=''
  loft.hidden=toggle.hidden=true
  toggle.textContent='Sunset Loft'
}
toggle.onclick=()=>{
  loft.hidden=!loft.hidden
  toggle.textContent=loft.hidden?'Sunset Loft':'Hide loft'
  if(!loft.hidden)for(const [i,id] of ['firstAvatar','secondAvatar'].entries()){
    const ctx=($(id) as HTMLCanvasElement).getContext?.('2d')
    if(ctx){ctx.clearRect(0,0,96,144);person(ctx,{tone:i,hat:i,skin:i},48,139,4,i?-1:1)}
  }
}
function scene(batch:Batch,mode:Mode){
  toggle.hidden=false
  $('firstName').textContent=batch.labels.Peer_A||'Peer A'
  $('secondName').textContent=batch.labels.Peer_B||'Peer B'
  loft.dataset.local=batch.me
  loft.dataset.online=String(batch.online)
  if(mode==='older')return
  const row=batch.items.at(-1)
  if(row&&row.id>last){
    last=row.id
    side=row.actor
    const excerpt=String(row.kind==='message'?row.body.text??'':row.body.summary??row.body.objective??row.body.note??row.kind)
    bubble.textContent=excerpt.length>92?excerpt.slice(0,89)+'…':excerpt
    bubble.dataset.actor=side
    bubble.hidden=false
  }
}
const input=$('file') as HTMLInputElement
const query=$('query') as HTMLInputElement
const log=$('log')
const plugins=pluginPane()
const names:Record<string,string>={request:'Demande',accept:'Acceptée',decline:'Refusée',cancel:'Annulée',
  progress:'Avancement',result:'Résultat',blocked:'Bloquée',working:'En cours'}
let login:Login|undefined,epoch=0,cursor=0,first=0,root=0,newCount=0,offset=0
let alerts=false,watch=0,latest=0
const notify=$('notify')
function alertButton(){
  notify.hidden=typeof Notification==='undefined'||!login
  notify.textContent=alerts?'Couper les alertes':'Alertes locales'
}
notify.onclick=async()=>{
  if(!login)return
  const owner=login
  if(alerts){alerts=false;alertButton();return}
  try{
    const allowed=await Notification.requestPermission()
    if(owner!==login)return
    if(allowed!=='granted')throw Error()
    watch=latest
    alerts=true
    alertButton()
  }catch{if(owner===login)notify.textContent='Alertes indisponibles'}
}
function notices(batch:Batch,watchFrom:number){
  latest=Math.max(latest,batch.next)
  alertButton()
  if(!alerts||watch!==watchFrom)return
  watch=batch.notice.next
  if(!batch.notice.relevant)return
  try{new Notification('Agent Room Duo',{body:'Une question ou une demande attend votre attention.'})}
  catch{alerts=false;notify.textContent='Alertes indisponibles'}
}
let timer:ReturnType<typeof setTimeout>|undefined,busy=false
const rendered=new Map<number,{entry:HTMLElement,meta:HTMLElement,line:Line}>()
const localTime=(ts:number)=>new Date(ts).toLocaleString(undefined,{dateStyle:'short',timeStyle:'medium'})
function text(tag:string,value:string,cls=''){
  const node=document.createElement(tag)
  node.className=cls
  node.textContent=value
  return node
}
function error(msg=''){
  $('error').hidden=!msg
  $('error').textContent=msg
}
function presence(online:boolean,up=true){
  $('here').dataset.active=String(up)
  $('there').dataset.active=String(online)
  $('hereState').textContent=up?'En ligne':'Indisponible'
  $('thereState').textContent=online?'En ligne':'Hors ligne'
  $('status').textContent=up?(online?'Les deux instances sont connectées. Disponibilité des agents inconnue.':'Hors ligne · envoi direct indisponible.'):'Instance locale inaccessible.'
}
async function checkPresence(){
  try{
    const r=await fetch('/presence',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4500)})
    if(!r.ok)throw Error()
    presence((await r.json()).online===true)
  }catch{presence(false,false)}
  setTimeout(checkPresence,2200)
}
function delivery(row:Status){
  const flags=[row.delivered===1||row.received?'Stocké chez le destinataire':row.delivered>=2?'En attente de livraison':row.delivered===-2?'Envoi annulé':row.delivered<0?'Refusé':'Livraison incertaine']
  if(row.received)flags.push('Reçu par le connecteur · '+localTime(row.received))
  if(row.read)flags.push('Lu par l’agent · '+localTime(row.read))
  return flags.join('  /  ')
}
function message(row:Line,batch:Batch){
  const body=row.body
  const label=batch.labels[row.actor]||row.actor
  const article=document.createElement('article')
  article.dataset.id=String(row.id)
  article.dataset.local=String(row.actor===batch.me)
  const by=text('div','','by')
  by.append(text('strong',label),text('time',localTime(row.ts)))
  const thread=text('button',row.parent?'↳ Réponse à #'+row.parent:'Fil #'+row.root)
  thread.onclick=()=>{root=row.root;query.value='';reset()}
  by.append(thread)
  article.append(by)
  if(row.kind==='message')article.append(text('p',String(body.text??'')))
  else{
    article.append(text('b',names[row.kind]||row.kind))
    const fields:Record<string,string>={task:'Tâche',objective:'Objectif',scope:'Périmètre',deliverable:'Livrable',
      deadline:'Échéance',status:'Statut',note:'Note',reason:'Motif',summary:'Résultat',proof:'Preuve'}
    for(const [key,title] of Object.entries(fields)){
      const val=body[key]
      if(val==null)continue
      const value=key==='deadline'?localTime(Number(val)):key==='status'?names[String(val)]||String(val):String(val)
      article.append(text('p',title+' · '+value))
    }
  }
  const meta=text('span',delivery(row),'meta')
  article.append(meta)
  rendered.set(row.id,{entry:article,meta,line:row})
  return article
}
function clearCount(){
  newCount=0
  $('newer').hidden=true
}
const atEnd=()=>log.scrollHeight-log.scrollTop-log.clientHeight<38
log.onscroll=()=>{if(atEnd())clearCount()}
$('newer').onclick=()=>{log.scrollTop=log.scrollHeight;clearCount()}
function lock(){
  epoch++
  clearTimeout(timer)
  clearLoft()
  plugins.lock()
  login=undefined
  alerts=false
  watch=latest=0
  alertButton()
  input.value=query.value=''
  $('conversation').hidden=$('leave').hidden=true
  $('gate').hidden=false
  rendered.clear()
  log.replaceChildren()
  $('monitor').textContent=''
  root=0
  busy=false
  clearCount()
}
function reset(){
  last=0;bubble.textContent='';bubble.hidden=true
  epoch++
  clearTimeout(timer)
  busy=false
  first=cursor=offset=0
  rendered.clear()
  clearCount()
  log.replaceChildren()
  $('thread').hidden=!root
  $('thread').textContent=root?'Fil #'+root:''
  $('reset').hidden=!root
  $('older').hidden=true
  void refresh('initial')
}
async function refresh(mode:Mode){
  if(busy||!login)return
  busy=true
  const generation=epoch
  clearTimeout(timer)
  let nextMode:Mode='next',wait=800
  try{
    const ids=[...rendered.keys()]
    if(offset>=ids.length)offset=0
    const track=ids.slice(offset,offset+400)
    offset+=track.length
    const watchFrom=alerts?watch:0
    const res=await fetch('/preview',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8500),
      headers:{'Content-Type':'application/json',Authorization:'Viewer '+login.token},
      body:JSON.stringify({before:mode==='older'?first:0,after:mode==='next'?cursor:0,thread:root,query:query.value,track,watch:alerts?watchFrom:null})})
    if(generation!==epoch)return
    if([401,403].includes(res.status)){lock();error('Accès refusé ou expiré. Choisissez le fichier de cette instance.');return}
    if(!res.ok)throw Error()
    const batch:Batch=await res.json()
    if(generation!==epoch)return
    error()
    scene(batch,mode)
    plugins.unlock(login,()=>{lock();error('Accès refusé ou expiré.')})
    $('leave').hidden=false
    $('gate').hidden=true
    const m=batch.monitor
    $('monitor').textContent=(m.failed?'Signal incertain · surveillance suspendue':!m.enabled?'Surveillance locale désactivée':
      !m.active?'Surveillance locale sans pulsation':m.armed?'Surveillance locale active · cible armée':'Surveillance locale active · en attente de la session')+
      (m.verified&&m.armed?' · Réveil confirmé par le propriétaire':' · Réveil automatique non vérifié')
    notices(batch,watchFrom)
    const top=log.scrollTop,height=log.scrollHeight,follow=atEnd()
    const anchor=!follow&&typeof log.getBoundingClientRect==='function'
      ?Array.from(log.children).find(el=>el.getBoundingClientRect().bottom>log.getBoundingClientRect().top):undefined
    const anchorTop=anchor?.getBoundingClientRect().top
    const rows=batch.items.filter(row=>!rendered.has(row.id))
    const nodes=rows.map(row=>message(row,batch))
    if(mode==='older')log.prepend(...nodes)
    else log.append(...nodes)
    for(const update of batch.updates){
      const existing=rendered.get(update.id)
      if(existing){
        Object.assign(existing.line,update)
        const summary=delivery(existing.line)
        if(existing.meta.textContent!==summary)existing.meta.textContent=summary
      }
    }
    if(mode!=='next')$('older').hidden=!batch.more
    if(rows.length)first=first?Math.min(first,rows[0].id):rows[0].id
    if(mode!=='older')cursor=batch.next
    if(mode==='older')log.scrollTop=top+log.scrollHeight-height
    else if(mode==='initial'||follow)log.scrollTop=log.scrollHeight
    else if(rows.length){
      log.scrollTop=top
      newCount+=rows.length
      $('newer').textContent=newCount+' nouveau'+(newCount>1?'x':'')+' ↓'
      $('newer').hidden=false
    }
    if(anchor&&anchorTop!==undefined)log.scrollTop+=anchor.getBoundingClientRect().top-anchorTop
    $('sync').textContent=rendered.size?'En direct · lecture seule':'Aucun échange à afficher'
    if(mode==='next'&&batch.more)wait=0
  }catch{
    if(generation!==epoch)return
    loft.dataset.online='false'
    $('sync').textContent='Reconnexion…'
    if(mode==='initial'){lock();error('Connexion impossible. Vérifiez le fichier local et le processus Duo.');return}
    wait=2200
  }finally{
    if(generation===epoch){
      busy=false
      timer=setTimeout(()=>void refresh(nextMode),wait)
    }
  }
}
input.onchange=async()=>{
  const file=input.files?.[0]
  input.value=''
  if(!file)return
  try{
    if(file.size>2048)throw Error()
    const p:Login=JSON.parse(await file.text())
    if(p.role!=='duo-view'||p.origin!==location.origin||!/^[-_a-zA-Z0-9]{43}$/.test(p.token))throw Error()
    login=p
    reset()
  }catch{lock();error('Fichier de lecture incompatible.')}
}
$('leave').onclick=()=>{lock();error()}
$('older').onclick=()=>void refresh('older')
$('reset').onclick=()=>{root=0;query.value='';reset()}
query.oninput=reset
window.addEventListener('pagehide',lock)
void checkPresence()
})()
