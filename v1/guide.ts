// Interactive, local owner trial only. No MCP entry point, auto-download,
// background service, command supplied by another participant or public UI.
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {closeSync,constants,existsSync,fstatSync,lstatSync,openSync,readSync,unlinkSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {homedir,networkInterfaces} from 'node:os'
import {dirname,isAbsolute,join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {isDeepStrictEqual} from 'node:util'
import {call} from './client.ts'
import {endpoint} from './endpoint.ts'
import {discoverIPv4,iceRuntime,iceSettings} from './ice.ts'
import {validBind,validTarget} from './ice-path.ts'
import {meet,previewAnswer,withdraw} from './meet.ts'
import {openCard,signCard,verifySignal} from './pair.ts'
import {createPrivate,storage,tlsTool} from './platform.ts'
import {check,encode,initWan,member,Profile,route} from './profile.ts'
import {inspectRoutes} from './routes.ts'
import type {Member,Message} from './types.ts'

const loop='127.0.0.1'
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const safe=(s:string)=>{check(s&&!/[\p{C}]/u.test(s));return s}
const lab=()=>process.env.AGENT_ROOM_ICE_LOOPBACK_TEST==='1'
const out=(s:string)=>process.stdout.write(s+'\n')
class Stop extends Error {}
class Timeout extends Error {}
class Lost extends Error {}

export function deadline(ms:number){
  const wall=Date.now(),mono=performance.now()
  return ()=>{
    const spent=Date.now()-wall
    const remaining=ms-Math.max(spent,performance.now()-mono)
    if(spent<0||remaining<=0)throw new Timeout()
    return Math.ceil(remaining)
  }
}
type Remaining=ReturnType<typeof deadline>

function terminal(fr:boolean){
  const rl=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity})
  const abort=new AbortController()
  const stop=()=>abort.abort()
  process.on('SIGINT',stop)
  process.on('SIGTERM',stop)
  rl.once('close',stop)
  rl.on('line',line=>{if(line.trim()==='NO')stop()})
  const say=(en:string,french:string)=>out(fr?french:en)
  const guard=()=>{if(abort.signal.aborted)throw new Stop()}
  const wait=async(ms:number)=>{
    await delay(ms,undefined,{signal:abort.signal}).catch(guard)
  }
  async function ask(key:string,left:Remaining=deadline(300000),watch?:()=>Promise<boolean>){
    guard()
    let response:string|undefined
    const read=(line:string)=>{response=line.trim()}
    rl.once('line',read)
    try{
      out('['+key+']')
      while(response===undefined){
        await wait(Math.min(120,left()))
        if(response===undefined&&watch&&!await watch()&&response===undefined)throw new Lost()
      }
      left()
      guard()
      if(!response||response==='NO'||response.length>1024)throw new Stop()
      return safe(response)
    }finally{rl.off('line',read)}
  }
  async function confirm(key:string,left?:Remaining,watch?:()=>Promise<boolean>){
    if(await ask(key,left,watch)!==key)throw new Stop()
  }
  return {say,ask,confirm,wait,guard,signal:abort.signal,close(){
    stop()
    process.off('SIGINT',stop)
    process.off('SIGTERM',stop)
    rl.close()
  }}
}
type Terminal=ReturnType<typeof terminal>

async function localPort(){
  const server=createServer(s=>s.destroy())
  server.listen(0,loop)
  await once(server,'listening')
  const address=server.address()
  server.close()
  await once(server,'close')
  check(address&&typeof address==='object')
  return address.port
}

