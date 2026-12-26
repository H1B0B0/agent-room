import type {extensions} from '../duo/plugins.ts'

type PluginPanel=ReturnType<ReturnType<typeof extensions>['dashboard']>
type PluginEntry=PluginPanel['entries'][number]
type PluginBlock=NonNullable<PluginPanel['detail']>['blocks'][number]

export function pluginPane(){
  const el=(id:string)=>document.getElementById(id)!
  const box=el('pluginBody'),picker=el('pluginPicker'),status=el('pluginSync')
  const nav=el('sections'),panel=el('plugins'),chat=el('conversation')
  const chatTab=el('chatTab'),pluginTab=el('pluginTab')
  const rights:Record<string,string>={send:'Envoi',receive:'Réception',both:'Envoi et réception',disabled:'Aucun',pending:'Aucun'}
  const pairing:Record<string,string>={matched:'Même contrat',absent:'Non annoncé',incompatible:'Versions différentes',
    legacy:'Version non prise en charge',offline:'Pair hors ligne'}
  const state:Record<string,string>={stored:'Stocké',unconfirmed:'Incertain',refused:'Refusé'}
  const time=(ts:number)=>new Date(ts).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'})
  const origin=(dir:string)=>dir==='in'?'Pair':'Vous'
  function node(tag:string,value='',cls=''){
    const item=document.createElement(tag)
    item.className=cls
    item.textContent=value
    return item
  }
  function label(entry:PluginEntry){
    if(entry.mode==='pending')return 'Proposé'
    if(entry.mode==='disabled')return 'Désactivé'
    if(entry.send||entry.receive)return 'Actif'
    return entry.peer==='matched'?'Droits incompatibles':'Autorisé ici'
  }
  function chip(entry:PluginEntry){
    return node('span',label(entry),'badge '+(entry.send||entry.receive?'live':entry.mode==='disabled'?'off':'pending'))
  }
  function block({view:v,records,allowed}:PluginBlock){
    const card=node('section','','widget '+v.kind)
    card.append(node('h4',v.title))
    const first=records[0]
    if(!first){
      card.append(node('p',allowed?'Aucune donnée stockée':'Direction non autorisée','quiet'))
      return card
    }
    if(v.kind==='table'){
      const wrap=node('div','','scrollTable'),table=node('table'),head=node('tr')
      head.append(node('th','Origine'),...v.fields.map(field=>node('th',field)))
      table.append(head)
      for(const r of records){
        const tr=node('tr'),from=node('td',origin(r.direction))
        from.append(node('time',time(r.ts)))
        tr.append(from,...r.values.map(value=>node('td',String(value))))
        table.append(tr)
      }
      wrap.append(table)
      card.append(wrap)
    }else if(v.kind==='metric'||v.kind==='gauge'){
      const value=Number(first.values[0])
      card.append(node('strong',String(value),'number'))
      if(v.kind==='gauge'&&v.max!==undefined){
        card.append(node('span',' / '+v.max,'quiet'))
        if(value>=0&&value<=v.max){
          const bar=document.createElement('progress')
          bar.max=v.max
          bar.value=value
          bar.setAttribute('aria-label',v.title)
          card.append(bar)
        }else card.append(node('p','Hors échelle','quiet'))
      }
      card.append(node('time',origin(first.direction)+' · '+time(first.ts)))
    }else{
      for(const r of records){
        const group=node('dl')
        v.fields.forEach((key,i)=>group.append(node('dt',key),node('dd',String(r.values[i]))))
        card.append(group,node('time',origin(r.direction)+' · '+time(r.ts)))
      }
    }
    return card
  }
  let generation=0,selected='',snapshot='',owner:{token:string}|undefined
  let timer:ReturnType<typeof setTimeout>|undefined
  function render(data:PluginPanel){
    const {entries,detail}=data
    const current=entries.find(e=>e.digest===detail?.digest)
    selected=current?.digest??''
    const active=entries.filter(e=>e.send||e.receive).length
    el('pluginStats').textContent=active+' actif'+(active===1?'':'s')+' sur '+entries.length
    const pick=entries.map(e=>{
      const button=node('button','','pick')
      button.dataset.selected=String(e.digest===selected)
      button.setAttribute('aria-pressed',button.dataset.selected)
      button.append(node('strong',e.name),node('span',e.id+' · v'+e.version,'ref'),chip(e))
      button.onclick=()=>{if(selected!==e.digest){selected=e.digest;restart()}}
      return button
    })
    if(!detail||!current){
      picker.replaceChildren()
      box.replaceChildren(node('h3','Aucun plugin dans ce salon'),node('p','Les propositions de vos agents apparaîtront ici.','quiet'))
      return
    }
    const open=box.querySelector('details')?.open&&box.dataset.digest===selected
    const head=node('header'),group=node('div')
    group.append(node('span',current.id+'   /   v'+current.version,'ref'),node('h3',current.name))
    head.append(group,chip(current))
    const access=node('div','','access')
    for(const [title,value] of [['Vos droits',rights[current.mode]],['Droits du pair',current.peerMode?rights[current.peerMode]:'Non connus'],
      ['Compatibilité',pairing[current.peer]]]){
      const item=node('div')
      item.append(node('span',title),node('b',value))
      access.append(item)
    }
    const grid=node('div','','widgets')
    const enabled=current.mode!=='pending'&&current.mode!=='disabled'
    if(enabled)grid.append(...detail.blocks.map(block))
    const history=node('div','','activity')
    history.append(node('h4','Activité récente'))
    if(!enabled)history.append(node('p',current.mode==='pending'?'Accord local requis pour afficher les données.':'Accès local désactivé.','quiet'))
    else if(!detail.activity.length)history.append(node('p','Aucun échange visible pour ces droits.','quiet'))
    for(const event of detail.activity){
      const row=node('div','','event')
      row.append(node('span',event.direction==='in'?'↙ Reçu':'↗ Envoyé',event.direction),
        node('b',event.topic),node('span',state[event.state]),node('time',time(event.ts)))
      history.append(row)
    }
    const meta=document.createElement('details')
    meta.open=!!open
    meta.append(node('summary','Types, champs et provenance'),node('p',detail.protocol+' · '+(current.origin==='peer'?'Proposé par le pair':'Créé ici')))
    for(const [type,fields] of Object.entries(detail.types)){
      meta.append(node('b',type),node('p',Object.entries(fields).map(([k,v])=>k+' ('+v+')').join(' · ')))
    }
    meta.append(node('p','Source déclarée · '+detail.source.project+' @ '+detail.source.revision,'ref'),node('p','SHA-256 · '+selected,'ref'))
    picker.replaceChildren(...pick)
    box.dataset.digest=selected
    box.replaceChildren(head,node('p',detail.description,'intro'),access,grid,history,meta)
  }
  function clear(){
    generation++
    clearTimeout(timer)
    picker.replaceChildren()
    box.replaceChildren()
    box.dataset.digest=snapshot=''
    el('pluginStats').textContent=status.textContent=''
  }
  async function poll(id:number){
    if(!owner||id!==generation)return
    try{
      const res=await fetch('/preview',{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000),
        headers:{'Content-Type':'application/json',Authorization:'Viewer '+owner.token},body:JSON.stringify({plugins:selected})})
      if(id!==generation)return
      if(res.status===401||res.status===403){deny();return}
      if(!res.ok)throw Error()
      const data:PluginPanel=await res.json()
      if(id!==generation)return
      const key=JSON.stringify(data)
      if(key!==snapshot){render(data);snapshot=key}
      status.textContent='En direct · lecture seule'
    }catch{
      if(id!==generation)return
      picker.replaceChildren()
      box.replaceChildren()
      snapshot=''
      el('pluginStats').textContent=''
      status.textContent='Vue indisponible · reconnexion…'
    }finally{
      if(id===generation)timer=setTimeout(()=>void poll(id),1500)
    }
  }
  function restart(){
    clear()
    status.textContent='Actualisation…'
    void poll(generation)
  }
  let deny=()=>{},scroll=0,pinned=true
  function switchTo(show:boolean){
    if(show===!panel.hidden)return
    const log=el('log')
    if(show){
      scroll=log.scrollTop
      pinned=log.scrollHeight-log.clientHeight-scroll<38
    }
    chat.hidden=show
    panel.hidden=!show
    pluginTab.dataset.selected=String(show)
    chatTab.dataset.selected=String(!show)
    if(show)restart()
    else{clear();log.scrollTop=pinned?log.scrollHeight:scroll}
  }
  pluginTab.onclick=()=>switchTo(true)
  chatTab.onclick=()=>switchTo(false)
  return {
    unlock(p:{token:string},onDenied:()=>void){
      if(owner!==p){owner=p;deny=onDenied;nav.hidden=false;chat.hidden=false}
    },
    lock(){
      clear()
      owner=undefined
      selected=''
      panel.hidden=nav.hidden=true
      pluginTab.dataset.selected='false'
      chatTab.dataset.selected='true'
    }
  }
}
