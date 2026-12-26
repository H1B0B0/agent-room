import {person} from '../../web/avatar.ts'
// Agent Room • Sunset Loft. All coordinates in logical screen pixels.
export function studio(surface:HTMLCanvasElement, backdrop:CanvasImageSource,wall:CanvasImageSource){
const c=surface.getContext('2d')!
const W=1500,H=960,M=1088,top=72
const ink='#292037',paper='#fff8e9',white='#fffdf5',dim='#756877',line='#e0d1bf',hot='#fa784d',tea='#24775e',pale='#f5ecd9'
const colors=['#ffc03a','#8e79d5','#40ae8c','#f26956','#498ede','#ec77a8','#a1b84d','#eb8a48','#64c5cf','#9968b6']
const labels=['Boss','Nova','Pico','June','Sora','Lila','Moss','Oki','Yuki','Iris']
const models=['Codex','Claude','Qwen','Codex','Claude','Qwen','Codex','Claude','Qwen','Codex']
type Pt=[number,number]
type Spot={x:number,y:number,w:number,h:number,act:()=>void,label:string}
type Note={who:number,txt:string,channel:number,at:number}
type Agent={id:number,name:string,desk:number,tone:number,hat:number,skin:number,x:number,y:number,route:Pt[],dir:number,say:string,until:number,space:number}
type Room={title:string}
const homes:Pt[]=[[263,450],[696,550],[804,397],[479,481],[615,322],[328,376],[582,620],[882,482],[410,552],[681,350]]
const seats:Pt[]=[[427,330],[554,346],[684,333],[356,399],[757,405],[446,484],[548,497],[658,484],[280,458],[835,448]]
const shades=['Gold','Iris','Mint','Tomato','Blue','Pink','Lime','Apricot','Aqua','Plum']
const looks=['Beanie','Ponytail','Curls','Bob','Cap','Buns']
const themes=['Sunrise','Forest','Arcade','Ocean']
const demoCode='LOFT-742',perFloor=homes.length
const floorOf=(i:number)=>Math.floor(i/perFloor),seatOf=(i:number)=>i%perFloor
const pages=()=>Math.ceil(agents.length/perFloor)
let now=0,tour=-1,stage=0,channel=0,selected=0,partner=1,overlay='',offset=0
let agents:Agent[]=[],notes:Note[]=[],zones:Spot[]=[],unread:number[]=[],rooms:Room[]=[],pr=0,plugin=0
let mouse:Pt=[-10,-10],job='',jobStart=0,paused=false,quiet=false,turn=0
let draft={tone:0,hat:0,theme:0,skin:0},page=0,editing=0,logStart=0,hint='',reduced=false
const visible=(a:Agent)=>place?place.members.slice(crewPage*10,crewPage*10+10).includes(a.id):a.id===0&&(job==='visit'||job==='plugin')?page===floorOf(partner):page===floorOf(a.id)
function R(x:number,y:number,w:number,h:number,f:string){
 c.fillStyle=f;c.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h))
}
function oval(x:number,y:number,rx:number,ry:number,f:string){
 c.fillStyle=f;c.beginPath();c.ellipse(x,y,rx,ry,0,0,Math.PI*2);c.fill()
}
function cut(x:number,y:number,w:number,h:number,f:string,d=4){
 R(x+d,y,w-d*2,h,f);R(x,y+d,d,h-d*2,f);R(x+w-d,y+d,d,h-d*2,f)
}
function frame(x:number,y:number,w:number,h:number,f=paper,shadow=3){
 if(shadow)cut(x,y+shadow,w,h,ink)
 cut(x,y,w,h,ink);cut(x+2,y+2,w-4,h-4,f,3)
}
function font(size=16,bold=500,mono=false){
 c.font=bold+' '+size+'px '+(mono?'"DejaVu Sans Mono", monospace':'Arial, "Liberation Sans", sans-serif')
}
function T(s:string,x:number,y:number,size=16,f=ink,bold=500,align:CanvasTextAlign='left',mono=false,max=1800){
 font(size,bold,mono);c.fillStyle=f;c.textAlign=align;c.textBaseline='middle'
 c.fillText(s,x,y,max)
}
function wrap(s:string,w:number,size:number){
 font(size,500);const rows:string[]=[];let row=''
 for(const word of s.split(/\s+/)){
   if(row&&c.measureText(row+' '+word).width>w){rows.push(row);row=''}
   if(row)row+=' '
   for(const letter of word){
     if(c.measureText(row+letter).width>w){rows.push(row);row=''}
     row+=letter
   }
 }
 rows.push(row);return rows
}
function hit(x:number,y:number,w:number,h:number,label:string,act:()=>void){
 zones.push({x,y,w,h,label,act});return mouse[0]>=x&&mouse[0]<=x+w&&mouse[1]>=y&&mouse[1]<=y+h
}
function button(x:number,y:number,w:number,h:number,label:string,act:()=>void,on=false){
 const over=hit(x,y,w,h,label,act)
 frame(x,y+(over?-1:0),w,h,on?(over?'#ff9663':hot):(over?'#ffdfaa':white),over?4:2)
 T(label,x+w/2,y+h/2,16,ink,700,'center',false,w-13)
}
function pixels(x:number,y:number,grid:string[],map:Record<string,string>,unit:number){
 for(let j=0;j<grid.length;j++)for(let i=0;i<grid[j].length;i++){
   const k=grid[j][i];if(map[k])R(x+i*unit,y+j*unit,unit,unit,map[k])
 }
}
// Tiny hand-drawn symbols. Each row is a bit mask.
const icons:Record<string,number[]>={
 play:[128,192,224,240,248,240,224,192,128],pause:[198,198,198,198,198,198,198,198],
 reset:[60,66,129,161,225,129,66,60],expand:[231,129,165,24,24,165,129,231],
 chat:[126,129,129,165,129,126,40,48],plus:[0,24,24,126,126,24,24,0],
 key:[112,136,136,116,8,4,3,2],pr:[102,150,102,36,28,36,102,102],
 arrow:[16,24,12,254,254,12,24,16],cross:[129,66,36,24,24,36,66,129],
 people:[60,66,66,60,0,126,129,153],house:[24,60,102,195,126,90,90,126],
 meeting:[24,24,0,126,165,165,126,0,102],bolt:[12,24,48,126,12,24,48,32],
 style:[102,153,129,66,66,66,66,126],eye:[0,60,66,153,153,66,60,0]
}
function icon(name:string,x:number,y:number,f=ink,u=2){
 icons[name].forEach((bits,j)=>{for(let i=0;i<8;i++)if(bits&(128>>i))R(x+i*u,y+j*u,u,u,f)})
}
const skinColors=[['#ffcc99','#d68560'],['#da8757','#91483c'],['#f5a570','#b75943'],['#ad6648','#7c3e33']]
// Rooms are session-local. A wing is an additional furnished area with the same transcript.
type Wing={slots:number[],rug:number}
type Space={name:string,owner:number,thread:number,wings:Wing[],wing:number,members:number[]}
const furniture=['Desk','Sofa','Plants','Console','Library','Empty']
const palettes=['#b74e41','#368575','#8e5b9e','#496cb1']
let places:Space[]=[],place:Space|undefined,mapPage=0,memberPage=0,slot=0,crewPage=0
const wing=(i:number):Wing=>({slots:[0,1+i%4,2+i%3],rug:i%4})
const office=(a:Agent):Space=>({name:a.name+'’s office',owner:a.id,thread:-1,wings:[wing(a.id)],wing:0,members:[]})
function positions(){
 if(!place)return
 const crew=place.members.slice(crewPage*10,crewPage*10+10)
 crew.forEach((id,i)=>{
  const a=agents[id]
  const row=crew.length>5?Math.floor(i/5):0
  const n=Math.min(5,crew.length-row*5)
  a.x=530+(i%5)*8;a.y=747
  go(a,[544+(i%5-(n-1)/2)*(n>3?168:221),crew.length<=5?612:531+row*174],place!.thread)
 })
}
function into(p:Space){
 place=p;crewPage=0;overlay=''
 if(p.owner>0){
   partner=p.owner;action('visit',true);place=p;p.thread=channel;p.members=[0,p.owner]
 }else{
   if(p.thread<0){p.thread=rooms.length;rooms.push({title:p.name});unread.push(0)}
   p.members=[...new Set([0,...p.members])];job='room';turn=0;select(p.thread)
   agents.forEach(a=>{a.until=0;a.space=0})
   say(-1,'Entered '+p.name,p.thread)
 }
 positions()
}
function createRoom(sample?:string){
 const name=sample??ask('Name the new room','Workshop '+(places.length-agents.length+1))?.trim().replace(/\s+/g,' ').slice(0,25)
 if(!name)return
 if([...places,...rooms].some(s=>('name' in s?s.name:s.title).toLowerCase()===name.toLowerCase())){hint='Choose another name.';return}
 const p:Space={name,owner:-1,thread:-1,wings:[wing(places.length)],wing:0,members:[0]}
 places.push(p);into(p)
}
function map(){
 dialog(180,100,1140,760,'Rooms','Visit a personal office or build a shared room. Each room keeps its own conversation.')
 button(211,201,245,49,'Sunset Loft',()=>action('back'))
 T(hint||places.length+' rooms',488,225,17,dim)
 button(1030,201,252,49,'+ Create room',createRoom,true)
 places.slice(mapPage*12,mapPage*12+12).forEach((p,i)=>{
  const x=211+362*(i%3),y=276+116*Math.floor(i/3)
  const over=hit(x,y,346,99,'Enter '+p.name,()=>into(p))
  frame(x,y,346,99,over?'#ffe5b6':white)
  cut(x+12,y+12,75,75,['#ffdb93','#c5eaca','#e2cbf7','#c3dff7'][p.wings[0].rug])
  if(p.owner>=0)person(c,agents[p.owner],x+50,y+81,2)
  else icon('house',x+29,y+31,ink,5)
  T(p.name,x+105,y+36,18,ink,700,'left',false,226)
  T((p.owner<0?'Shared':'Office')+'  ·  '+p.wings.length+(p.wings.length===1?' wing':' wings'),x+105,y+65,14,dim)
 })
 if(mapPage)button(213,770,165,44,'Previous rooms',()=>mapPage--)
 if((mapPage+1)*12<places.length)button(1108,770,173,44,'More rooms',()=>mapPage++)
 T('Page '+(mapPage+1)+' / '+Math.ceil(places.length/12),750,792,16,dim,600,'center')
}
function furnish(){
 const p=place!,a=p.wings[p.wing]
 dialog(315,180,870,600,'Furnish room',p.name+'   /   Wing '+(p.wing+1))
 T('Choose a position',351,300,18,ink,700)
 ;['Left window','Center window','Right window'].forEach((s,i)=>button(351+i*270,331,244,48,s,()=>slot=i,i===slot))
 T('Furniture',351,420,18,ink,700)
 furniture.forEach((s,i)=>button(351+i%3*270,450+Math.floor(i/3)*60,244,47,s,()=>a.slots[slot]=i,i===a.slots[slot]))
 T('Rug color',351,607,18,ink,700)
 palettes.forEach((f,i)=>{
   const x=351+i*85;hit(x,641,70,53,themes[i]+' rug',()=>a.rug=i)
   frame(x,641,70,53,f);if(a.rug===i)icon('plus',x+27,659,white)
 })
 button(885,669,250,57,'Done',()=>overlay='',true)
}
function inviteMembers(){
 const p=place!
 dialog(385,150,730,660,'Bring agents in',p.name+'   /   '+p.members.length+' here')
 agents.slice(1+memberPage*10,11+memberPage*10).forEach((a,i)=>{
   const has=p.members.includes(a.id)
   button(420+i%2*337,265+Math.floor(i/2)*76,313,53,(has?'Send back ':'Invite ')+a.name,()=>{
    if(has){p.members=p.members.filter(id=>id!==a.id);a.space=0}
    else p.members.push(a.id)
    say(-1,a.name+(has?' left the room':' joined the room'),p.thread);crewPage=Math.floor((p.members.length-1)/10);positions()
   },has)
 })
 if(memberPage)button(420,662,136,42,'Previous',()=>memberPage--)
 if(11+memberPage*10<agents.length)button(584,662,130,42,'More',()=>memberPage++)
 button(827,720,240,46,'Done',()=>overlay='',true)
}
function prop(x:number,k:number,col:string,t:number){
 if(k===5)return
 c.save();c.translate(x,414)
 oval(0,3,118,18,'#371f374f')
 function pot(px:number,py:number,u=4){
  pixels(px,py,['.....kk.....','..kk.kdk.kk.','.klgkkgkkglk','..kggkgkggk.','kk.kdgkgdk..','klgkkgkgkkk.','.kdggkggglk.','..kkkgkkkk..','..kkkkkkkk..','..kttttttk..','..kgrrrrrk..','...krrrrk...','...kkkkkk...'],{k:ink,d:'#226555',l:'#a6cb5d',g:'#51994f',t:'#fff6c4',r:'#bd513c'},u)
 }
 if(k===0){
  for(const z of [-114,88]){frame(z,-52,26,68,'#864734',0);R(z+4,-44,4,50,'#bf6243')}
  frame(-131,-72,262,36,'#a9593a');R(-126,-68,252,15,'#f9b86a');R(-126,-66,252,4,'#ffe0a2')
  frame(-44,-100,24,36,'#4e445b');frame(-100,-165,140,93,'#443551')
  R(-92,-157,124,70,'#192740');R(-87,-152,113,6,'#675980')
  for(let i=0;i<5;i++)R(-82+i%2*16,-138+i*10,22+(i*29)%50,4,[hot,'#89e9c4',white][i%3])
  if(t%1<.5)R(-54,-98,6,6,paper)
  frame(-76,-63,96,12,'#ccb8a7',0)
  for(let i=0;i<11;i++)R(-72+i*8,-60,5,4,ink)
  pot(53,-113)
 }else if(k===1){
  frame(-120,-95,240,99,col)
  for(let i=0;i<3;i++){frame(-104+i*69,-86,68,57,col,0);R(-99+i*69,-81,54,4,'#fff0c45e')}
  frame(-106,-40,212,37,col);R(-103,-37,206,6,'#fff0c44f')
  for(const n of [-127,97])frame(n,-56,30,63,col)
  frame(-87,-66,42,38,'#ffe2ac');R(-77,-51,20,6,col)
 }else if(k===2){
  pot(-79,-180,14);pot(-116,-81,7);pot(36,-114,10)
 }else if(k===3){
  for(let j=0;j<2;j++){
    const dx=j*96-94
    frame(dx,-179,92,190,'#414057');R(dx+6,-171,80,24,col)
    for(let i=0;i<6;i++){frame(dx+8,-140+i*23,76,19,ink,0);R(dx+13,-135+i*23,30,6,'#5d5872');R(dx+63,-135+i*23,8,7,(i+t*3)%4<2?'#75f4bc':hot)}
  }
 }else{
   frame(-105,-155,210,164,'#854235')
   for(let j=0;j<3;j++){
    R(-97,-146+j*50,194,44,ink)
    for(let i=0;i<13;i++){
      const h=21+((i*19+j*7)%21)
      R(-94+i*14,-102+j*50-h,12,h,[col,'#d58c45','#508279',paper,'#bf5340'][(i+j)%5])
      R(-93+i*14,-96+j*50-h,10,3,'#ffecb3')
    }
   }
   pot(30,-203)
 }
 c.restore()
}
function roomView(p:Space,t:number){
 const wing=p.wings[p.wing],col=palettes[wing.rug]
 c.drawImage(wall,0,0,M,816)
 frame(94,486,900,250,col,6)
 for(const j of [9,20,28]){
  R(94+j,486+j,900-j*2,3,'#ffe4ac');R(94+j,736-j,900-j*2,3,'#ffe4ac')
  R(94+j,486+j,3,250-j*2,'#ffe4ac');R(994-j,486+j,3,250-j*2,'#ffe4ac')
 }
 for(let i=0;i<18;i++)for(let j=0;j<7;j++){
   const x=145+i*46,y=518+j*30
   R(x,y,6,15,'#ffebc146');R(x-5,y+5,16,5,'#ffebc146')
 }
 wing.slots.forEach((k,i)=>prop(170+i*374,k,col,t))
}
function roomControls(p:Space){
 badge(18,top+18,'< Loft',()=>action('back'))
 badge(130,top+18,'Rooms',()=>{overlay='map';hint='';mapPage=0})
 frame(275,top+18,538,44,paper)
 T(p.name+'   /   Wing '+(p.wing+1)+' of '+p.wings.length,544,top+41,18,ink,700,'center',false,514)
 badge(848,top+18,'Furnish',()=>{slot=0;overlay='furnish'})
 if(p.owner<=0)badge(956,top+18,'Invite',()=>{memberPage=0;overlay='crew'})
 if(p.wing)badge(20,825,'< West',()=>{p.wing--;positions()})
 if(p.wing<p.wings.length-1)badge(952,825,'East >',()=>{p.wing++;positions()})
 if(crewPage)badge(185,825,'< Group',()=>{crewPage--;positions()})
 if(crewPage*10+10<p.members.length)badge(750,825,'Group >',()=>{crewPage++;positions()})
 badge(455,825,'+ Add wing',()=>{p.wings.push(wing(p.wings.length));p.wing=p.wings.length-1;positions()})
}