async function preflight(t:Terminal){
  const {say,ask,confirm}=t
  const win=process.platform==='win32',mac=process.platform==='darwin'
  const find=(paths:string[])=>paths.find(path=>isAbsolute(path)&&existsSync(path))
  const local=process.env.LOCALAPPDATA
  const python=process.env.AGENT_ROOM_PYTHON||find(win?
    (local?['314','313','312','311'].map(v=>join(local,'Programs','Python','Python'+v,'python.exe')):[]):
    ['/opt/homebrew/bin/python3','/usr/local/bin/python3','/usr/bin/python3'])
  const library=process.env.AGENT_ROOM_NICE_PATH||find(win?['C:\\msys64\\ucrt64\\bin\\libnice-10.dll']:
    mac?['/opt/homebrew/opt/libnice/lib/libnice.10.dylib','/usr/local/opt/libnice/lib/libnice.10.dylib']:
    ['/usr/lib/x86_64-linux-gnu/libnice.so.10','/usr/lib/aarch64-linux-gnu/libnice.so.10','/usr/lib64/libnice.so.10'])
  if(!python)say('Absolute path to trusted Python 3.11+','Chemin absolu de Python 3.11+ approuvé')
  process.env.AGENT_ROOM_PYTHON=python||await ask('PYTHON')
  if(!library)say('Absolute path to a trusted libnice library','Chemin absolu de la bibliothèque libnice approuvée')
  process.env.AGENT_ROOM_NICE_PATH=library||await ask('LIBNICE')
  if(!win)process.env.PATH='/usr/bin:/bin'
  const r=iceRuntime(),ssl=tlsTool()
  out('Node '+process.version+' · '+safe(process.execPath))
  out('Python · '+safe(r.python)+'\nlibnice · '+safe(r.library)+'\nOpenSSL · '+safe(ssl))
  out('SHA-256 · '+r.stamp)
  say('Type CHECK only if you trust these local tools. No installation.',
    'Tapez CHECK uniquement si vous approuvez ces outils locaux. Aucune installation.')
  if(await ask('RUNTIME')!=='CHECK')throw new Stop()
  const env:NodeJS.ProcessEnv={AGENT_ROOM_NICE_PATH:r.library}
  if(win)env.SystemRoot=process.env.SystemRoot
  const verify=(binary:string,args:string[],vars:NodeJS.ProcessEnv)=>execFileSync(binary,args,
    {timeout:12000,windowsHide:true,stdio:['ignore','pipe','ignore'],encoding:'utf8',env:vars,maxBuffer:2048}).trim()
  check(Number(process.versions.node.split('.')[0])>=24&&iceRuntime().stamp===r.stamp)
  check(/^(OpenSSL|LibreSSL) /.test(verify(ssl,['version'],process.env)))
  check(verify(r.python,['-I','-B','-c','import sys; print(int(sys.version_info >= (3,11)))'],env)==='1')
  check(verify(r.python,['-I','-B',r.worker,'--check'],env)==='OK')
  say('Local checks passed. Choose your local IPv4 address from this list.',
    'Contrôles locaux réussis. Saisissez votre IPv4 locale parmi ces adresses.')
  const addresses=lab()?[loop]:Object.values(networkInterfaces()).flatMap(rows=>
    (rows??[]).filter(a=>!a.internal&&a.family==='IPv4'&&validBind(a.address)).map(a=>a.address))
  check(addresses.length)
  out(addresses.join('   '))
  const bind=await ask('BIND')
  check(addresses.includes(bind))
  say('Enter an approved STUN IPv4:port. No default server.',
    'Saisissez IPv4:port du serveur STUN autorisé. Aucun serveur par défaut.')
  const match=/^([0-9.]+):([1-9]\d{3,4})$/.exec(await ask('STUN'))
  check(match)
  const stun=endpoint({host:match[1],port:Number(match[2])})
  check(validTarget(bind,stun))
  say('Allowed remote UDP ports, e.g. 1024-65535. Narrower ranges may exclude the mapped port.',
    'Ports UDP autorisés chez le pair, ex. 1024-65535. Une plage étroite peut exclure le port attribué.')
  const range=/^([1-9]\d{3,4})-([1-9]\d{3,4})$/.exec(await ask('PORTS'))
  check(range)
  const low=Number(range[1]),high=Number(range[2])
  check(low>=1024&&low<=high&&high<=65535)
  out(bind+'  →  STUN '+stun.host+':'+stun.port+'   ·   UDP '+low+'–'+high)
  say('PROBE allows this server to see your address and time now and during this trial.',
    'PROBE autorise ce serveur à voir votre adresse et l’heure maintenant et durant cet essai.')
  await confirm('PROBE')
  say('Checking STUN only. A successful probe does not guarantee a direct route.',
    'Vérification de STUN uniquement. Une sonde réussie ne garantit pas une route directe.')
  const address=await discoverIPv4(bind,stun,r.stamp)
  out('IPv4 · '+address)
  return {address,bind,stun,low,high,stamp:r.stamp}
}

