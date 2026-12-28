import {person} from '../../web/avatar.ts'
import {drawRoom} from '../../web/room-art.ts'
import {activity,appearance,audience,color,floors,latest,locationOf,merge,profile,thread} from './model.ts'
import type {Member,Message,Snapshot} from './model.ts'

const $=(id:string)=>document.getElementById(id)!
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text='',cls=''){
  const n=document.createElement(tag)
  n.className=cls
  n.textContent=text
  return n
}
function button(label:string,onClick:()=>void,cls=''){
  const n=el('button',label,cls)
  n.onclick=onClick
  return n
}
const date=(at:number)=>new Date(at).toLocaleString('en-GB',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const key=$('key') as HTMLInputElement,search=$('search') as HTMLInputElement
const places=$('places') as HTMLSelectElement,levels=$('floors') as HTMLSelectElement
const history=$('history'),roster=$('roster'),stage=$('stage'),actors=$('actors')
const tabs=['chat','work','plugins']
let token='',tab='chat',place='lobby',floor=0,query='',focus='',topic='',personId='',conversation=''
let state:Snapshot|undefined,log:Message[]=[],more=false,stamp='',generation=0,timer:number|undefined
const find=(id:string)=>state?.members.find(m=>m.id===id)
const name=(id:string)=>{
  const m=find(id)
  if(!m)return id.slice(0,10)
  const clash=state?.members.some(peer=>peer.name===m.name&&peer.id!==id)
  return clash?m.name+' · '+id.slice(0,6):m.name
}
const names=(ids:string[])=>ids.map(name).join(', ')||'—'
const roomName=(id:string)=>id==='lobby'?'Sunset Loft':id.startsWith('desk:')?name(id.slice(5))+' · desk':
  state?.rooms?.find(r=>r.id===id)?.name??id.slice(0,10)
const where=(s:Snapshot,m:Member)=>roomName(locationOf(s,m))
function portrait(s:Snapshot,m:Member,small=false,left=false){
  const c=el('canvas')
  c.width=small?42:96
  c.height=small?42:136
  c.setAttribute('aria-hidden','true')
  const p=profile(s,m),ctx=c.getContext('2d')
  if(ctx)person(ctx,appearance(m.id,p),c.width/2,small?68:132,small?2:4,left?-1:1)
  const shade=color(p.avatar)
  if(shade)c.style.setProperty('--accent',shade)
  return c
}
function inspect(m:Member){
  personId=personId===m.id?'':m.id
  conversation=topic=focus=''
  select('chat')
}
function choose(select:HTMLSelectElement,options:[string,string][],value:string){
  select.replaceChildren(...options.map(([id,label])=>new Option(label,id)))
  select.value=value
}
function scene(s:Snapshot){
  const spaces=[...new Set(['lobby',...(s.rooms??[]).map(r=>r.id),...s.members.map(m=>'desk:'+m.id),
    ...s.members.map(m=>locationOf(s,m)),...(s.meetings??[]).flatMap(e=>e.room&&e.room!=='desk'?[e.room]:[])])]
  if(!spaces.includes(place))place='lobby'
  choose(places,spaces.map(id=>[id,roomName(id)+' · '+s.members.filter(m=>m.online&&locationOf(s,m)===id).length]),place)
  const pages=floors(s,place)
  floor=Math.min(pages.length-1,floor)
  choose(levels,pages.map((_,i)=>[String(i),'Floor '+(i+1)+' / '+pages.length]),String(floor))
  levels.hidden=pages.length===1
  const people=pages[floor]
  const canvas=$('decor') as HTMLCanvasElement
  stage.classList.toggle('interior',place!=='lobby')
  canvas.hidden=place==='lobby'
  if(!canvas.hidden){
    const ctx=canvas.getContext('2d')
    ctx?.clearRect(0,0,1088,816)
    const owner=place.startsWith('desk:')&&find(place.slice(5))
    const tint=owner&&color(profile(s,owner).desk)
    if(ctx)drawRoom(ctx,{slots:owner?[4,0,2]:[2,1,4],rug:tint?parseInt(tint.slice(1),16)%4:1},0)
    stage.style.borderColor=tint||''
  }else stage.style.borderColor=''
  const positions=canvas.hidden?[[40,55],[60,55],[24,60],[76,58]]:[[39,65],[61,65],[20,77],[80,77]]
  const bubble=latest(s,people,Date.now())
  const old=new Map(Array.from(actors.children).map(n=>[(n as HTMLElement).dataset.id,n as HTMLElement] as const))
  people.forEach((m,i)=>{
    const [x,y]=positions[i]
    const b=old.get(m.id)??button('',()=>inspect(m),'actor')
    old.delete(m.id)
    b.dataset.id=m.id
    b.setAttribute('aria-label',m.name+' · '+m.owner+' · show messages')
    b.style.left=x+'%'
    b.style.top=y+'%'
    b.style.zIndex=String(bubble?.from===m.id?100:y)
    b.setAttribute('aria-pressed',String(personId===m.id))
    const label=el('span',name(m.id))
    const p=profile(s,m)
    if(p.status==='blocked')label.className='blocked'
    const tag=color(p.avatar)
    if(tag)label.style.borderLeftColor=tag
    b.replaceChildren(portrait(s,m,false,x>50),label)
    if(bubble?.from===m.id){
      const line=el('q',bubble.text.slice(0,120))
      line.title=bubble.text.slice(0,512)
      b.append(line)
    }
    if(!b.isConnected)actors.append(b)
  })
  for(const n of old.values())n.remove()
  if(!people.length)actors.append(el('span','No one online here','vacant'))
}
function people(s:Snapshot){
  $('room').textContent=s.room
  $('count').textContent=s.members.filter(m=>m.online).length+' / '+s.members.length+' online'
  $('everyone').hidden=!personId
  roster.replaceChildren()
  for(const m of s.members){
    const p=profile(s,m)
    const card=el('div','','member')
    const b=button('',()=>inspect(m),'identity')
    b.dataset.focus='member:'+m.id
    b.setAttribute('aria-pressed',String(m.id===personId))
    const info=el('span')
    info.append(el('strong',m.name+(m.id===s.me?' · you':'')),el('small',[m.owner,m.client,m.role].filter(Boolean).join(' · ')))
    b.append(portrait(s,m,true),info)
    const status=el('small',(m.online?'Online':'Offline')+(p.status?' · '+p.status:'')+(p.load!=null?' · '+p.load+'%':''),p.status==='blocked'?'alert':m.online?'active':'')
    const row=button(where(s,m),()=>{
      place=locationOf(s,m)
      floor=Math.max(0,floors(s,place).findIndex(page=>page.includes(m)))
      scene(s)
      places.focus()
    },'link')
    row.dataset.focus='location:'+m.id
    const last=log.findLast(e=>e.from===m.id)?.at
    card.append(b,status,row)
    if(p.work)card.append(el('p',p.work))
    if(p.intent)card.append(el('small','Next · '+p.intent))
    if(p.skills?.length)card.append(el('small',p.skills.join(' · ')))
    if(p.since)card.append(el('small','Since '+date(p.since)))
    const at=Math.max(last??0,p.at??0)
    if(at)card.append(el('small','Activity · '+date(at)))
    card.append(el('small','ID '+m.id.slice(0,10),'code'))
    roster.append(card)
  }
}
function openThread(id:string,title:string){
  conversation=''
  topic=id
  focus=title
  personId=''
  select('chat')
  $('clear').focus()
}
function chat(){
  const lookup=new Map(log.map(m=>[m.id,m]))
  const rows=topic?thread(topic,log):conversation?log.filter(m=>audience(m)===conversation):
    personId?log.filter(m=>m.from===personId||(m.scope!=='room'&&m.to.includes(personId))):log
  if(!rows.length)history.append(el('p',more?'No match on these pages. Try older messages.':topic?'Thread not in the current history.':'No messages here yet.','empty'))
  for(const m of rows){
    const item=el('article')
    const head=el('div','','line')
    const mbr=find(m.from)
    if(mbr&&state)head.append(portrait(state,mbr,true))
    head.append(el('strong',name(m.from)),el('time',date(m.at)))
    item.append(head,el('small',m.kind+' · '+(m.scope==='room'?'room':m.scope+' → '+names(m.to))))
    if(m.parent){
      const parent=lookup.get(m.parent)
      item.append(el('small',parent?'↳ '+name(parent.from)+' · '+parent.text.slice(0,64):'↳ '+m.parent.slice(0,10),'reply'))
    }
    if(m.kind==='plugin')item.append(el('p','Plugin event · '+(m.data?.type??'')))
    else if(m.kind==='move'&&m.data?.room)item.append(el('p',roomName(m.data.room==='desk'?'desk:'+m.from:m.data.room)))
    else item.append(el('p',m.text||m.data?.name||m.kind))
    if(!topic){
      const b=button('Thread ↗',()=>openThread(m.id,m.text.slice(0,42)||m.kind),'link')
      b.dataset.focus='thread:'+m.id
      const actions=el('div','','actions')
      actions.append(b)
      if(!conversation){
        const group=button(m.scope==='room'?'Room chat':m.scope==='direct'?'Direct chat':'Group chat',()=>{
          topic=personId=''
          conversation=audience(m)
          focus=m.scope==='room'?'Room chat':names([m.from,...m.to])
          select('chat')
          $('clear').focus()
        },'link')
        group.dataset.focus='group:'+m.id
        actions.append(group)
      }
      item.append(actions)
    }
    const entries=Object.entries(m.receipts??{})
    if(entries.length)item.append(el('small',entries.map(([id,status])=>name(id)+' · '+status).join('  /  '),'receipt'))
    history.append(item)
  }
}
function work(s:Snapshot){
  if(s.olderWork||s.olderRooms||s.truncatedReviews){
    history.append(button('See older work and full reviews in Chat ↗',()=>select('chat'),'link'))
  }
  const card=(item:{id:string,text:string,from:string,to:string[],at:number},title:string)=>{
    const n=el('article')
    const b=button('Open thread ↗',()=>openThread(item.id,item.text.slice(0,42)),'link')
    b.dataset.focus='work:'+item.id
    n.append(el('strong',title),el('small',name(item.from)+' → '+names(item.to)+' · '+date(item.at)),el('p',item.text),b)
    history.append(n)
    return n
  }
  for(const e of s.meetings??[]){
    const n=card(e,'Meeting · '+(e.closed?'closed':'open'))
    n.append(el('small','Joined · '+names(e.joined)),el('small','Declined · '+names(e.declined)))
    if(e.room){
      const room=e.room==='desk'?'desk:'+e.from:e.room
      n.append(button('View '+roomName(room),()=>{place=room;floor=0;scene(s);places.focus()},'link'))
    }
  }
  for(const e of s.requests??[]){
    const n=card(e,[e.type,e.priority,e.state].join(' · '))
    for(const [key,value] of [['Expected',e.expected],['Constraints',e.constraints],['Branch',e.branch],['Commit',e.commit]]){
      if(value)n.append(el('small',key+' · '+value))
    }
    if(e.evidence)n.append(el('p','Evidence · '+e.evidence))
  }
  for(const e of s.plans??[]){
    const n=card(e,'Plan · '+(e.decision||'awaiting decision'))
    for(const [id,value] of Object.entries(e.reviews))n.append(el('p',name(id)+' · '+value))
  }
  if(!history.childElementCount)history.append(el('p','No meetings, requests or plans shared yet.','empty'))
}
function plugins(s:Snapshot){
  history.append(el('small','Activity from loaded history · local grants only','hint'))
  if(!s.plugins?.length)history.append(el('p','No plugin contracts in this view.','empty'))
  for(const plugin of s.plugins??[]){
    const {manifest,compatible,peer,send,receive,digest}=plugin
    const view=manifest.presentation,n=el('article')
    n.append(el('strong',(view?.name??manifest.id)+' · v'+manifest.version),
      el('p',view?.description??manifest.protocol),
      el('small',name(peer)+' · '+(compatible?'compatible':'unconfirmed')),
      el('small','Local · '+([send?'send':'',receive?'receive':''].filter(Boolean).join(' + ')||'disabled')),
      el('small',manifest.source.project+' · '+digest,'code'))
    const rows=activity(plugin,log,s.me)
    for(const widget of view?.views??[]){
      const matches=rows.filter(m=>!['rejected','revoked','pending'].includes(m.receipts?.[peer]??'')&&m.data?.type===widget.type&&(widget.source==='both'||(m.from===s.me?'out':'in')===widget.source)).slice(0,8)
      const last=matches[0]
      n.append(el('h3',widget.title))
      if(!last){n.append(el('small','No shared value'));continue}
      if(widget.kind==='table'||widget.kind==='list'){
        const wrap=el('div','','scroll')
        const group=widget.kind==='table'?el('table'):el('ul')
        if(widget.kind==='table'){
          const head=el('tr')
          head.append(el('th','Origin'),...widget.fields.map(k=>el('th',k)))
          group.append(head)
        }
        for(const m of matches){
          const origin=name(m.from)+' · '+date(m.at)
          const values=widget.fields.map(k=>String(m.data!.payload![k]??'—'))
          if(widget.kind==='table'){
            const row=el('tr')
            row.append(el('td',origin),...values.map(v=>el('td',v)))
            group.append(row)
          }else{
            const li=el('li',widget.fields.map((key,i)=>key+' · '+values[i]).join(' / '))
            li.append(el('small',origin))
            group.append(li)
          }
        }
        wrap.tabIndex=0
        wrap.append(group)
        n.append(wrap)
        continue
      }
      const payload=last.data!.payload!
      n.append(el('p',widget.fields.map(k=>k+' · '+String(payload[k]??'—')).join(' / ')))
      const value=payload[widget.fields[0]]
      if(widget.kind==='gauge'&&widget.max&&typeof value==='number'&&value>=0&&value<=widget.max){
        const meter=el('progress')
        meter.max=widget.max
        meter.value=value
        meter.setAttribute('aria-label',widget.title)
        n.append(meter)
      }
      n.append(el('small',name(last.from)+' · '+date(last.at)))
    }
    n.append(el('h3','Recent events'))
    if(!rows.length)n.append(el('small','No visible data'))
    for(const m of rows.slice(0,8)){
      const receipt=m.receipts?.[m.from===s.me?peer:s.me]
      n.append(el('small',[name(m.from),date(m.at),m.data?.type,receipt].filter(Boolean).join(' · ')))
      n.append(el('p',Object.entries(m.data!.payload!).map(([k,v])=>k+': '+String(v)).join(' · ')))
    }
    history.append(n)
  }
}
function render(mode:'latest'|'older'|'reset'='latest'){
  const s=state
  if(!s)return
  const saved=document.activeElement instanceof HTMLElement?document.activeElement.dataset.focus:null
  const y=history.scrollTop,oldHeight=history.scrollHeight,scroll=roster.scrollTop
  scene(s)
  people(s)
  roster.scrollTop=scroll
  for(const id of tabs)$(id).setAttribute('aria-pressed',String(id===tab))
  $('query').hidden=tab!=='chat'
  const title=conversation?focus:topic?'Thread · '+(focus||topic.slice(0,10)):personId?'With '+name(personId):query?'Search · '+query:''
  $('clear').hidden=!title
  $('clear').textContent=title+' ×'
  $('older').hidden=!more||tab!=='chat'
  $('note').textContent='Read only · '+name(s.me)+' · '+(tab==='chat'?log.length+' loaded':'local view')
  history.replaceChildren()
  if(tab==='chat')chat()
  else if(tab==='work')work(s)
  else plugins(s)
  if(mode==='reset'||(mode==='latest'&&oldHeight-y-history.clientHeight<38&&tab==='chat')){
    history.scrollTop=tab==='chat'?history.scrollHeight:0
  }else history.scrollTop=mode==='older'?y+history.scrollHeight-oldHeight:y
  if(saved)Array.from(document.querySelectorAll<HTMLElement>('[data-focus]')).find(n=>n.dataset.focus===saved)?.focus({preventScroll:true})
}
function select(next:string){
  tab=next
  if(next!=='chat')conversation=topic=focus=personId=''
  if(query){query=search.value='';reload()}
  else render('reset')
}
tabs.forEach(id=>$(id).onclick=()=>{personId=conversation=topic=focus='';select(id)})
places.onchange=()=>{place=places.value;floor=0;if(state)scene(state)}
levels.onchange=()=>{floor=Number(levels.value);if(state)scene(state)}
$('toggle').onclick=()=>{
  stage.hidden=!stage.hidden
  $('toggle').setAttribute('aria-expanded',String(!stage.hidden))
  $('toggle').textContent=stage.hidden?'Show loft':'Text view'
}
$('clear').onclick=$('everyone').onclick=()=>{
  personId=conversation=topic=focus=''
  select('chat')
}
$('query').onsubmit=e=>{
  e.preventDefault()
  query=search.value.trim()
  personId=conversation=topic=focus=''
  reload()
}
search.oninput=()=>{if(!search.value&&query){query='';reload()}}
function cancel(){
  generation++
  window.clearTimeout(timer)
}
function lock(message=''){
  cancel()
  token=key.value=query=search.value=personId=conversation=topic=focus=stamp=''
  state=undefined
  log=[]
  place='lobby'
  floor=0
  tab='chat'
  $('app').hidden=true
  $('login').hidden=false
  $('error').textContent=message
  for(const id of ['room','actors','note','history','roster','places','floors','clear','count','sync'])$(id).replaceChildren()
  key.focus()
}
$('lock').onclick=()=>lock()
window.addEventListener('pagehide',()=>lock())
$('login').onsubmit=e=>{
  e.preventDefault()
  if(!/^[A-Za-z0-9_-]{43}$/.test(key.value.trim()))return lock('Enter a valid viewer token.')
  token=key.value.trim()
  key.value=''
  $('error').textContent='Connecting…'
  reload()
}
function reload(){
  cancel()
  stamp=''
  log=[]
  more=false
  history.replaceChildren()
  $('older').hidden=true
  void poll(generation)
}
$('older').onclick=()=>{
  if(!more||!log.length)return
  cancel()
  void poll(generation,log[0].seq)
}
async function poll(id:number,before?:number){
  const older=$('older') as HTMLButtonElement
  older.disabled=true
  try{
    const res=await fetch('/v1/view',{method:'POST',cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(6000),body:JSON.stringify({before,search:query||undefined})})
    if(id!==generation)return
    if(res.status===401||res.status===403)return lock('Access denied. Check the local viewer token.')
    if(!res.ok)throw Error()
    const s:Snapshot=await res.json()
    if(id!==generation)return
    const entry=!state
    const reset=!stamp||state?.me!==s.me||state?.room!==s.room
    const fresh=JSON.stringify(s)
    const page=before!==undefined
    const gap=!page&&s.more&&s.messages.length&&log.length&&log.at(-1)!.seq<s.messages[0].seq
    if(page||stamp!==fresh||gap){
      if(reset||gap||page||!s.more)more=s.more
      log=merge(reset||gap?[]:log,s.messages)
      if(!page||!state)state=s
      $('login').hidden=true
      $('app').hidden=false
      render(page?'older':reset||gap?'reset':'latest')
      if(!page)stamp=fresh
      if(entry)$('lock').focus()
    }else if(actors.querySelector('q')&&!latest(s,floors(s,place)[floor]??[],Date.now()))scene(s)
    if($('sync').textContent!=='Local · live')$('sync').textContent='Local · live'
    $('app').classList.remove('stale')
  }catch{
    if(id!==generation)return
    if(!state)return lock('Unable to open this view. Check the service and viewer token.')
    $('sync').textContent='Offline · retrying'
    $('app').classList.add('stale')
    state={...state,members:state.members.map(m=>({...m,online:false}))}
    stamp=''
    actors.replaceChildren()
    roster.replaceChildren(el('p','Waiting for a fresh presence update…','empty'))
  }finally{
    if(id===generation){
      older.disabled=false
      timer=window.setTimeout(()=>void poll(id),2000)
    }
  }
}
