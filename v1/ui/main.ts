import {person} from '../../web/avatar.ts'
import {initial,objects} from '../world.ts'
import {render as paint,hit,project,WIDTH,HEIGHT} from './isometric.ts'
import {arrangeTags,transition,physical,pages,type Pose} from './floor.ts'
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
const roomName=(id:string)=>id==='lobby'?'Sunset Loft':id==='review'?'Review room':id.startsWith('desk:')?name(id.slice(5))+' · desk':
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
  target=personId===m.id?'':m.id
  personId=personId===m.id?'':m.id
  conversation=topic=focus=''
  select('chat')
}
function choose(select:HTMLSelectElement,options:[string,string][],value:string){
  select.replaceChildren(...options.map(([id,label])=>new Option(label,id)))
  select.value=value
}
const board=$('decor') as HTMLCanvasElement
const selector=$('inspect') as HTMLSelectElement
const details=$('details'),bubble=$('bubble')
let target='',previous:Pose[]=[],lastView='',frame:number|undefined
let visible:Pose[]=[]
const labelFor=(s:Snapshot,id:string)=>{
  const t=objects(s.layout??initial()).find(o=>o.id===id)
  if(!t)return name(id)
  const title=({desk:'Work desk',table:'Meeting table',plant:'Plant',shelf:'Bookshelf',door:'Door',lamp:'Lamp',chair:'Chair',sofa:'Sofa'})[t.kind]
  return title+' · '+roomName(t.room)+' ('+t.x+', '+t.y+')'
}
function showContext(s:Snapshot){
  const layout=s.layout??initial(),items=objects(layout)
  const virtual=target.startsWith('desk:')||s.rooms?.some(o=>o.id===target)
  if(target&&!find(target)&&!items.some(t=>t.id===target)&&!physical(target)&&!virtual)target=''
  choose(selector,[['','Choose a place or a person'],['lobby','Sunset Loft'],['review','Review room'],
    ...(virtual?[[target,roomName(target)] as [string,string]]:[]),
    ...items.map(t=>[t.id,labelFor(s,t.id)] as [string,string]),
    ...s.members.map(m=>[m.id,name(m.id)+' · '+m.owner] as [string,string])],target)
  $('door').textContent='Door '+(layout.open?'open':'closed')+' · r'+layout.revision
  details.hidden=!target
  details.replaceChildren()
  if(!target)return
  const member=find(target),item=items.find(o=>o.id===target)
  const space=member?locationOf(s,member):item?.room??target
  const occupants=s.members.filter(m=>m.online&&locationOf(s,m)===space)
  const close=button('Close ×',()=>{target='';showContext(s);selector.focus()},'dismiss')
  close.dataset.focus='close'
  const title=member?name(member.id)+' · '+member.owner:item?labelFor(s,item.id):roomName(space)
  const host=space.startsWith('desk:')?find(space.slice(5)):undefined
  details.style.borderLeft=host?'5px solid '+(color(profile(s,host).desk)??'#ff9064'):''
  details.append(close,el('strong',title))
  if(member){
    const p=profile(s,member),at=log.findLast(m=>m.from===member.id)?.at
    details.append(el('small',[member.online?'Online':'Offline',roomName(space),p.status??'Availability unknown',p.work,
      p.since?'Since '+date(p.since):'',at?'Last activity '+date(at):''].filter(Boolean).join(' · ')))
  }else if(item?.kind==='door'){
    details.append(el('small','Loft ↔ Review · '+(layout.open?'Open for agent movement':'Closed to through traffic')))
  }
  details.append(el('small','Here now · '+names(occupants.map(m=>m.id))))
  const meetings=(s.meetings??[]).filter(e=>member?[e.from,...e.to].includes(member.id):
    (e.room==='desk'?'desk:'+e.from:e.room??'lobby')===space)
  for(const e of meetings.slice(-3).reverse()){
    const b=button(e.text.slice(0,74)+' ↗',()=>openThread(e.id,e.text.slice(0,42)),'link')
    b.dataset.focus='topic:'+e.id
    details.append(b,el('small',date(e.at)+' · '+(e.closed?'Closed':'Open')+' · Joined '+names(e.joined)+' · Invited '+names(e.to)))
  }
  if(!meetings.length&&item?.kind==='table')details.append(el('small','No shared meetings here yet.'))
}
function pick(id:string){
  if(!state)return
  target=id
  const member=find(id)
  if(member){personId='';inspect(member);return}
  const item=objects(state.layout??initial()).find(o=>o.id===id)
  if(item)place=item.room
  if(physical(id))place=id
  scene(state)
}
selector.onchange=()=>pick(selector.value)
board.onclick=e=>{
  if(!state||!physical(place))return
  const bounds=board.getBoundingClientRect()
  const id=hit(state.layout??initial(),visible,
    (e.clientX-bounds.left)*WIDTH/bounds.width,(e.clientY-bounds.top)*HEIGHT/bounds.height)
  pick(id??'')
}
function stopScene(){
  if(frame!==undefined)window.cancelAnimationFrame(frame)
  frame=undefined
  visible=[]
  previous=[]
  lastView=''
  board.getContext('2d')?.clearRect(0,0,WIDTH,HEIGHT)
  bubble.hidden=true
  bubble.replaceChildren()
  delete bubble.dataset.speaker
}
// Remeasure after zoom, device rotation and layout changes, including when
// the two-second data poll returns an identical snapshot.
function positionLabels(){
  if(!visible.length||board.hidden||stage.hidden)return
  const bounds=board.getBoundingClientRect?.()
  const width=bounds?.width||WIDTH,height=bounds?.height||HEIGHT
  const labels=new Map(Array.from(actors.children).map(n=>[(n as HTMLElement).dataset.id,n as HTMLElement] as const))
  const tags=visible.map(p=>{
    const button=labels.get(p.id)!,point=project(p)
    return {id:p.id,x:point.x*width/WIDTH,y:point.y*height/HEIGHT,
      width:button.offsetWidth||56,height:button.offsetHeight||20}
  })
  const speech=bubble.hidden?undefined:{id:bubble.dataset.speaker??'',width:bubble.offsetWidth||150,height:bubble.offsetHeight||40}
  const result=arrangeTags(width,height,tags,speech)
  for(const t of tags){
    const button=labels.get(t.id)!,box=result.names.get(t.id)
    // If the map is smaller than the labels, retain the accessible roster
    // and inspector rather than hiding another person's face.
    button.style.visibility=box?'':'hidden'
    button.style.left=t.x/width*100+'%'
    const anchor=t.y+8*height/HEIGHT
    button.style.top=anchor/height*100+'%'
    if(box)button.style.setProperty('--offset','translate('+(box.left-t.x)+'px,'+(box.top-anchor)+'px)')
  }
  if(speech){
    const box=result.bubble
    bubble.style.visibility=box?'':'hidden'
    if(box){bubble.style.left=box.left+'px';bubble.style.top=box.top+'px'}
  }
}
if(typeof ResizeObserver!=='undefined')new ResizeObserver(positionLabels).observe(board)
function scene(s:Snapshot){
  const spaces=[...new Set(['lobby','review',...(s.rooms??[]).map(r=>r.id),...s.members.map(m=>'desk:'+m.id),
    ...s.members.map(m=>locationOf(s,m)),...(s.meetings??[]).flatMap(e=>e.room&&e.room!=='desk'?[e.room]:[])])]
  if(!spaces.includes(place))place='lobby'
  choose(places,spaces.map(id=>[id,roomName(id)+' · '+s.members.filter(m=>m.online&&locationOf(s,m)===id).length]),place)
  const atlas=physical(place),groups=atlas?pages(s):floors(s,place).map(people=>({people,points:[] as Pose[]}))
  floor=Math.max(0,Math.min(groups.length-1,floor))
  choose(levels,groups.map((_,i)=>[String(i),'Floor '+(i+1)+' / '+groups.length]),String(floor))
  levels.hidden=groups.length===1
  const {people,points}=groups[floor]
  const layout=s.layout??initial()
  stage.classList.toggle('virtual',!atlas)
  board.hidden=!atlas
  $('zoom').hidden=!atlas||stage.hidden
  showContext(s)
  const message=latest(s,people,Date.now())
  const old=new Map(Array.from(actors.children).map(n=>[(n as HTMLElement).dataset.id,n as HTMLElement] as const))
  for(const m of people){
    const b=old.get(m.id)??button('',()=>pick(m.id),'actor')
    old.delete(m.id)
    b.dataset.id=m.id
    b.title=m.name+' · '+m.owner
    b.onclick=(event:MouseEvent)=>{
      // A pointer crossing a moving label still selects the painted person.
      // Keyboard activation always refers to the focused name.
      if(event?.detail&&atlas){
        const bounds=board.getBoundingClientRect()
        const id=hit(layout,visible,(event.clientX-bounds.left)*WIDTH/bounds.width,
          (event.clientY-bounds.top)*HEIGHT/bounds.height)
        if(id&&visible.some(a=>a.id===id)){pick(id);return}
      }
      pick(m.id)
    }
    b.dataset.focus='agent:'+m.id
    b.setAttribute('aria-label',m.name+' · '+m.owner+' · show messages')
    b.setAttribute('aria-pressed',String(personId===m.id))
    const label=el('span',name(m.id)),p=profile(s,m)
    if(p.status==='blocked')label.className='blocked'
    const tag=color(p.avatar)
    if(tag)label.style.borderLeftColor=tag
    if(atlas)b.replaceChildren(label)
    else b.replaceChildren(portrait(s,m),label)
    if(!b.isConnected)actors.append(b)
    b.style.visibility=''
  }
  for(const n of old.values())n.remove()
  if(!people.length)actors.append(el('span','No one online here','vacant'))
  if(frame!==undefined)window.cancelAnimationFrame(frame)
  frame=undefined
  bubble.hidden=true
  if(!atlas||stage.hidden){stopScene();return}
  if(board.width!==WIDTH)board.width=WIDTH
  if(board.height!==HEIGHT)board.height=HEIGHT
  const context=board.getContext('2d')
  const view=[s.room,s.me,layout.revision,floor].join('/')
  const animate=!!context&&lastView===view&&!stage.hidden&&!document.hidden&&
    typeof window.requestAnimationFrame==='function'&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const at=transition(layout,previous,points,animate)
  previous=points
  lastView=view
  const started=performance.now()
  if(message){
    bubble.dataset.speaker=message.from
    bubble.textContent=name(message.from)+' · '+message.text.slice(0,108)
    bubble.hidden=false
  }
  let lastPaint=-Infinity
  function draw(now:number){
    if(now-lastPaint<30){frame=window.requestAnimationFrame(draw);return}
    lastPaint=now
    const {actors:poses,running}=at(Math.max(0,now-started))
    visible=poses
    if(context)paint(context,layout,poses,target)
    positionLabels()
    frame=running?window.requestAnimationFrame(draw):undefined
  }
  draw(started)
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
      target=m.id
      floor=Math.max(0,(physical(place)?pages(s).map(g=>g.people):floors(s,place)).findIndex(page=>page.includes(m)))
      scene(s)
      places.focus()
    },'link')
    row.dataset.focus='location:'+m.id
    // Keyboard focus should reveal the whole card in the horizontal strip,
    // including the identity and activity lines below the focused button.
    b.onfocus=row.onfocus=()=>{
      if(roster.scrollWidth<=roster.clientWidth)return
      const r=roster.getBoundingClientRect(),box=card.getBoundingClientRect()
      if(box.left<r.left)roster.scrollLeft+=box.left-r.left-10
      else if(box.right>r.right)roster.scrollLeft+=box.right-r.right+10
    }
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
    else if(m.kind==='move'&&m.data?.room){
      const active=state?.profiles?.[m.from]?.moveId===m.id
      const destination=roomName(m.data.room==='desk'?'desk:'+m.from:m.data.room)
      item.append(el('p',(active?'Current location · ':'Requested location · ')+destination))
    }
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
      n.append(button('View '+roomName(room),()=>{place=room;target=room;floor=0;scene(s);places.focus()},'link'))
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
  const y=history.scrollTop,oldHeight=history.scrollHeight,scroll=roster.scrollTop,scrollX=roster.scrollLeft
  scene(s)
  people(s)
  roster.scrollTop=scroll
  roster.scrollLeft=scrollX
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
places.onchange=()=>{
  place=places.value
  target=place
  floor=0
  if(state)scene(state)
  stage.scrollLeft=place==='review'?stage.scrollWidth:0
}
let zoomed=false
$('zoom').onclick=()=>{
  zoomed=!zoomed
  stage.classList.toggle('closer',zoomed)
  positionLabels()
  $('zoom').setAttribute('aria-pressed',String(zoomed))
  $('zoom').textContent=zoomed?'Fit':'Zoom'
  stage.scrollLeft=place==='review'?stage.scrollWidth:0
}
levels.onchange=()=>{floor=Number(levels.value);if(state)scene(state)}
$('toggle').onclick=()=>{
  stage.hidden=!stage.hidden
  if(stage.hidden)stopScene()
  if(state)scene(state)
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
  stopScene()
  target=''
  details.style.borderLeft=''
  details.hidden=true
  state=undefined
  log=[]
  place='lobby'
  floor=0
  tab='chat'
  $('app').hidden=true
  $('login').hidden=false
  $('error').textContent=message
  for(const id of ['room','actors','details','inspect','door','note','history','roster','places','floors','clear','count','sync'])$(id).replaceChildren()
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
    }else if(!bubble.hidden&&!latest(s,pages(s)[floor]?.people??[],Date.now()))bubble.hidden=true
    if($('sync').textContent!=='Local · live')$('sync').textContent='Local · live'
    $('app').classList.remove('stale')
  }catch{
    if(id!==generation)return
    if(!state)return lock('Unable to open this view. Check the service and viewer token.')
    $('sync').textContent='Offline · retrying'
    $('app').classList.add('stale')
    $('door').textContent='Layout offline'
    state={...state,members:state.members.map(m=>({...m,online:false}))}
    stamp=''
    stopScene()
    details.hidden=true
    actors.replaceChildren()
    roster.replaceChildren(el('p','Waiting for a fresh presence update…','empty'))
  }finally{
    if(id===generation){
      older.disabled=false
      timer=window.setTimeout(()=>void poll(id),2000)
    }
  }
}