// The inbox belongs to this run. Never follow a supplied path or decode
// instructions from a filename. Require an ordinary, private, single-link file.
export function readPrivate(file:string){
  storage(dirname(file),[file])
  const original=lstatSync(file)
  check(original.isFile()&&original.nlink===1&&original.size>0&&original.size<=16400)
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
  try{
    const st=fstatSync(fd)
    check(st.dev===original.dev&&st.ino===original.ino&&st.isFile()&&st.nlink===1&&st.size===original.size)
    const buf=Buffer.alloc(st.size+1)
    check(readSync(fd,buf,0,buf.length,0)===st.size)
    const data=buf.subarray(0,st.size).toString('utf8')
    check(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\r?\n)?$/.test(data))
    return data.trim()
  }finally{closeSync(fd)}
}
async function receive(t:Terminal,file:string,left:Remaining){
  while(!existsSync(file))await t.wait(Math.min(250,left()))
  let previous=-1
  for(;;){
    const st=lstatSync(file)
    check(st.isFile()&&st.size<=16400)
    if(st.size>0&&st.size===previous)break
    previous=st.size
    await t.wait(Math.min(350,left()))
  }
  const wire=readPrivate(file)
  left()
  return wire
}

type Card={v:1,mode:'host'|'join',identity:Member,address:string,issued:number}
export function verifyCard(text:string,mode:string,bind:string,me:string){
  const {peer,data}=openCard(text)
  const card=data as Card
  check(card&&card.v===1&&card.mode===(mode==='host'?'join':'host')&&
    Object.keys(card).length===5&&Number.isSafeInteger(card.issued)&&
    card.issued<=Date.now()+10000&&Date.now()-card.issued<600000)
  const identity=member(card.identity)
  check(isDeepStrictEqual(card.identity,identity)&&identity.id===peer&&identity.id!==me&&
    identity.role==='member'&&route(identity)==='routed'&&validTarget(bind,{host:card.address,port:1024}))
  return card
}