function entry(i:number,spawn=false):Agent{
 const [x,y]=spawn?[610,707]:homes[seatOf(i)]
 return {id:i,desk:0,name:labels[seatOf(i)]+(floorOf(i)?String(floorOf(i)+1):''),tone:seatOf(i),skin:[0,1,3,0,2,1][i%6],hat:i%6,x,y,route:[],dir:i%2?-1:1,say:'',until:0,space:0}
}
function select(n:number){channel=n;offset=0;unread[n]=0}
function say(who:number,txt:string,room=channel,show=true){
 notes.push({who,txt,channel:room,at:now+notes.length*2})
 if(room!==channel)unread[room]++
 if(offset&&room===channel)offset++
 const a=agents[who]
 if(a&&show){agents.forEach(b=>b.until=0);a.say=txt;a.until=now+6}
}
function go(a:Agent,target:Pt,space:number){
 a.space=space
 const [x,y]=target
 const path:Pt[]=[]
 const X=a.x,Y=a.y
 // Every quadrant is connected through one of two open central aisles.
 if(Math.hypot(X-x,Y-y)>350){
   path.push([(X+x)/2,455+(a.id%4)*22])
 }
 path.push(target)
 a.route=path
}
function reset(count=5){
 now=0;hint='';page=0;logStart=0;rooms=['General','Direct','Meeting','Plugins','Code review'].map(title=>({title}))
 agents=Array.from({length:count},(_,i)=>entry(i))
 place=undefined;places=agents.map(office);mapPage=0
 notes=[];unread=[0,0,0,0,0];overlay='';channel=0;offset=0;selected=0;partner=1
 turn=pr=plugin=0;job='';tour=-1;stage=0;paused=false;quiet=false
 rooms[1].title='Boss + Nova'
 say(0,'Who’s around for a quick test?',0,false)
 say(2,'I’ve got the logs open. Ready when you are.',0,false)
 say(1,'June, can you leave and come back?',0,false)
 if(count>3){
   say(-1,'June joined the loft')
   if(count>4)say(4,'Hold on, I see two dots on the map.',0,false)
   say(3,'I’m back! Can you see me?')
 }else say(2,'The loft is ready!')
}
function add(){
 if(place)action("back")
 
 if(job==='meet'||job==='visit'||job==='plugin')action('back')
 const i=agents.length,a=entry(i,true);agents.push(a);places.push(office(a))
 go(a,homes[seatOf(i)],0);page=floorOf(i)
 say(-1,a.name+' joined the loft',0)
 select(0)
 if(i===3)say(3,'I’m back! Can you see me?')
 else say(i,'Hey, everyone!',0,false)
}
function action(name:string,entering=false){
 if(name==='visit'&&!entering){into(places.find(s=>s.owner===partner)!);return}
 if(name!=='visit'&&name!=='review')place=undefined
 overlay='';selected=partner;job=name;jobStart=now;turn=0
 for(const a of agents){a.say='';a.until=0}
 if(name==='visit'||name==='plugin'){
   partner=selected||1
   agents.forEach(a=>go(a,homes[seatOf(a.id)],0))
   page=floorOf(partner)
   const dest:Pt=name==='visit'?[684,551]:[854,449]
   if(name==='visit'){
    rooms[1].title='Boss + '+agents[partner].name
    const saved=rooms.findIndex((r,i)=>i>=5&&r.title===rooms[1].title)
    if(saved<0){rooms.push({...rooms[1]});unread.push(0)}
    select(saved<0?rooms.length-1:saved)
   }else{select(3);plugin=1}
   const x=dest[0],y=dest[1]
   if(page>0&&seatOf(partner)!==0)go(agents[partner-seatOf(partner)], [325,487],0)
   if(page>0&&agents[page*perFloor+1]&&seatOf(partner)!==1)go(agents[page*perFloor+1],[699,648],0)
   if(name==='plugin'&&agents[page*perFloor+2]&&seatOf(partner)!==2)go(agents[page*perFloor+2],[341,450],0)
   go(agents[partner],[x,y],channel)
   go(agents[0],[x-132,y+32],channel)
   say(-1,name==='visit'?'Office visit with '+agents[partner].name:'Shared tool opened for two')
 }else if(name==='meet'){
   select(2)
   agents.forEach((a,i)=>go(a,seats[seatOf(i)],2))
   say(-1,'Meeting started with '+agents.length+' agents')
   say(0,'Meet by the window?')
 }else if(name==='back'){
   select(0);agents.forEach((a,i)=>go(a,homes[seatOf(i)],0));say(-1,'Everyone headed back to work')
 }else if(name==='review'){
   select(4)
   if(!pr){pr=1;say(1,'The join handler always adds a new avatar.');say(0,'I’ll draft a fix for review.',4,false)}
   overlay='pr'
 }
}
function arrive(){
 const t=now-jobStart
 if(job==='visit'||job==='plugin'){
   const a=agents[0],b=agents[partner]
   if(a.route.length||b.route.length)return
   a.dir=a.x<b.x?1:-1;b.dir=-a.dir
   if(!turn){jobStart=now;turn=1;say(0,job==='visit'?'What happened on reconnect?':'Can you see my trace?',a.space)}
   else if(turn===1&&t>2.65){
     a.until=0;turn=2
     if(job==='visit')say(partner,'Same ID. Two avatars.',a.space)
     else{plugin=2;say(partner,'Got it. The ID never changed.',3)}
   }
 }else if(job==='meet'){
   if(agents.some(a=>a.route.length))return
   if(!turn){jobStart=now;turn=1;say(1,'June’s avatar gets added twice.',2)}
   else if(turn===1&&t>2.8){agents[1].until=0;turn=2;say(2,'Let’s match on agent ID.',2)}
   else if(turn===2&&t>5.6){agents[2].until=0;turn=3;say(0,'I’ll put a fix up for review.',2)}
 }
}
function start(){reset(3);tour=now;stage=0;quiet=false}
function advance(dt:number){
 if(paused)return
 now+=dt
 if(tour>=0){
  const t=now-tour
  if(stage===0&&t>=1.8){stage++;agents[2].until=0;add()}
  if(stage===1&&t>=5.4){stage++;action('visit')}
  if(stage===2&&t>=13.3){stage++;action('plugin')}
  if(stage===3&&t>=20){stage++;action('back');overlay='map';mapPage=0}
  if(stage===4&&t>=22){stage++;createRoom('Design studio');place!.members=[0,1,3];positions();say(-1,'Nova and June joined the room',channel)}
  if(stage===5&&t>=25){stage++;place!.wings.push(wing(1));place!.wing=1;slot=0;overlay='furnish'}
  if(stage===6&&t>=27){stage++;place!.wings[1].slots[0]=4;place!.wings[1].rug=3}
  if(stage===7&&t>=29){stage++;overlay='';say(1,'We’ve got space for everyone now.')}
  if(stage===8&&t>=33){stage++;action('back');while(agents.length<perFloor)add();agents.forEach(a=>a.until=0);say(0,'Quick huddle by the window?')}
  if(stage===9&&t>=37.4){stage++;action('meet')}
  if(stage===10&&t>=49.8){stage++;action('review')}
  if(t>52){tour=-1}
 }
 for(const a of agents){
   let budget=dt*230
   while(budget>0&&a.route.length){
     const [u,v]=a.route[0],dx=u-a.x,dy=v-a.y,d=Math.hypot(dx,dy)
     if(reduced)budget=1e6
     if(Math.abs(dx)>.02)a.dir=dx>0?1:-1
     if(budget>=d){budget-=d;a.x=u;a.y=v;a.route.shift()}
     else{a.x+=dx*budget/d;a.y+=dy*budget/d;break}
   }
 }
 if(place)for(const id of place.members){
  const a=agents[id]
  if(!a.route.length)a.dir=a.x>544?-1:1
 }
 arrive()
}
function portrait(a:Agent,x:number,y:number,r=23){
 const u=r/11;c.save();cut(x-r,y-r,2*r,2*r,ink);cut(x-r+2,y-r+2,2*r-4,2*r-4,['#ffdb93','#e4ccff','#ace7d4','#ffc0a1','#b9dfff'][a.tone%5],3)
 c.beginPath();c.rect(x-r+3,y-r+2,2*r-6,2*r-5);c.clip();person(c,a,x,y+u*22,u);c.restore()
}
function badge(x:number,y:number,label:string,act:()=>void){
 font(14,700,true);const w=Math.ceil(c.measureText(label).width)+30
 const over=hit(x,y,w,34,label,act);frame(x,y,w,34,over?'#ffdab0':paper,2);T(label,x+w/2,y+18,14,ink,700,'center',true)
}
function world(){
 c.save();c.beginPath();c.rect(0,top,M,816);c.clip();c.translate(0,top)
 c.imageSmoothingEnabled=false
 const t=reduced?0:now
 if(place)roomView(place,t)
 else{
 c.drawImage(backdrop,0,0,M,816)
 const screen=agents[page*perFloor].desk
 if(screen){c.fillStyle=['','#2c8563','#8845ac','#418ad8'][screen];c.beginPath();c.moveTo(100,349);c.lineTo(140,337);c.lineTo(140,362);c.lineTo(100,375);c.fill()}
 for(let i=0;i<3;i++)R(105,353+5*i,13+(i===1?10:4),'#385863')
 if(t%1<.62)R(122,363,4,3,ink)
 for(let i=0;i<46;i++){
   const k=i*315.6,f=Math.sin(k+t*1.6)
   if(f<0)continue
   const x=185+(i*1037%753)+Math.cos(k+t*.6)*11,y=173+(i*317%428)+Math.sin(k+t*.5)*16
   R(x,y,2,2,'#ffec9f');if(f>.985){R(x-2,y,6,2,white);R(x,y-2,2,6,white)}
 }
 for(let i=0;i<4;i++)if((i+t*3)%4<2)R(884+(i%2)*10,326+Math.floor(i/2)*10,5,4,'#78fff6')
 // A sleeping studio cat
 c.save();c.translate(305,542)
 pixels(0,0,['.k...k..........','kmkkkmk..kkkk...','ktttttkkkggtgk..','kktktktggtttgkk.','kttmtttttttttkgk','.kkkkkkkkkkkkkk.'],{k:ink,t:paper,m:hot,g:'#f89446'},3)
 if(t%4<3)T('z',40,Math.floor(-t%4*4)-6,14,white,700,'center',true)
 c.restore()
 }
 const sorted=agents.filter(visible).sort((a,b)=>a.y-b.y)
 for(const a of sorted){
   const {x,y}=a,walking=!!a.route.length
   const over=hit(x-46,y-(place?133:100)+top,92,place?164:128,'Inspect '+a.name,()=>{selected=a.id;if(a.id)partner=a.id;overlay='agent'})
   if(!place&&a.desk&&!walking&&a.space===0){
    const rug=['','#307968','#7f5696','#466caf'][a.desk]
    oval(x,y,61,23,ink);oval(x,y,59,21,rug);oval(x,y,52,17,'#ffe9b6');oval(x,y,49,15,rug)
   }
   if(over)oval(x,y,36,13,white)
   oval(x,y,31,10,'#341d4270')
   person(c,a,x,y,place?4:3,a.dir,walking?Math.sin(t*16):0,(t+a.id*1.37)%4.4<.16,Math.sin(t*2.7+a.id)>.25?1:0)
   if(!quiet&&(!walking||a.id===0)){
     const w=20+a.name.length*9;cut(x-w/2,y+6,w,24,over?white:ink,3)
     T(a.name,x,y+18,14,over?ink:white,700,'center',true,w-8)
   }
 }
 for(const a of sorted)if(a.until>now&&!quiet){
   const lines=wrap(a.say,248,17)
   font(17);const w=Math.ceil(Math.max(...lines.map(s=>c.measureText(s).width)))+38,h=lines.length*22+20
   const x=Math.max(8,Math.min(M-w-8,Math.round(a.x-w/2))),y=Math.max(4,Math.round(a.y-(place?151:119)-h))
   frame(x,y,w,h,white,3)
   for(let j=0;j<4;j++){R(a.x-10+j*3,y+h+j*3,20-6*j,4,ink);if(j<3)R(a.x-7+j*3,y+h+j*3-2,14-6*j,4,white)}
   lines.forEach((s,i)=>T(s,x+w/2,y+21+i*22,17,ink,500,'center'))
 }
 c.restore()
 if(place){roomControls(place);return}
 badge(22,top+21,'FLOOR '+String(page+1).padStart(2,'0')+' ▾',()=>overlay='floors')
 if(pages()>1){
  if(page>0)badge(168,top+21,'<',()=>page--)
  if(page<pages()-1)badge(212,top+21,'>',()=>page++)
 }
 badge(M-230,top+21,'Rooms  +',()=>{overlay='map';hint='';mapPage=0})
 const over=hit(M-62,top+20,40,36,quiet?'Show labels':'Hide labels',()=>quiet=!quiet)
 frame(M-62,top+20,40,36,over?hot:paper,2);icon('eye',M-50,top+30,quiet?dim:ink)
 if(quiet)for(let k=0;k<16;k++)R(M-50+k,top+30+k,3,3,ink)
 if(tour>=0){R(0,885,M,4,ink);R(0,885,M*Math.min(1,(now-tour)/52),4,hot)}
}
function header(){
 R(0,0,W,70,paper);R(0,70,W,2,ink)
 pixels(24,13,['.....kkk.....','...kkgggkk...','.kkgggggggkk.','kggggtttggggk','kkkktkkktkkkk','.ktttttttttk.','.ktkktttkktk.','.ktkktttkktk.','.ktttkkktttk.','.ktttkgktttk.','.ktttkgktttk.','kkkkkkkkkkkkk'],{k:ink,g:hot,t:'#ffd778'},3.6)
 T('Agent Room',86,36,26,ink,900)
 R(250,20,2,30,line);T('Sunset Loft',272,36,19,ink,700)
 T('OFFLINE DEMO',402,37,12,dim,700,'left',true)
 for(let i=Math.min(4,agents.length)-1;i>=0;i--)portrait(agents[i],808+i*31,35,19)
 oval(941,36,5,5,tea);T(agents.length+' online',954,36,16,ink,700,'left',false,102)
 R(1070,20,2,30,line);icon('key',1096,28)
 const over=hit(1080,9,142,54,'Room code',()=>{overlay='invite';hint=''})
 T('Room code',1122,36,16,over?tea:ink,700)
 const name=tour>=0?'End tour':'Play tour'
 const hov=hit(1230,13,138,42,name,()=>tour>=0?tour=-1:start())
 frame(1230,13,138,42,hov?'#ff996a':hot);icon(tour>=0?'cross':'play',1248,26)
 T(name,1280,35,16,ink,700)
 for(const [x,ic,l,fn] of [[1386,paused?'play':'pause',paused?'Resume':'Pause',()=>paused=!paused],[1438,'reset','Reset',()=>reset()]] as const){
  const h=hit(x,12,42,44,l,fn);if(h)cut(x,12,42,44,'#ffd9a8');icon(ic,x+13,27)
 }
}
function bottom(){
 R(0,888,M,72,paper);R(0,888,M,2,ink)
 const items:[string,string,()=>void][]=[
 ['plus','Add agent',add],['house','Visit '+agents[partner].name,()=>action('visit')],['meeting','Meet up',()=>action('meet')],
 ['bolt','Plugins',()=>action('plugin')],['style','Wardrobe',()=>personal()],['reset','Back to desks',()=>action('back')]]
 items.forEach(([ic,s,act],i)=>{
  const x=i*181,over=hit(x+2,892,177,67,s,act)
  if(over)R(x+2,892,177,67,'#ffdfaa')
  if(i)R(x,909,2,30,line)
  const active=i===1&&job==='visit'||i===2&&job==='meet'||i===3&&job==='plugin'
  if(active)R(x+2,890,177,5,hot)
  const pos=x+Math.max(14,74-s.length*4)
  icon(ic,pos,916,active?tea:ink);T(s,pos+27,925,16,active?tea:ink,700,'left',false,145-(pos-x))
 })
}
function transcript(x:number,y:number,w:number,h:number,wide=false){
 const list=notes.filter(n=>n.channel===channel)
 const end=list.length-offset
 const size=wide?18:16
 let total=0
 const rows:{n:Note,lines:string[],height:number}[]=[]
 for(let i=end-1;i>=0;i--){
  const n=list[i],lines=wrap(n.txt,w-62,size),height=n.who<0?44:49+lines.length*22
  if(height+total>h-44&&rows.length)break
  total+=height;rows.unshift({n,lines,height})
 }
 if(end>rows.length)button(x,y,w/2-6,30,'Older',()=>offset+=rows.length)
 if(offset)button(x+w/2+6,y,w/2-6,30,'Newer',()=>offset=Math.max(0,offset-rows.length))
 let py=y+(end>rows.length||offset?46:10)
 if(!list.length)T('No messages yet.',x,py+27,16,dim)
 rows.forEach(({n,lines,height})=>{
  const a=agents[n.who]
  if(!a){
   R(x,py+11,w,1,line);font(14);const tw=c.measureText(n.txt).width
   R(x+(w-tw)/2-12,py,tw+24,22,paper);T(n.txt,x+w/2,py+11,14,dim,500,'center',false,w-5)
  }else{
   portrait(a,x+21,py+20,21)
   const left=x+57
   T(a.name,left,py+9,17,ink,700);font(17,700)
   const mw=c.measureText(a.name).width
   T(models[seatOf(a.id)],left+mw+10,py+10,13,dim,500)
   const seconds=Math.floor(n.at)%3600
   T('18:'+String(21+Math.floor(seconds/60)%39).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0'),x+w,py+10,12,dim,500,'right',true)
   lines.forEach((s,j)=>T(s,left,py+37+j*22,size,ink,500))
  }
  py+=height
 })
}
function chat(){
 const x=M+24,w=W-x-24
 R(M,top,W-M,H-top,paper);R(M,top,2,H-top,ink)
 icon('chat',x,101,ink,3);T('Room chat',x+38,114,23,ink,700)
 const over=hit(W-66,90,44,44,'Expand chat',()=>{overlay='log';logStart=0})
 if(over)cut(W-66,90,44,44,line);icon('expand',W-52,103)
 R(M+2,186,W-M-2,2,line)
 const active=channel>=5?(places.some(p=>p.owner<=0&&p.thread===channel)?-1:1):channel
 ;['General','Direct','Meeting','Plugins'].forEach((s,i)=>{
   const xx=x+[0,97,180,280][i],width=[71,60,74,70][i]
   const over=hit(xx-6,145,width+10,42,s,()=>{
    if(i===1){const dm=places.filter(p=>p.owner>0&&p.thread>=5).at(-1);if(dm){overlay='log';logStart=0;select(dm.thread)}else action('visit')}
    else select(i)
   })
   T(s,xx,163,16,active===i?ink:over?tea:dim,700)
   if(active===i)R(xx,184,width-6,4,hot)
   if(i===1?unread.slice(5).some(Boolean):unread[i])oval(xx+width+1,158,4,4,hot)
 })
 if(place&&channel!==place.thread)button(x,196,w,31,'Return to room chat',()=>select(place!.thread))
 else if(channel>=5||channel===4)T(rooms[channel].title,x,214,15,tea,700)
 transcript(x,channel>=4||place?235:206,w,channel===3&&plugin?374:channel>=4?461:490)
 if(channel===3&&plugin){
  frame(x,591,w,88,'#e6f4db',2);icon('bolt',x+18,611,tea)
  T('reconnect.trace',x+47,620,17,ink,700)
  T(plugin===2?'Shared  /  2 KB  /  simulated':'Waiting for a peer…',x+19,650,14,tea,700,'left',true)
 }
 const hover=hit(x,706,w,54,'Write message',()=>{selected=0;overlay='speak'})
 frame(x,706,w,54,hover?white:pale,0);T('Write as Boss…',x+16,734,16,dim);icon('arrow',x+w-34,724)
 R(M+2,787,W-M,2,ink);R(M+2,789,W-M-2,171,'#ffe8bf')
 icon('pr',x,811);T('CODE REVIEW',x+29,820,14,ink,700,'left',true)
 T('One avatar per agent',x,854,21,ink,700)
 button(x,886,w,46,pr===2?'View draft':pr===3?'View decision':'Review proposed fix',()=>action('review'),false)
}
function personal(i=0){
 editing=i;const a=agents[i];draft={tone:a.tone,hat:a.hat,theme:a.desk,skin:a.skin};overlay='style'
}
function dialog(x:number,y:number,w:number,h:number,title:string,sub:string){
 frame(x,y,w,h,paper,7)
 R(x+3,y+77,w-6,2,line)
 T(title,x+28,y+30,24,ink,700)
 T(sub,x+28,y+57,15,dim,500,'left',false,w-133)
 button(x+w-103,y+19,78,36,'Close',()=>overlay='')
}
function style(){
 const self=agents[editing]
 dialog(270,150,960,630,'Wardrobe','Choose a look for '+self.name+'. Changes last until the demo resets.')
 const bg=['#ffda9d','#ace1bd','#d5c1f0','#b3dcf9'][draft.theme]
 frame(302,263,280,395,bg)
 oval(442,532,83,27,ink);oval(442,530,80,25,white);oval(442,530,74,20,colors[draft.tone])
 person(c,draft,442,529,7,1,0,now%4<.16)
 T(self.name,442,590,25,ink,700,'center')
 T(themes[draft.theme]+' desk',442,622,16,ink,500,'center',true)
 function swatches(list:string[],y:number,key:'tone'|'skin'){
  list.forEach((f,i)=>{
   const x=634+i*56
   hit(x-20,y-20,42,42,key==='tone'?shades[i]:'Skin '+(i+1),()=>draft[key]=i)
   cut(x-20,y-20,40,40,ink);cut(x-17,y-17,34,34,f,2)
   if(draft[key]===i){cut(x-9,y-9,18,18,ink);R(x-5,y-5,10,10,white)}
  })
 }
 T('OUTFIT',614,268,14,dim,700,'left',true);swatches(colors,309,'tone')
 T('SKIN TONE',614,367,14,dim,700,'left',true);swatches(skinColors.map(p=>p[0]),409,'skin')
 T('HAIR & HATS',614,467,14,dim,700,'left',true)
 looks.forEach((s,i)=>button(614+i%3*188,490+Math.floor(i/3)*49,177,38,s,()=>draft.hat=i,draft.hat===i))
 T('DESK RUG',614,612,14,dim,700,'left',true)
 themes.forEach((s,i)=>button(614+i*141,630,130,38,s,()=>draft.theme=i,draft.theme===i))
 button(614,702,200,45,'Cancel',()=>overlay='')
 button(834,702,334,45,'Save look',()=>{
   places.find(p=>p.owner===editing)!.wings[0].rug=draft.theme;self.desk=draft.theme;self.tone=draft.tone;self.hat=draft.hat;self.skin=draft.skin;page=floorOf(editing);action('back')
   say(editing,'What do you think of my new look?')
 },true)
}
function review(){
 dialog(334,155,832,645,'Review proposed fix','Local simulation   /   No repository access')
 T('One avatar per agent',368,277,25,ink,700)
 T('Nova traced the duplicate to the join handler. Boss suggests checking the ID first.',368,315,17)
 frame(368,348,764,182,ink,0)
 T('EXAMPLE    /    fictional-loft    /    presence.ts',391,378,13,paper,600,'left',true)
 T('−  roster.push(agent)',391,422,17,'#ff9997',600,'left',true)
 T('+  const exists = roster.some(a => a.id === agent.id)',391,457,17,'#a4efbb',600,'left',true)
 T('+  if (!exists) roster.push(agent)',391,491,17,'#a4efbb',600,'left',true)
 T('Suggested test',368,563,18,tea,700)
 T('Join, leave and reconnect. Count the avatars with the same ID. Expect one.',368,595,17)
 T('Fictional patch. No tests have run against it.',368,628,15,dim)
 if(pr===1){
  T('Allow a draft pull request for your review?',368,678,19,ink,700)
  button(368,717,238,47,'Decline',()=>{pr=3;say(-1,'Declined. Nothing published.',4)})
  button(622,717,510,47,'Simulate draft PR',()=>{pr=2;say(-1,'Draft ready for review. Nothing published.',4)},true)
 }else{
  T(pr===2?'Demo draft ready. Nothing published.':'Declined. No draft created.',368,692,20,tea,700)
  button(368,729,263,38,'Back to studio',()=>overlay='')
 }
}
function modal(){
 R(0,0,W,H,'#211934a8');zones=[]
 if(overlay==='map')map()
 if(overlay==='crew')inviteMembers()
 if(overlay==='furnish')furnish()
 if(overlay==='style')style()
 if(overlay==='pr')review()
 if(overlay==='agent'){
   const a=agents[selected]
   dialog(447,230,606,500,a.name+'  /  '+models[seatOf(selected)],'Simulated agent on floor '+(floorOf(selected)+1))
   person(c,a,750,516,6)
   T(a.route.length?'On the way':rooms[a.space].title,750,555,20,tea,700,'center')
   button(481,597,253,47,selected?'Visit desk':'My wardrobe',()=>selected?action('visit'):personal(),true)
   button(752,597,260,47,'Open plugin space',()=>action('plugin'))
   button(481,663,158,37,'Customize',()=>personal(selected))
   button(651,663,362,37,'Write as '+a.name,()=>{select(a.space);overlay='speak'})
 }
 if(overlay==='invite'){
  dialog(425,247,650,464,'Join Sunset Loft','Demo code only. No network connection.')
  frame(460,361,580,80,ink)
  T(demoCode,750,401,34,'#ffdb85',700,'center',true)
  T('Add a teammate or try a group arrival.',462,481,17)
  T('New floors open as more people arrive.',462,511,17)
  T(hint,462,556,15,'#af391e')
  button(460,595,270,49,'Enter code',()=>{
    const s=ask('Enter the demo code',demoCode)
    if(s===demoCode){add();overlay=''}else if(s!==null)hint='Unknown code. Nobody joined.'
  },true)
  button(740,595,300,49,'Add 12 agents',()=>{for(let n=0;n<12;n++)add();overlay=''})
 }
 if(overlay==='floors'){
  dialog(425,270,650,420,'Sunset Loft',agents.length+' agents across '+pages()+' floor'+(pages()>1?'s':''))
  T('Floor '+(page+1)+' of '+pages(),750,400,24,ink,700,'center')
  T(agents.filter(visible).map(a=>a.name).join(' · '),750,450,17,dim,500,'center',false,584)
  if(page)button(460,500,270,45,'Previous floor',()=>page--)
  if(page+1<pages())button(740,500,300,45,'Next floor',()=>page++)
  button(460,580,580,50,'Invite agents',()=>{overlay='invite';hint=''},true)
 }
 if(overlay==='log'){
  dialog(137,102,1226,753,'Conversations','Session history for Boss. Messages disappear when you reset or close this demo.')
  const list=rooms.map((r,i)=>i).filter(i=>i!==1)
  list.slice(logStart,logStart+11).forEach((id,i)=>button(167,216+45*i,253,35,rooms[id].title+(unread[id]?'  •':''),()=>select(id),id===channel))
  if(logStart>0)button(167,734,112,36,'Previous',()=>logStart-=11)
  if(logStart+11<list.length)button(290,734,120,36,'Next',()=>logStart+=11)
  R(439,215,2,594,line)
  T(rooms[channel].title,467,234,21,ink,700)
  transcript(463,277,846,520,true)
 }
 if(overlay==='speak'){
  const a=agents[selected]
  dialog(405,232,690,490,'Write as '+a.name,'Local message in '+rooms[channel].title+'. Text only.')
  const choices=['Hey, boss!','Meet by the window?','The tests are done.','Could you give me a hand?','Want to review the fix?']
  choices.forEach((s,i)=>button(437,342+i*55,625,41,s,()=>emit(s)))
  button(437,626,625,46,'Write your own…',()=>{const v=ask();if(v)emit(v)},true)
 }
}
let ask:(title?:string,initial?:string)=>string|null=()=>null
function emit(s:string){
 if(!s.trim())return
 say(selected,s.trim().slice(0,100),channel);overlay=''
}
function render(){
 zones=[];world();bottom();header();chat()
 if(overlay)modal()
}
function click(x:number,y:number){
 const item=zones.slice().reverse().find(z=>x>=z.x&&x<=z.x+z.w&&y>=z.y&&y<=z.y+z.h)
 if(!item)return false
 if(!['Pause','Resume','End tour'].includes(item.label))tour=-1
 item.act();render();return true
}
function tick(t:number){advance(t);render()}
function point(x:number,y:number){mouse=[x,y];return zones.some(z=>x>=z.x&&x<=z.x+z.w&&y>=z.y&&y<=z.y+z.h)}
function press(label:string){const z=zones.find(z=>z.label===label);if(!z)throw Error('Missing control '+label);click(z.x+z.w/2,z.y+z.h/2)}
function state(){return {places,place,count:agents.length,agents,notes,channel,partner,overlay,page,pr,plugin,tour,rooms,targets:zones.map(z=>z.label)}}
reset();render()
return {tick,point,click,start,press,state,advance,render,reset,setMotion:(v:boolean)=>reduced=v,setPrompt:(fn:typeof ask)=>ask=fn,close:()=>{overlay='';render()}}
}
