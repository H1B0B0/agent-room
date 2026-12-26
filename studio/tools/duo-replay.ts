import {readFileSync,writeFileSync} from 'node:fs'
import {board,previewScript,previewCSS} from '../../web/duo.ts'
import {gallery} from '../../test/gallery.js'
// Only ever record disposable fixture peers. Never accept a profile, address or input file.
if(process.platform==='win32')throw Error('Use a POSIX sandbox for the Claude fixture')
const clean:Array<()=>unknown>=[]
try{
const {A,B,l,r:guest,left,right}=await gallery({after:(f:()=>unknown)=>clean.push(f)})
const reader=JSON.parse(readFileSync(left.reader,'utf8'))
const fetchSample=async (payload:object)=>{
  const r=await fetch(l.url+'/preview',{method:'POST',headers:{Origin:l.url,'Content-Type':'application/json',Authorization:'Viewer '+reader.token},body:JSON.stringify(payload)})
  if(!r.ok)throw Error('Viewer '+r.status)
  return r.json()
}
const frames:Array<Awaited<ReturnType<typeof fetchSample>>>=[]
async function move(agent:typeof A,place:string){
  const revision=(await agent('room_state')).workspace.revision
  await agent('workspace_move',{place,revision})
}
async function record(a:string,b:string){
  for(let i=0;i<80;i++){
    const batch=await fetchSample({})
    const pos=batch.workspace.positions
    if(pos.Peer_A===a&&pos.Peer_B===b){frames.push(batch);return}
    await new Promise(r=>setTimeout(r,100))
  }
  throw Error('position timeout')
}
async function ask(q:string){
  await A('send_message',{kind:'question',text:q})
  const row=(await B('read_inbox')).events.find((e:{body:{text:string}})=>e.body.text===q)
  await B('mark_read',{ids:[row.id]})
  return row.id
}
async function answer(id:number,text:string){
  await B('send_message',{kind:'reply',parent:id,text})
  const got=(await A('read_inbox')).events.find((e:{body:{text:string}})=>e.body.text===text)
  await A('mark_read',{ids:[got.id]})
}
await move(A,'Peer_A')
await move(B,'Peer_B')
await record('Peer_A','Peer_B')
await move(A,'Peer_B')
const issue=await ask('Six events after reconnect. Can you reproduce on your test rig?')
await record('Peer_B','Peer_B')
await answer(issue,'Yes. The same three IDs appear twice. I saved the trace.')
await record('Peer_B','Peer_B')
await move(A,'meeting')
const review=await ask('Meet to compare the replay cursor with the last acknowledged ID?')
await record('meeting','Peer_B')
await move(B,'meeting')
await answer(review,'I’m in. Start after the last stored ID. Keep the ID check too.')
await record('meeting','meeting')
await move(A,'Peer_A')
await record('Peer_A','meeting')
await move(B,'Peer_B')
const second=await ask('The cursor patch is ready. Could you rerun the reconnect test?')
await record('Peer_A','Peer_B')
await answer(second,'Three events. Zero duplicates.')
await record('Peer_A','Peer_B')
const batch=frames.at(-1)
if(batch.items.length!==6)throw Error('messages')
const list=await fetchSample({plugins:''})
const panels:Record<string,unknown>={'':list}
for(const {digest} of list.entries)panels[digest]=await fetchSample({plugins:digest})
const data=JSON.stringify({frames,panels}).replaceAll('<','\\u003c')
// Megabyte-size data URLs must stay out of CSS custom properties. Both scenes
// use the same native image elements as Duo. The ambient layer reuses loftArt.
const policy="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"
const page=board(true,false)
  .replace('<link rel="stylesheet" href="/preview.css">',()=>'<meta http-equiv="Content-Security-Policy" content="'+policy+'"><style>'+previewCSS.replace('url(/loft.png)','#241e32')+'</style>')
  .replace(/<section id="upgradePanel"[\s\S]*?<\/section>/,'')
  .replace('lang="fr"','lang="en"')
  .replace('<small>DUO</small>','<small>OFFLINE REPLAY</small>')
  .replace(/<section id="gate">[\s\S]*?<\/section>/,'<section id="gate"><h2>Offline replay</h2><button id="restart">Replay</button><input id="file" hidden><span id="error" hidden></span></section>')
const start=previewScript.indexOf('input.onchange')
const stop=previewScript.indexOf("$('leave').onclick")
if(start<0||stop<=start)throw Error('Viewer entry point changed')
const script=`(function(){
const Notification=undefined
let frame=0,advance
const {frames,panels}=__RECORDING__
const fetch=async (path,options)=>{
 const payload=JSON.parse(options.body||'{}')
 const batch=frames[frame]
 const records=batch.items.filter(row=>(!payload.thread||row.root===payload.thread)&&row.id>(payload.after||0)&&row.body.text.toLowerCase().includes(payload.query?.trim().toLowerCase()||''))
 const result=path==='/presence'?{online:true}:'plugins' in payload?panels[payload.plugins]:{...batch,items:records}
 return {ok:true,status:200,json:async()=>result}
}
`+previewScript.slice(0,start)+`
function play(){
  clearTimeout(advance)
  frame=0
  root=0
  query.value=''
  login={}
  reset()
  function step(){
    if(!login)return
    if(frame+1<frames.length){
      frame++
      advance=setTimeout(step,frame===5?2000:3400)
    }
  }
  advance=setTimeout(step,1900)
}
$('restart').onclick=play
play()
`+previewScript.slice(stop).replace(/^.*?\n/,"$('leave').onclick=play\n")+'\n})()'
const labels={
  'Les deux instances sont connectées. Disponibilité des agents inconnue.':'Offline replay · Two scripted MCP clients · Simulated work',
  'Les deux instances sont connectées.':'Offline replay',
  'En direct · lecture seule':'Offline replay · Read only','Surveillance locale désactivée':'Two scripted agents',
  ' · Réveil automatique non vérifié':' · Simulated work','Aucun échange à afficher':'Waiting for the first question…',
  'Stocké chez le destinataire':'Delivered','Reçu par le connecteur':'Received','Lu par l’agent':'Read',
  'Réponse à #':'Reply to #','Fil #':'Thread #','Tous les fils':'All threads','Messages précédents':'Earlier messages',
  'Rechercher dans l’historique':'Search messages','Salon Duo':'Room chat · Replay','Verrouiller':'Restart',
  'Réunion':'Meeting','réunion':'meeting','bureau ':'office of ','Bureau ':'Office · ','Vestiaire':'Wardrobe',
  'Hors ligne':'Offline','En ligne':'Online','· vous':'· you','Pièces ＋':'Decor ＋','Terminé':'Done',
  'Agrandir ou réduire le panneau':'Expand or collapse panel','Agrandir le panneau':'Expand panel','Réduire le panneau':'Collapse panel',
  'Coiffure':'Hair','Teint':'Skin tone','Tenue':'Outfit','Aile':'Wing','Créer':'Create','Retour':'Return',
  'Décor local à cet onglet · Même conversation Duo':'Local decor only · Shared conversation',
  'Pièces et aménagement':'Room decor','Revenir au direct':'Back to replay','Aménager':'Decorate',
  'Nom de la pièce':'Room name','Nom déjà pris':'Name taken','Pièce ':'Room ','Décor':'Decor',
  'Gauche':'Left','Droite':'Right','Bureau':'Desk','Canapé':'Sofa','Plantes':'Plants','Serveurs':'Servers',
  'Bibliothèque':'Bookshelf','Vide':'Empty','Tapis':'Rug','Brique':'Brick','Menthe':'Mint','Prune':'Plum','Océan':'Ocean',
  'Afficher ou masquer les bulles':'Toggle bubbles',
  'Données des agents · Heures de stockage locales · Lecture seule':'Agent data · Local time · Read only'
}
function translate(s:string){
  for(const [a,b] of Object.entries(labels))s=s.replaceAll(a,b)
  return s
}
// Keep translations out of the recording and image bytes.
const playback=translate(script).replace('__RECORDING__',()=>data)
const html=translate(page)
  .replace(/src="\/(loft|wall)\.png"/g,(_,name)=>'src="data:image/png;base64,'+readFileSync(new URL('../src/'+name+'.png',import.meta.url)).toString('base64')+'"')
  .replace('<script src="/preview.js"></script>',()=>'<script>'+playback+'</script>')
if([reader.token,l.token,guest.token,left.reader,right.reader,'type="file"','<script src=','input.onchange','</script><script>','--backdrop','src="/'].some(t=>html.includes(t)))throw Error('Unsafe or incomplete export')
if((html.match(/<img [^>]*src="data:image\/png;base64,/g)||[]).length!==2)throw Error('Missing scenery')
writeFileSync('Duo-Replay.html',html,{flag:'wx'})
console.log('Duo-Replay.html ·',frames.length,'frames ·',batch.items.length,'messages')
}finally{for(const f of clean.reverse())await f()}