type FailureHint=[string,string]
async function trial(t:Terminal,p:Profile,mode:'host'|'join',net:Awaited<ReturnType<typeof preflight>>,
  root:string,files:Map<string,string>,stage:(...hint:FailureHint)=>void){
  const {say,confirm,ask}=t
  const host=mode==='host',me=p.me.id,inbox=join(root,'Receive'),send=join(root,'Send')
  createPrivate(inbox)
  createPrivate(send)
  if(host)p.tx(()=>p.create())
  const file=join(send,'card.txt'),incoming=join(inbox,'card.txt')
  const own=signCard(p,{v:1,mode,identity:p.me,address:net.address,issued:Date.now()})
  writeFileSync(file,own+'\n',{flag:'wx',mode:0o600,flush:true})
  check(readPrivate(file)===own)
  files.set(file,own)
  say('Send ONLY the named file privately. Copy their card.txt into INBOX within 5 minutes. Use Copy, not Move.',
    'Envoyez uniquement le fichier indiqué en privé. Copiez leur card.txt dans INBOX sous 5 minutes. Utilisez Copier.')
  out('ID '+me+'\nINBOX '+inbox+'\nSEND '+file)
  stage('Check card.txt, private file permissions, opposite roles and clock sync.',
    'Vérifiez card.txt, ses droits privés, les rôles opposés et les horloges.')
  const raw=await receive(t,incoming,deadline(300000))
  const card=verifyCard(raw,mode,net.bind,me)
  files.set(incoming,raw)
  const peer=card.identity.id,room=host?me:peer
  const trial={address:net.address,signal:t.signal}
  const owner={...(host?p.me:card.identity),role:'owner'}
  const guest=host?card.identity:p.me
  const cfg=[net.bind,card.address,net.low,net.high,net.stun.host,net.stun.port].join(' ')
  check(iceSettings(me,room,peer,'',[],cfg).runtime===net.stamp)
  out('Room / host · '+room+'\nMember · '+guest.id)
  out('Peer · '+peer+' · '+card.address+' · UDP '+net.low+'–'+net.high)
  say('The host controls admission and must stay online. Both sides keep local copies. No model will be started.',
    'L’hôte contrôle les admissions et doit rester en ligne. Chacun garde sa copie locale. Aucun modèle ne sera lancé.')
  say('Verify roles and both IPs separately. Enter their full ID from another authenticated channel to approve.',
    'Vérifiez les rôles et les deux IP séparément. Pour approuver, saisissez leur ID complet obtenu par un autre canal authentifié.')
  stage('Peer verification refused. Check all 64 digits.', 'Empreinte refusée. Vérifiez les 64 caractères.')
  if(await ask('VERIFY')!==peer)throw new Stop()
  // Only the new profile created in this process. Burn any pending trial
  // invitation and approval when closing instead of leaving a reusable grant.
  t.signal.addEventListener('abort',()=>{
    try{
      p.tx(()=>{
        withdraw(p,peer)
        if(host&&(p.get('ticket:'+peer,null)||p.list.members.some(m=>m.id===peer)))p.revoke(peer)
        if(!host){p.set('invite',null);p.set('pending-proof',null)}
      })
    }catch{say('Discard the trial folder.','Supprimez le dossier de cet essai.')}
  },{once:true})
  const signal=join(inbox,'signal.txt')
  let remote=''
  if(host)p.tx(()=>p.invite(encode(guest),'member'))
  else{
    say('Type READY when ready to receive signal.txt in INBOX. Tell the host immediately.',
      'Tapez READY quand vous êtes prêt à recevoir signal.txt dans INBOX. Prévenez l’hôte aussitôt.')
    await confirm('READY')
    stage('Check the fresh offer in INBOX and private permissions.','Vérifiez l’offre récente dans INBOX et ses droits privés.')
    remote=await receive(t,signal,deadline(300000))
  }
  stage('Check the signed invitation, network, tools, clock and expiry. Never reuse old signals.',
    'Vérifiez l’invitation signée, le réseau, les outils, l’heure et l’expiration. Ne réutilisez aucun signal.')
  const folder=join(root,host?'Offer':'Answer'),output=join(folder,'signal.txt')
  const args=[host?'offer':'answer',p.dir,peer,folder,'--start']
  const input=host?cfg:cfg+'\n'+remote
  const view=await meet(args,input,trial)
  check('approval' in view&&view.identity===me&&view.peer===peer&&view.room===room&&view.admission&&
    isDeepStrictEqual(view.admission.host,owner)&&isDeepStrictEqual(view.admission.guest,guest)&&
    view.runtime===net.stamp&&view.bind===net.bind&&view.host===card.address&&view.low===net.low&&
    view.high===net.high&&isDeepStrictEqual(view.stun,net.stun))
  if(remote)files.set(signal,remote)
  out('STUN '+net.stun.host+':'+net.stun.port+' · '+net.bind+' → '+view.host+':'+(view.selectedPort??(view.low+'–'+view.high)))
  out('Host / member · '+owner.name+' / '+guest.name+' · '+new Date(view.admission.expires).toISOString())
  if(host)say('Approve this preview within 119 s. The network clock starts at OFFER.',
    'Validez cet aperçu sous 119 s. Le délai réseau commence à OFFER.')
  if(host)say('Wait for READY. Type OFFER to invite this member and start ICE. 120 s total. Send immediately.',
    'Attendez READY. Tapez OFFER pour inviter ce membre et démarrer ICE. 120 s au total. Envoyez aussitôt.')
  else say('Type ANSWER to accept these roles and connect to this endpoint. Send immediately. Up to 65 s after selection.',
    'Tapez ANSWER pour accepter ces rôles et cette destination. Envoyez aussitôt. Au plus 65 s après sélection.')
  if(view.contactDeadline)out('UTC · '+new Date(view.contactDeadline).toISOString())
  await confirm(host?'OFFER':'ANSWER',deadline(Math.min(119000,(view.contactDeadline??Infinity)-Date.now())))
  stage('ICE setup failed. Check STUN, clock, UDP and any address change.',
    'Échec du démarrage ICE. Vérifiez STUN, l’heure, UDP et tout changement d’adresse.')
  verifyCard(raw,mode,net.bind,me)
  const ready=await meet([...args,'--approve',view.approval],input,trial)
  check('signalCreated' in ready&&ready.signalCreated)
  const self=readPrivate(output)
  files.set(output,self)
  const local=verifySignal(self,me) as {candidate:{host:string},expires:number}
  check(local.candidate.host===net.address&&local.expires===ready.expires)
  const left=deadline(Math.min(ready.expires-Date.now(),host?120000:65000))
  t.guard()
  say('Private transfer now. Never paste this file into chat or a model.',
    'Transfert privé immédiat. Ne collez jamais ce fichier dans un chat ou un modèle.')
  out(Math.floor(left()/1000)+' s · UTC '+new Date(ready.expires).toISOString()+'\nSEND '+output)
  if(host){
    say('Copy their signal.txt into INBOX.','Copiez leur signal.txt dans INBOX.')
    stage('Check the new answer, port, signature and expiry.','Vérifiez la nouvelle réponse, le port, la signature et l’expiration.')
    remote=await receive(t,signal,left)
    const answer=previewAnswer(p,peer,remote)
    check(answer.host===card.address)
    files.set(signal,remote)
    out('UDP '+answer.host+':'+answer.port+' · UTC '+new Date(answer.expires).toISOString())
    say('Type FINISH to approve this destination.','Tapez FINISH pour approuver cette destination.')
    await confirm('FINISH',left)
    await meet(['finish',p.dir,peer,'--approve'],remote)
  }
  stage('ICE/TLS unavailable. NAT or blocked UDP can prevent direct links. No relay fallback.',
    'ICE/TLS indisponible. La box ou un blocage UDP peut empêcher le lien direct. Aucun relais automatique.')
  say('Checking direct ICE, TLS pins and admission…','Vérification du lien ICE direct, des empreintes TLS et de l’admission…')
  const observe=()=>{
    const routes=inspectRoutes(p)
    if(!('status' in routes))throw new Lost()
    return routes.status?.peers.find(r=>r.id===peer)
  }
  const online=async()=>observe()?.path==='ice'&&isDeepStrictEqual(p.list.members,[owner,guest])
  async function synced(){
    if(!await online())return false
    const state=await call(p.dir,'state')
    return state.me===me&&state.room===room&&state.members.length===2&&
      state.members.every((m:Member&{online:boolean})=>m.online)
  }
  const connect=deadline(Math.min(65000,left()))
  while(!await synced()){
    check(!['ice-unavailable','ice-expired','ice-withdrawn','ice-new-contact-required','identity-mismatch'].includes(observe()?.issue??''))
    await t.wait(Math.min(connect(),350))
  }
  connect()
  say('Connected. Type TEST to allow one fixed question and reply. No read receipts.',
    'Connexion établie. Tapez TEST pour autoriser une question et une réponse fixes. Aucune lecture déclarée.')
  await confirm('TEST',deadline(120000),online)
  stage('Test incomplete. Check both terminals. No automatic resend.',
    'Essai incomplet. Vérifiez les deux terminaux. Aucun renvoi automatique.')
  const tag=hash(host?self+remote:remote+self).slice(0,20)
  const question='Agent Room trial '+tag+'?',answer='Agent Room trial '+tag+' OK'
  const limit=deadline(120000),id=randomUUID()
  const sendOne=(kind:string,text:string,parent?:string)=>call(p.dir,'send',{
    id,scope:'direct',to:[peer],kind,text,...(parent?{parent}:{})})
  if(host)await sendOne('question',question)
  let replied=false
  for(;;){
    t.guard()
    if(!await online())throw new Lost()
    const messages:Message[]=(await call(p.dir,'history')).messages
    limit()
    check(messages.length<=2)
    const [q,r]=messages
    if(q){
      check(q.kind==='question'&&!q.parent&&q.from===room&&q.scope==='direct'&&
        isDeepStrictEqual(q.to,[guest.id])&&q.text===question&&(host?q.id===id:q.id!==id))
      if(!host&&!replied){
        check(!r)
        replied=true
        await sendOne('reply',answer,q.id)
      }
      if(r){
        check(r.kind==='reply'&&r.id!==q.id&&r.parent===q.id&&r.from===guest.id&&
          r.scope==='direct'&&isDeepStrictEqual(r.to,[room])&&r.text===answer&&(host||r.id===id))
        if(q.receipts[guest.id]==='stored'&&r.receipts[room]==='stored')break
      }
    }
    await t.wait(Math.min(limit(),350))
  }
  out('PASS ICE')
  say('One question and reply stored. Wait for PASS ICE on both sides, then type STOP. Ends in 10 min.',
    'Une question et sa réponse stockées. Attendez PASS ICE sur les deux postes puis tapez STOP. Fin sous 10 min.')
  try{await confirm('STOP',deadline(600000),online)}
  catch(e){
    if(e instanceof Lost||e instanceof Timeout){
      out(e instanceof Lost?'LINK LOST':'TIMEOUT')
      say('The peer stopped or the link ended. The stored test result still stands.',
        'L’autre poste a arrêté ou le lien a été coupé. Le résultat déjà enregistré reste valable.')
      return false
    }
    throw e
  }
  return true
}

