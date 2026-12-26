declare const person:typeof import('./avatar.ts').person
declare const drawRoom:typeof import('./room-art.ts').drawRoom

// Session-only decoration. The scene never receives a viewer key or a transport.
export function liveLoft(){
  const $=(key:string)=>document.getElementById(key)!
  const loft=$('loft'),world=$('world'),bubble=$('speech'),tail=$('tail')
  const loftArt=$('loftArt') as HTMLImageElement
  const haze=$('haze') as HTMLImageElement
  haze.src=loftArt.src
  const editor=$('editor'),choices=$('choices'),button=$('loftButton')
  const canvas=(id:string)=>$(id) as HTMLCanvasElement
  const defaults=()=>[0,1].map(i=>({tone:i,hat:i,skin:i}))
  type Wing={slots:number[],rug:number}
  type Place={name:string,wings:Wing[],index:number}
  const wing=(n:number):Wing=>({slots:[0,1+n%4,2+n%3],rug:n%4})
  const room=(name:string,n=0):Place=>({name,wings:[wing(n)],index:0})
  let people=defaults(),names=['Peer_A','Peer_B'],rooms:Place[]=[],current:Place|undefined
  let live:Place|undefined,editing=false
  let last=0,selected=0,quiet=false
  const heads=new Map<HTMLCanvasElement,number>()
  function paint(c:HTMLCanvasElement,i:number,head=false){
    const ctx=c.getContext?.('2d')
    if(!ctx)return
    ctx.clearRect(0,0,c.width,c.height)
    person(ctx,people[i],head?20:48,head?67:139,head?2:4,i?-1:1)
  }
  function redraw(){
    for(const i of [0,1]){
      paint(canvas(i?'secondAvatar':'firstAvatar'),i)
      paint(canvas(i?'headB':'headA'),i,true)
    }
    for(const [c,i] of heads)paint(c,i,true)
  }
  function portrait(actor:string){
    const c=document.createElement('canvas')
    c.width=c.height=40
    c.className=actor==='Peer_B'?'portrait b':'portrait a'
    const i=actor==='Peer_B'?1:0
    heads.set(c,i)
    paint(c,i,true)
    return c
  }
  function cat(){
    const ctx=canvas('cat').getContext?.('2d')
    if(!ctx)return
    const colors:Record<string,string>={k:'#292037',t:'#fff8e9',m:'#fa784d',g:'#f89446'}
    const rows=['.k...k..........','kmkkkmk..kkkk...','ktttttkkkggtgk..','kktktktggtttgkk.','kttmtttttttttkgk','.kkkkkkkkkkkkkk.']
    rows.forEach((s,y)=>[...s].forEach((k,x)=>{
      if(colors[k]){ctx.fillStyle=colors[k];ctx.fillRect(x*3,y*3,3,3)}
    }))
  }
  function close(){
    editor.hidden=true
    if(editing){
      editing=false
      current=live
      draw()
    }
    choices.replaceChildren()
    $('editorTitle').textContent=''
  }
  function panel(title:string){
    $('editorTitle').textContent=title
    choices.replaceChildren()
    editor.hidden=false
  }
  function choice(title:string,fn:()=>void,on=false){
    const b=document.createElement('button')
    b.textContent=title
    b.dataset.selected=String(on)
    b.onclick=fn
    choices.append(b)
    return b
  }
  function draw(){
    const c=canvas('furniture')
    world.dataset.edit=String(editing)
    c.hidden=!current
    loftArt.hidden=!!current
    $('roomArt').hidden=!current
    $('cat').hidden=!!current
    world.dataset.place=current?'room':'loft'
    $('place').textContent=current?current.name+' · '+(current.index+1)+' ▾':'LOFT ▾'
    const ctx=c.getContext?.('2d')
    if(ctx){
      ctx.clearRect(0,0,c.width,c.height)
      if(current)drawRoom(ctx,current.wings[current.index],0)
    }
  }
  function enter(place?:Place){
    close()
    current=place
    editing=!!place
    draw()
  }
  function arrange(p:Place){
    enter(p)
    panel('Décor · '+p.name+' · Aile '+(p.index+1))
    const w=p.wings[p.index]
    const props=['Bureau','Canapé','Plantes','Serveurs','Bibliothèque','Vide']
    w.slots.forEach((n,j)=>{
      const label=['Gauche','Centre','Droite'][j]
      choice(label+' · '+props[n]+' ↻',()=>{w.slots[j]=(n+1)%props.length;arrange(p)})
    })
    choice('Tapis · '+['Brique','Menthe','Prune','Océan'][w.rug]+' ↻',()=>{w.rug=(w.rug+1)%4;arrange(p)})
    for(const [i] of p.wings.entries())choice('Aile '+(i+1),()=>{p.index=i;arrange(p)},i===p.index)
    choice('+ Aile',()=>{p.index=p.wings.length;p.wings.push(wing(p.index));arrange(p)})
    choice('Terminé',close,true)
  }
  function map(){
    panel('Pièces et aménagement')
    choice('Revenir au direct',close,true)
    for(const p of rooms){
      choice('Aménager · '+p.name,()=>arrange(p))
    }
    const name=document.createElement('input')
    name.maxLength=28
    name.placeholder='Nom de la pièce'
    name.setAttribute('aria-label',name.placeholder)
    choices.append(name)
    choice('+ Créer',()=>{
      const title=name.value.trim()||'Pièce '+(rooms.length+1)
      if(rooms.some(p=>p.name===title)||title==='Sunset Loft'){name.value='';name.placeholder='Nom déjà pris';return}
      const p=room(title,rooms.length-1)
      rooms.push(p)
      arrange(p)
    })
  }
  function wardrobe(index:number){
    selected=index
    panel('Vestiaire')
    names.forEach((name,i)=>choice(name,()=>wardrobe(i),index===i))
    const person=people[index]
    const preview=document.createElement('canvas')
    preview.width=96;preview.height=144
    paint(preview,index)
    choices.append(preview)
    function cycle(key:'hat'|'skin'|'tone',label:string,max:number){
      choice(label+' '+(person[key]+1)+'/'+max+' ↻',()=>{person[key]=(person[key]+1)%max;redraw();wardrobe(index)})
    }
    cycle('hat','Coiffure',6);cycle('skin','Teint',4);cycle('tone','Tenue',10)
    choice('Terminé',close,true)
  }
  $('rooms').onclick=$('place').onclick=map
  $('wardrobe').onclick=()=>wardrobe(selected)
  $('actorA').onclick=()=>wardrobe(0)
  $('actorB').onclick=()=>wardrobe(1)
  $('extensions').onclick=()=>$('pluginTab').click()
  $('close').onclick=close
  $('quiet').onclick=()=>{
    quiet=!quiet
    $('quiet').setAttribute('aria-pressed',String(!quiet))
    tail.hidden=quiet||bubble.hidden
  }
  function expand(on:boolean){
    $('shell').dataset.wide=String(on)
    button.setAttribute('aria-label',on?'Réduire le panneau':'Agrandir le panneau')
  }
  button.onclick=()=>expand($('shell').dataset.wide!=='true')
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      if(!editor.hidden)close()
      else expand(false)
    }
  })
  function reset(){
    heads.clear()
    last=0
    bubble.textContent=''
    tail.hidden=bubble.hidden=true
  }
  function lock(){
    reset()
    expand(false)
    live=undefined
    enter()
    world.dataset.a=world.dataset.b='unknown'
    $('whereA').textContent=$('whereB').textContent=''
    rooms=[]
    names=['Peer_A','Peer_B']
    people=defaults()
    quiet=false
    $('quiet').setAttribute('aria-pressed','true')
    $('firstName').textContent=$('secondName').textContent=''
    loft.hidden=button.hidden=$('dock').hidden=$('portraits').hidden=true
    $('shell').dataset.open='false'
    redraw()
  }
  type Space=ReturnType<import('../duo/peer.ts').PeerRoom['space']['view']>
  function follow(space?:Space){
    const a=space?.positions.Peer_A,b=space?.positions.Peer_B
    const describe=(place:typeof a)=>{
      if(!space?.enabled)return 'position indisponible'
      if(!place)return 'non déclaré'
      if(place==='meeting')return 'réunion'
      if(place==='loft')return 'hall'
      return 'bureau '+names[place==='Peer_A'?0:1].split(' · ')[0]
    }
    world.dataset.a=a||'unknown'
    world.dataset.b=b||'unknown'
    $('whereA').textContent=names[0].split(' · ')[0]+' · '+describe(a)
    $('whereB').textContent=names[1].split(' · ')[0]+' · '+describe(b)
    live=a&&a===b&&a!=='loft'?rooms[a==='Peer_A'?0:a==='Peer_B'?1:2]:undefined
    if(!editing&&current!==live){
      current=live
      draw()
    }
  }
  function scene(batch:{workspace?:Space,me:string,labels:Record<string,string>,online:boolean,items:import('../types.ts').RoomEvent[]},mode:string){
    const labels=[batch.labels.Peer_A||'Peer_A',batch.labels.Peer_B||'Peer_B']
    if(loft.hidden){
      selected=batch.me==='Peer_B'?1:0
      rooms=['Peer_A','Peer_B'].map((name,i)=>room('Bureau '+name,i))
      rooms.push(room('Réunion',2))
      loft.hidden=button.hidden=$('dock').hidden=$('portraits').hidden=false
      $('shell').dataset.open='true'
      cat()
      redraw()
    }
    names=labels
    $('firstName').textContent=names[0].split(' · ')[0]
    $('secondName').textContent=names[1].split(' · ')[0]
    loft.dataset.local=batch.me
    loft.dataset.online=String(batch.online)
    if(mode==='older')return
    follow(batch.workspace)
    const row=batch.items.at(-1)
    if(!row||row.id<=last)return
    last=row.id
    const b=row.body as Record<string,unknown>
    const excerpt=String(row.kind==='message'?b.text??'':b.summary??b.objective??b.note??row.kind)
    bubble.textContent=excerpt.length>92?excerpt.slice(0,89)+'…':excerpt
    tail.dataset.actor=row.actor
    bubble.hidden=false
    tail.hidden=quiet
  }
  return {scene,lock,reset,portrait,offline(){loft.dataset.online='false';follow()}}
}
