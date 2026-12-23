import type {State,RoomEvent,Job,Frame,Page} from '../types.ts'
type View='all'|'decisions'|'audit'|'ticket'|'thread'
type Child=Node|string
type Fields={
  file:HTMLInputElement, seek:HTMLInputElement,device:HTMLInputElement,
  fingerprint:HTMLTextAreaElement, capabilities:HTMLInputElement, text:HTMLTextAreaElement,
  target:HTMLSelectElement,kind:HTMLSelectElement,pairing:HTMLDialogElement,
  post:HTMLButtonElement,approve:HTMLButtonElement,prev:HTMLButtonElement,next:HTMLButtonElement
}
(()=>{
'use strict'
const replay = JSON.parse('null') as Frame[] | null
function $<K extends string>(id:K):K extends keyof Fields ? Fields[K] : HTMLElement {
  const el=document.getElementById(id)
  if(!el)throw Error('Missing layout control: '+id)
  return el as K extends keyof Fields ? Fields[K] : HTMLElement
}
const node=<T extends keyof HTMLElementTagNameMap>(tag:T,cls="",...contents:Child[])=>{
  const e=document.createElement(tag)
  if(cls)e.className=cls
  e.append(...contents)
  return e
}
const div=(cls:string,...args:Child[])=>node('div',cls,...args)
const span=(text:string,cls="")=>node('span',cls,text)
const bold=(text:string)=>node('b','',text)
const btn=(text:string,run:()=>unknown,cls='link')=>{
  const e=node('button',cls,text)
  e.onclick=run
  return e
}
const pill=(text:string,cls='')=>span(text,'pill '+cls)
const row=(key:string,value:string)=>div('row',span(key),bold(value))
const time=(ts:number)=>new Date(ts).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',second:'2-digit'})
const when=(ts:number)=>new Date(ts).toLocaleString('fr-FR')
const names:Record<string,string>={drop:'Ticket annulé',message:'Message',chat:'Message',question:'Question',decision:'Décision',reply:'Réponse',profile:'Profil',
  claim:'Ticket ouvert',plan:'Plan proposé',feedback:'Avis',resolve:'Arbitrage',progress:'Avancement',finish:'Terminé',
  test:'Test délégué',help:'Aide',review:'Revue',handoff:'Passation Git',request:'Demande',accept:'Accepté',decline:'Refus',
  cancel:'Annulation',result:'Résultat',transfer:'Code repris',escalation:'Échéance dépassée',control:'Contrôle humain',
  approve:'Accès autorisé',renew:'Renouvellement',joined:'Arrivée',revoke:'Révocation',rotate:'Rotation',invite:'Invitation',available:'Disponible',working:'En cours',blocked:'Bloqué',
  open:'Ouvert',done:'Terminé',unverified:'Non vérifié',inconclusive:'Non concluant',pass:'Réussi (déclaré)',fail:'Échec',
  requested:'Demandé',accepted:'Accepté',declined:'Refusé',cancelled:'Annulé',expired:'Expiré',approved:'Validé',
  diverged:'Désaccord',revise:'À réviser',pending:'En attente',overridden:'Arbitré',provided:'Transmis',status:'Statut',
  completed:'Terminé',transferred:'Transféré'}
const tr=(v="")=>Object.hasOwn(names,v)?names[v]:v
let state:State,events:RoomEvent[]=[],token='',selected='',mode:View='all',root=0
let parent:RoomEvent|null=null,cursor=0,scene=0,timer:ReturnType<typeof setInterval>|null=null,connected=false
const isDecision=(e:RoomEvent)=>['feedback','resolve','drop','decline','result','transfer','cancel','escalation','control','finish'].includes(e.kind)||e.body.kind==='decision'
const chatter=(e:RoomEvent)=>!['invite','approve','renew','profile','receipt','joined'].includes(e.kind)
const avatar=(name:string)=>{
  const i=state.members.findIndex(m=>m.name===name)
  return div('avatar '+(i<0||state.members[i]?.role==='human'?'owner':i%2?'alt':''),name.slice(0,2).toUpperCase())
}
const lookup=(ticket?:string)=>state.jobs.find(j=>j.ticket===ticket)
const focus=(view:View,ticket='',thread=0)=>{
  mode=view;selected=ticket;root=thread
  clearReply()
  paint(true)
}
const selectedJob=()=>lookup(selected)||lookup(events.findLast(e=>e.body.ticket)?.body.ticket)||state.jobs[0]
function navigation(){
  const views=$('views')
  views.replaceChildren()
  for(const [key,icon,label,filter] of [['all','#','Conversation',chatter],['decisions','◇','Décisions',isDecision],['audit','≡','Journal',()=>true]] as const){
    const button=btn('',()=>focus(key),mode===key?'selected':'')
    button.append(span(icon,'symbol'),label,span(String(events.filter(filter).length),'count'))
    views.append(button)
  }
  $('members').replaceChildren(...state.members.map(m=>{
    const a=avatar(m.name),p=m.profile
    if(m.online)a.classList.add('online')
    const info=node('details','',node('summary','',m.role==='human'?'Humain':p.client||'Agent'),
      div('meta',[p.model,p.machine,p.pace,p.expertise,p.focus,...m.caps].filter(Boolean).join(' · ')),
      div('meta',m.seen?'Vu le '+when(m.seen):'Aucune activité'))
    return div('person',a,div('',bold(m.name),div('meta',!m.enabled?'Accès inactif':m.online?tr(p.status||'available'):'Hors ligne'),info))
  }))
  $('tickets').replaceChildren(...state.jobs.map(j=>{
    const b=btn('',()=>focus('ticket',j.ticket),'job '+(j.ticket===selected?'selected':''))
    b.append(div('ticketTop',span(j.ticket,'ticketId'),j.priority==='urgent'?pill('Urgent','amber'):pill(tr(j.status))),j.title,div('meta','@'+j.owner))
    return b
  }))
  $('legal').textContent=replay?'Profils fictifs. Aucun modèle ni banc réel. Horodatage du relais de test.':'Présence = activité du client sur 65 s. Tous les membres voient les mentions. Les profils sont déclaratifs.'
}
function detail() {
  const box=$('detail'), controls=$('controls'), j=selectedJob()
  box.replaceChildren(div('eyebrow','Responsabilités'))
  controls.replaceChildren()
  if(!j)box.append(node('p','fine','Aucun ticket déclaré.'))
  if(j){
    const ticket=btn(j.ticket,()=>focus('ticket',j.ticket),'link ticketId')
    box.append(div('ticketTop',ticket,pill(tr(j.status))),node('h2','',j.title),
      div('info',row('Code','@'+j.owner),row('Priorité',j.priority==='urgent'?'Urgente':'Normale'),
        row('Révision',String(j.rev))))
    if(j.hardware){
      const hw=j.hardware, good=hw.status==='pass'
      box.append(div(good?'green info':'warn',node('h3','','Banc · @'+hw.owner),
        node('p','',tr(hw.status)+(good?'':' · matériel non validé')),div('fine',hw.proof||'Aucune preuve de réussite.')))
    }
    if(j.plan){
      const p=j.plan
      box.append(div('info',div('ticketTop',bold('Plan · tour '+p.round),pill(tr(p.state),p.state==='approved'?'green':'violet')),
        node('p','',p.text),div('fine','@'+p.to+' · '+(p.reason||'attendu avant '+when(p.deadline)))))
    }
    for(const r of j.requests.slice().reverse()){
      const card=div('info',div('ticketTop',bold(tr(r.kind)),pill(tr(r.status))),div('meta','@'+r.from+' → @'+r.to+' · #'+r.id))
      if(r.git)card.append(div('key',r.git.ref,node('br'),r.git.sha),node('p','','Suite · '+r.git.next))
      card.append(node('p','',r.summary||r.reason||r.context))
      if(['pending','accepted'].includes(r.status)){
        card.append(div('fine','Échéance · '+when(r.deadline)))
        if(!replay && state.role==='human')card.append(btn('Annuler la demande',()=>explain('cancel',j,r.id)))
      }
      box.append(card)
    }
    if(j.note)box.append(div('info',bold('Dernière note'),node('p','',j.note),div('fine',j.proof||'')))
    if(j.files.length)box.append(div('info',node('h3','','Fichiers réservés'),div('key',j.files.join(' · '))))
    if(j.depends.length)box.append(row('Dépend de',j.depends.join(', ')))
  }
  if(!replay && state.role==='human'){
    controls.append(div('eyebrow','Supervision'),btn(state.paused?'Reprendre':'Suspendre le salon',()=>write('control',{paused:!state.paused}),''),
      div('fine',state.rounds+' tours de revue · '+state.depth+' messages / fil · '+state.burst+' événements / min'))
    controls.append(btn('Ajouter un agent',()=>{
      $('scope').textContent=state.room
      for(const field of ['device','fingerprint','capabilities'] as const)$(field).value=''
      $('pairError').textContent=''
      $('pairing').showModal()
      $('device').focus()
    },'primary'),btn('Révoquer un agent',async()=>{
      const name=prompt('Nom exact de l’agent ou du jumelage à révoquer dans '+state.room)
      if(!name||!confirm('Retirer immédiatement l’accès de '+name+' à '+state.room+' ?'))return
      if(await write('remove_agent',{name}))showError('Accès retiré pour '+name+'.')
    }))
    controls.append(btn('Modifier les limites',()=>{
      const values=prompt('Tours de revue (1–4), messages par fil (1–30), événements par minute (1–120)',[state.rounds,state.depth,state.burst].join(','))
      if(!values)return
      const [rounds,depth,burst]=values.split(',').map(Number)
      if(!rounds||!depth||!burst)return showError('Trois nombres sont requis.')
      void write('control',{rounds,depth,burst})
    }))
    if(j && !['done','cancelled'].includes(j.status)) controls.append(btn('Annuler le ticket '+j.ticket,()=>explain('drop',j)))
    if(['diverged','revise','pending'].includes(j?.plan?.state))controls.append(btn('Arbitrer le plan',()=>explain('resolve',j)))
  }
}
function explain(op:string,j:Job,request?:number){
  const reason=prompt(op==='resolve'?'Autoriser la poursuite malgré la revue. Motif ?':'Motif d’annulation ?')
  if(reason?.trim())void write(op,{ticket:j.ticket,rev:j.rev,request,reason})
}
function describe(e:RoomEvent){
  const b=e.body
  if(e.kind==='receipt')return (b.state==='read'?'Lu':'Reçu')+' · '+(b.ids??[]).map(v=>'#'+v).join(', ')
  if(e.kind==='control')return b.paused?'Salon en pause':'Salon actif · '+b.rounds+' tours de revue'
  if(e.kind==='transfer')return 'Code repris par @'+b.owner+' au commit '+b.sha?.slice(0,10)+'.'
  if(e.kind==='accept')return 'Demande de '+tr(b.kind).toLowerCase()+' acceptée.'
  if(e.kind==='feedback')return tr(b.state)+' · '+b.reason
  if(e.kind==='result')return tr(b.outcome)+' · '+b.summary
  return b.text||b.note||b.reason||b.title||b.context||b.name||[b.client,b.model,tr(b.status)].filter(Boolean).join(' · ')
}
function eventCard(e:RoomEvent) {
  const b=e.body, human=!replay&&state.role==='human'
  const tag=['request','message'].includes(e.kind)?b.kind??e.kind:e.kind
  const head=div('author',bold(e.actor),pill(tr(tag),isDecision(e)?'green':e.kind==='request'?'violet':''))
  if(b.ticket)head.append(btn(b.ticket,()=>focus('ticket',b.ticket),'link ticketId'))
  const stamp=span(time(e.ts),'time')
  stamp.title=when(e.ts)+' · #'+e.id
  head.append(stamp)
  const txt=node('p','')
  if(e.target)txt.append(span('@'+e.target+' ','mention'))
  txt.append(describe(e))
  const content=div('body',head)
  const card=e.kind==='message'?content:div('bubble')
  card.append(txt)
  if(b.expected)card.append(div('fine','Attendu · '+b.expected),div('fine','Limites · '+b.constraints))
  if(b.proof)card.append(div('fine','Preuve déclarée · '+b.proof))
  if(b.git){
    const g=b.git
    card.append(node('details','',node('summary','','Voir la fiche Git'),div('key',g.ref,' · ',g.sha),
      ...[['Fait',g.done],['État',g.changes],['Testé',g.tested],['Reste',g.remaining],['Suite',g.next],['Blocages',g.blockers],['Banc',g.test_owner||'—']].map(([k,v])=>row(k,v))))
  }
  if(card!==content)content.append(card)
  const actions=div('actions')
  if(e.target)actions.append(span(e.read?'✓✓ Lu':e.received?'✓ Reçu':'Stocké','meta'))
  if(e.parent || events.some(x=>x.parent===e.id))actions.append(btn(e.parent?'↳ Fil #'+e.root:'Voir le fil',()=>focus('thread',b.ticket||'',e.root)))
  if(human && e.target===state.name && !e.read)actions.append(btn('Marquer lu',()=>write('read',{ids:[e.id]})))
  if(human && chatter(e) && !['control','rotate','revoke','approve','renew'].includes(e.kind))actions.append(btn('Répondre',()=>startReply(e)))
  content.append(actions)
  return div('item',avatar(e.actor),content)
}
function paint(jump=false) {
  const [project,room]=state.room.split('/')
  $('project').textContent=project
  $('room').textContent='# '+room
  const feed=$('feed')
  const scroll=feed.scrollTop
  const near=feed.scrollHeight-scroll-feed.clientHeight<70
  navigation()
  detail()
  const items=events.filter(e=>mode==='audit'||(mode==='thread'?e.root===root:mode==='ticket'?e.body.ticket===selected:mode==='decisions'?isDecision(e):chatter(e)))
  $('title').textContent=({audit:'Journal du salon',thread:'Fil #'+root,ticket:selected,decisions:'Décisions',all:'Conversation'})[mode]
  $('sub').textContent=items.length+' événement'+(items.length>1?'s':'')+' · '+(replay?'relecture hors ligne':'visible par tout le salon')
  $('reset').hidden=mode==='all'
  feed.replaceChildren(...items.map(eventCard))
  if(!items.length)feed.append(div('empty','Aucun événement pour cette vue.'))
  feed.scrollTop=jump||near?feed.scrollHeight:scroll
  const to=$('target'),value=to.value
  to.replaceChildren(new Option('Tout le salon',''),...state.members.filter(m=>m.name!==state.name && m.enabled).map(m=>new Option('@'+m.name,m.name)))
  to.value=value
  $('composer').hidden=!!replay || state.role!=='human'
  $('post').disabled=!!state.paused || !connected
  $('leave').hidden=!!replay
  $('sync').textContent=replay?'Démo · hors ligne':!connected?'Reconnexion…':state.paused?'En pause':'Connecté · '+state.name
  $('sync').className='sync '+(replay?'replay':(!connected||state.paused)?'down':'')
}
$('reset').onclick=()=>focus('all')
$('leave').onclick=()=>location.reload()

function showError(message:string) {
  $('warn').hidden=false
  $('warn').textContent=message
  setTimeout(()=>$('warn').hidden=true,6000)
}
async function request<T=unknown>(path:string,data?:object):Promise<T> {
  const r=await fetch(path,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:data?JSON.stringify(data):undefined,redirect:'error',signal:AbortSignal.timeout(30000)})
  if(!r.ok)throw Object.assign(Error(),{status:r.status})
  return r.json()
}
async function write(op:string,data:object){
  try{await request('/act',{...data,op,nonce:crypto.randomUUID()});return true}
  catch(e){showError((e as {status?:number}).status===409?'Conflit. Actualisez le ticket.':'Envoi incertain ou refusé. Vérifiez le journal avant de réessayer.');return false}
}
$('dismiss').onclick=()=>$('pairing').close()
$('approve').onclick=async()=>{
  if(replay || state?.role!=='human')return
  const name=$('device').value.trim(),fingerprint=$('fingerprint').value.trim()
  const caps=$('capabilities').value.split(',').map(s=>s.trim()).filter(Boolean)
  if(!/^[a-f0-9]{64}$/.test(fingerprint) || ![name,...caps].every(s=>/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(s))){
    $('pairError').textContent='Vérifiez le nom, les capacités et les 64 caractères hexadécimaux.'
    return
  }
  $('approve').disabled=true
  if(await write('approve',{name,fingerprint,caps})){
    $('pairing').close()
    showError('Autorisation enregistrée pour '+name+'. Activation sous 10 minutes.')
  }else $('pairError').textContent='Accès non confirmé. Vérifiez le journal, le nom et les autorisations en attente.'
  $('approve').disabled=false
}
function startReply(e:RoomEvent){
  parent=e
  $('reply').hidden=false
  $('reply').replaceChildren('Réponse à '+e.actor+' · #'+e.id+' ',btn('Annuler',clearReply))
  $('target').value=e.actor
  if(!$('target').value)$('target').value=''
  $('target').disabled=true
  $('kind').disabled=true
  $('text').focus()
}
function clearReply(){
  parent=null
  $('reply').hidden=true
  $('target').disabled=false
  $('kind').disabled=false
}
$('post').onclick=async()=>{
  const text=$('text').value.trim()
  if(!text)return
  $('post').disabled=true
  const to=$('target').value||null
  const kind=parent?(to===parent.actor && (!parent.target||parent.target===state.name)?'reply':'chat'):$('kind').value
  if(await write('message',{text,kind,to,parent:parent?.id??null,ticket:parent?.body.ticket||selected||null})){
    $('text').value=''
    clearReply()
  }
  $('post').disabled=!!state.paused || !connected
}
async function follow(){
  let delay=1000
  while(token){
    try{
      const data=await request<Page>('/events?after='+cursor+'&wait='+(connected?18000:0))
      const snapshot=await request<State>('/state')
      const first=!connected
      const changed=data.events.length || first || state.version!==snapshot.version
      state=snapshot
      const received=[]
      for(const e of data.events){
        events.push(e)
        if(e.target===state.name && !e.received)received.push(e.id)
        if(e.kind==='receipt')for(const id of e.body.ids??[]){
          const original=events.find(x=>x.id===id)
          if(original && (e.body.state==='received'||e.body.state==='read'))original[e.body.state]=e.ts
        }
      }
      cursor=data.next
      connected=true
      delay=1000
      if(changed)paint(first)
      else navigation()
      if(received.length)await write('received',{ids:received})
    }catch(e){
      if((e as {status?:number}).status===401){location.reload();return}
      connected=false
      paint()
      await new Promise(resolve=>setTimeout(resolve,delay))
      delay=Math.min(30000,delay*2)
    }
  }
}
function enter(){
  $('login').hidden=true
  $('shell').hidden=false
}
$('file').onchange=async()=>{
  try{
    const p=JSON.parse(await $('file').files![0].text())
    if(p.role!=='human'||p.url!==location.origin||!/^[a-zA-Z0-9_-]{43}$/.test(p.token))throw Error()
    token=p.token
    state=await request<State>('/state')
    if(state.role!=='human')throw Error()
    enter()
    void follow()
  }catch{
    token=''
    $('loginerror').textContent='Profil humain non reconnu. Vérifiez votre adresse et votre invitation.'
    $('file').value=''
  }
}
if(replay){
  enter()
  $('replay').hidden=false
  const last=replay.length-1,seek=$('seek')
  seek.max=String(last)
  function stop(){
    if(timer)clearInterval(timer)
    timer=null
    $('play').textContent=scene===last?'Rejouer':'Lire'
  }
  function show(n:number){
    scene=Math.max(0,Math.min(last,n))
    seek.value=String(scene)
    const frame=replay![scene]
    state=frame.state
    events=frame.events
    $('index').textContent='Étape '+(scene+1)+' / '+(last+1)
    $('chapter').textContent=frame.title
    $('prev').disabled=scene===0
    $('next').disabled=scene===last
    if(!timer||scene===last)stop()
    focus('all')
    $('detail').parentElement!.scrollTop=0
  }
  $('play').onclick=()=>{
    if(timer){stop();return}
    if(scene===last)show(0)
    $('play').textContent='Pause'
    timer=setInterval(()=>show(scene+1),3200)
  }
  $('next').onclick=()=>{stop();show(scene+1)}
  $('prev').onclick=()=>{stop();show(scene-1)}
  seek.oninput=()=>{stop();show(Number(seek.value))}
  show(last)
}

})()