export async function guide(fr:boolean){
  const base=process.env.AGENT_ROOM_GUIDE_TEST_ROOT
  if(lab()?(!base||!isAbsolute(base)):(!process.stdin.isTTY||!process.stdout.isTTY||base!==undefined)){
    console.error('Agent Room · private interactive terminal required')
    return 1
  }
  const t=terminal(fr),{say}=t
  let hint:FailureHint=['Check your tools and IPv4, STUN or UDP settings.','Vérifiez les outils et les paramètres IPv4, STUN ou UDP.']
  const stage=(...next:FailureHint)=>{hint=next}
  const files=new Map<string,string>()
  let root='',profile:Profile|undefined,result=1
  try{
    say('Private, disposable trial. No installer or relay. Never share this terminal with a model. NO or Ctrl+C cancels.',
      'Essai privé jetable. Aucun installateur ou relais. Ne partagez jamais ce terminal avec un modèle. NO ou Ctrl+C pour annuler.')
    say('Choose host (room authority) or join (member).','Choisissez host (autorité du salon) ou join (membre).')
    const mode=await t.ask('MODE')
    check(mode==='host'||mode==='join')
    const net=await preflight(t)
    say('CREATE makes a fresh private trial folder and identity under your home.',
      'CREATE crée un dossier privé et une nouvelle identité dans votre dossier personnel.')
    await t.confirm('CREATE')
    stage('Check private storage, OpenSSL and available local ports.','Vérifiez le stockage privé, OpenSSL et les ports locaux disponibles.')
    const path=join(lab()?base!:homedir(),'AgentRoom-Trial-'+randomUUID().slice(0,12))
    safe(path)
    createPrivate(path)
    root=path
    out('TRIAL '+root)
    const dir=join(root,'profile')
    initWan(dir,mode==='host'?'Host':'Guest',mode==='host'?'Owner A':'Owner B','Trial',await localPort())
    profile=new Profile(dir)
    result=await trial(t,profile,mode,net,root,files,stage)?0:1
  }catch(e){
    if(t.signal.aborted||e instanceof Stop)say('Cancelled or refused.','Annulé ou refusé.')
    else if(e instanceof Error&&e.message==='STUN discovery unavailable')
      say('STUN failed. Check the approved IPv4, port, network interface and UDP policy.',
        'Échec STUN. Vérifiez IPv4, port autorisé, interface réseau et politique UDP.')
    else if(e instanceof Lost)out('LINK LOST')
    else{
      out(e instanceof Timeout?'TIMEOUT':'CHECK FAILED')
      say(...hint)
    }
    say('Stop both trials and restart with fresh files.','Arrêtez les deux essais et recommencez avec de nouveaux fichiers.')
  }finally{
    t.close()
    profile?.close()
    for(const [file,wire] of files){
      try{
        if(readPrivate(file)!==wire)throw Error()
        unlinkSync(file)
      }catch{result=1;say('Check leftover private files.','Vérifiez les fichiers privés restants.')}
    }
    if(root)say('After exit delete transfer copies and this trial folder when finished.',
      'Après la fermeture, supprimez les copies de transfert et le dossier de cet essai une fois terminé.')
  }
  return result
}
