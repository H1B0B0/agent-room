import {createPublicKey,generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync,lstatSync,realpathSync,renameSync,mkdirSync,unlinkSync,linkSync} from 'node:fs'
import {homedir} from 'node:os'
import {isAbsolute,join,relative,resolve,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {spawn,spawnSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {api,origin,privateFile,profile,HttpError} from './client.ts'
import {fingerprint,isName,isRoom,hash} from './pairing.ts'
import type {Profile,State} from './types.ts'

const usage='node install.ts codex|claude|mcp HTTPS_ORIGIN project/room NAME PROJECT_PATH --prepare|--apply|--check|--remove'
class SetupError extends Error {}
function guard(ok:unknown,message:string):asserts ok {if(!ok)throw new SetupError(message)}
const stat=(path:string)=>lstatSync(path,{throwIfNoEntry:false})
function folder(path:string){
  const before=stat(path)
  if(!before)mkdirSync(path,{recursive:true,mode:0o700})
  const entry=lstatSync(path)
  guard(entry.isDirectory() && !entry.isSymbolicLink(),'Directory must be local and not a symlink.')
  if(process.platform!=='win32')guard(entry.uid===process.getuid?.() && !(entry.mode&0o077),'Private directory must belong to you and have mode 0700.')
}
function save(path:string,data:string) {
  writeFileSync(path,data,{mode:0o600,flag:'wx'})
}
function inside(base:string,path:string){
  const sub=relative(base,path)
  return !isAbsolute(sub) && sub!=='..' && !sub.startsWith('..'+sep)
}
function verifyLocal(path:string){
  const s=lstatSync(path)
  guard(s.isFile() && !s.isSymbolicLink() && s.nlink===1,'Refusing a linked or special configuration file.')
  guard(process.platform==='win32'||(s.uid===process.getuid?.() && !(s.mode&0o022)),'Insecure project configuration permissions.')
}
function codex(project:string,command:string,args:string[],mode:string,key:string,next?:string[]){
  const base=join(project,'.codex'),path=join(base,'config.toml')
  if(stat(base)) {
    const dir=lstatSync(base)
    guard(dir.isDirectory() && !dir.isSymbolicLink() && (process.platform==='win32'||(dir.uid===process.getuid?.() && !(dir.mode&0o022))),'Untrusted .codex directory.')
  }
  const exists=!!stat(path)
  if(exists)verifyLocal(path)
  const before=exists?readFileSync(path,'utf8'):''
  const block=(argv:string[])=>[
    '', '# Agent Room start '+key, '[mcp_servers.agent_room]',
    'command = '+JSON.stringify(command), 'args = '+JSON.stringify(argv),
    '# Agent Room end '+key, ''
  ].join('\n')
  const section=block(args)
  const present=before.includes(section)
  if(next)guard(present&&before.split('# Agent Room start '+key).length===2,'Changed managed Codex entry.')
  if(mode==='--check'){guard(present,'No matching managed Codex entry.');return}
  if(mode==='--remove' && !present){
    guard(!before.includes('# Agent Room start '+key),'Managed section changed. Review manually.')
    return
  }
  if(!next&&mode!=='--remove' && present)return
  guard(!before.includes('\uFFFD') && !before.includes('\0'),'Unsupported configuration encoding.')
  if(!present){
    guard(!/agent_room|^\s*(?:["']?mcp_servers["']?\s*=|\[\s*["']?mcp_servers["']?\s*\])|"""|\x27\x27\x27/im.test(before),
      'Existing server or complex TOML. Left untouched. Merge the generated snippet with owner approval.')
  }
  if(mode==='--prepare')return
  const after=present?before.replace(section,()=>next?block(next):''):before+section
  if(!stat(base))mkdirSync(base,{mode:0o700})
  const tmp=join(base,'.agent-room-'+randomUUID()+'.tmp')
  save(tmp,after)
  try {
    if(exists){
      verifyLocal(path)
      guard(readFileSync(path,'utf8')===before,'Configuration changed. Retry after reviewing the file.')
      renameSync(tmp,path)
    }else{
      // A hard link creates a previously absent file without replacing a concurrent edit.
      linkSync(tmp,path)
    }
  }finally{if(stat(tmp))unlinkSync(tmp)}
}

function installRuntime(home:string) {
  // A local snapshot keeps future edits to a checkout out of the trusted MCP command.
  const source=fileURLToPath(new URL('.',import.meta.url))
  const files=['connector.ts','attention.ts','types.ts','client.ts','pairing.ts','notify.ts','tools.ts','plugin-sdk.ts']
  const content=files.map(name=>[name,readFileSync(join(source,name),'utf8')])
  content.push(['package.json','{"type":"module","private":true}\n'])
  const runtime=join(home,'client-'+hash(JSON.stringify(content)).slice(0,20))
  folder(runtime)
  for(const [name,value] of content){
    const path=join(runtime,name)
    if(!stat(path))save(path,value)
    guard(privateFile(path)===value,'Local runtime differs from its manifest.')
  }
  return join(runtime,'connector.ts')
}

// Run a real MCP client exchange, verifying the room and identity without printing
// the response, which may contain private messages or malicious instructions.
async function doctor(args:string[],p:Profile) {
  const child=spawn(process.execPath,args,{stdio:['pipe','pipe','ignore'],env:{
    PATH:process.env.PATH,HOME:homedir(),SystemRoot:process.env.SystemRoot
  }})
  await new Promise<void>((ok,fail)=>{
    const bad=()=>fail(new SetupError('MCP check failed. Confirm the relay, profile and access.'))
    const timer=setTimeout(()=>{child.kill();bad()},20000)
    const send=(packet:object)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...packet})+'\n')
    child.once('error',bad)
    child.stdin.on('error',bad)
    child.once('exit',()=>{clearTimeout(timer);bad()})
    const lines=createInterface({input:child.stdout})
    lines.on('line',line=>{
      try{
        const r=JSON.parse(line)
        if(r.id===1 && r.result?.serverInfo?.name==='agent-room'){
          send({method:'notifications/initialized'})
          send({id:2,method:'tools/call',params:{name:'room_state',arguments:{}}})
        }else if(r.id===2 && !r.result.isError){
          const x=JSON.parse(r.result.content[0].text).untrusted_room_data
          if(x.name!==p.name||x.room!==p.room||x.role!=='agent')bad()
          else ok()
          child.stdin.end()
        }else bad()
      }catch{bad()}
    })
    send({id:1,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'agent-room-doctor',version:'0.8.4'}}})
  }).finally(()=>child.kill())
}

async function main(){
  process.umask(0o077)
  const [type,raw,room,name,projectArg,mode,...extra]=process.argv.slice(2)
  guard(['codex','claude','mcp'].includes(type) && isRoom(room) && isName(name) &&
    projectArg && (['--prepare','--apply','--check','--remove'].includes(mode)||(mode==='--refresh'&&process.env.AGENT_ROOM_DUO==='1')) && !extra.length,usage)
  const url=origin(raw)
  guard(url===raw || url+'/'===raw,'Specify the exact trusted origin, without a path.')
  const project=realpathSync(resolve(projectArg))
  guard(lstatSync(project).isDirectory() && !/[\n\r\0]/.test(project),'Choose a trusted project directory.')
  const base=resolve(process.env.AGENT_ROOM_HOME||join(homedir(),'.agent-room'))
  guard(!inside(project,base),'Keep credentials outside the project.')
  folder(base)
  guard(!inside(project,realpathSync(base)) && !inside(realpathSync(base),project),'Choose a separate private profile folder.')
  const key=hash(JSON.stringify([type,url,room,name,project])).slice(0,24)
  const home=join(base,'pair-'+key)
  if(mode==='--remove' && !stat(home)){console.log('No local binding.');return}
  folder(home)
  const path=join(home,'agent.room-profile.json'),owner=path+'.owner',binding=join(home,'binding.json')
  const linked=stat(binding)?JSON.parse(privateFile(binding)) as {command:string,args:string[]}:null
  const claudeName='agent_room_'+key.slice(0,10)
  const claude=(args:string[])=>{
    // The local Claude CLI owns project-scoped configuration. Never touch
    // claude_desktop_config.json, global MCP preferences or a shared .mcp.json.
    const r=spawnSync('claude',['mcp',...args],{cwd:project,stdio:'ignore',timeout:20000,shell:false})
    guard(r.status===0,'Claude CLI unavailable or refused. Review the local MCP snippet and normal host permissions. No global fallback.')
  }
  if(mode==='--remove'){
    if(linked && type==='codex')codex(project,linked.command,linked.args,mode,key)
    if(linked && type==='claude')claude(['remove','--scope','local',claudeName])
    if(linked)unlinkSync(binding)
    console.log('Local binding removed. Revoke the agent on the relay. Remove the private profile directory when no longer needed: '+home)
    return
  }
  if(mode==='--check'||mode==='--refresh')guard(linked && stat(path) && stat(owner),'This local installation is incomplete.')
  if(!stat(path)){
    guard(!stat(owner),'An interrupted setup left a key. Inspect the private folder before proceeding.')
    const {privateKey}=generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}})
    save(owner,privateKey)
    save(path,JSON.stringify({name,room,url,role:'agent',token:randomBytes(32).toString('base64url')}))
  }
  const p=profile(path)
  guard(p.name===name && p.room===room && p.url===url && p.role==='agent','Profile scope mismatch.')
  const pub=createPublicKey(privateFile(owner)).export({type:'spki',format:'pem'}).toString()
  const code=fingerprint(room,name,pub,p.token)
  const runtime=installRuntime(home)
  const args=[runtime,'--profile',path,...(process.env.AGENT_ROOM_DUO==='1'?['--duo']:[])]
  const command=process.execPath
  const spec={command,args}
  if(linked&&mode!=='--refresh')guard(linked.command===command && JSON.stringify(linked.args)===JSON.stringify(args),'Installed runtime changed. Remove the old binding before updating.')
  const snippet=join(home,type+'.txt')
  const configFor=(argv:string[])=>type==='codex'?'[mcp_servers.agent_room]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(argv)+'\n':
    JSON.stringify({mcpServers:{[type==='claude'?claudeName:'agent_room']:{command,args:argv}}},null,2)
  const config=configFor(args)
  if(mode==='--refresh'){
    // Explicit, local operation only. No enrollment, approval or profile regeneration.
    guard(linked&&linked.command===command&&linked.args.length===4&&
      /^client-[0-9a-f]{20}[/\\]connector[.]ts$/.test(relative(home,linked.args[0]))&&
      linked.args.slice(1).every((a,i)=>a===args[i+1])&&privateFile(snippet)===configFor(linked.args),
      'Existing MCP binding differs. Review locally.')
    await doctor(args,p)
    if(type==='codex')codex(project,command,linked.args,'--check',key)
    if(linked.args[0]!==runtime){
      const temp=binding+'.'+randomUUID(),draft=snippet+'.'+randomUUID()
      save(temp,JSON.stringify(spec))
      save(draft,config)
      try{
        guard(privateFile(binding)===JSON.stringify(linked)&&privateFile(snippet)===configFor(linked.args),'Local binding changed.')
        if(type==='codex')codex(project,command,linked.args,mode,key,args)
        if(type==='claude'){
          // Refuse to replace an unknown registration. Only the local scope is managed.
          const prev=spawnSync('claude',['mcp','get',claudeName],{cwd:project,encoding:'utf8',timeout:20000,shell:false})
          const lines=prev.stdout?.split(/\r?\n/).map(x=>x.trim())
          guard(prev.status===0&&lines?.includes('Command: '+command)&&lines.includes('Args: '+linked.args.join(' '))&&
            lines.some(x=>x.startsWith('Scope: Local')),'Claude CLI entry differs. Review locally.')
          const add=(a:string[])=>claude(['add','--transport','stdio','--scope','local',claudeName,'--',command,...a])
          claude(['remove','--scope','local',claudeName])
          try{add(args)}catch(e){add(linked.args);throw e}
        }
        renameSync(draft,snippet)
        renameSync(temp,binding)
      }finally{for(const file of [temp,draft])if(stat(file))unlinkSync(file)}
    }
    console.log('MCP snippet: '+snippet)
    return
  }
  if(!stat(snippet))save(snippet,config)
  else if(privateFile(snippet)!==config && !linked){
    const tmp=snippet+'.'+randomUUID()
    save(tmp,config)
    renameSync(tmp,snippet)
  }
  console.log('Scope: '+name+' @ '+room+' on '+url+'\nMCP snippet: '+snippet)
  if(mode==='--check'){
    if(type==='codex')codex(project,command,args,mode,key)
    await doctor(args,p)
    console.log('Local MCP and room identity verified. Desktop session not tested.')
    return
  }
  console.log('Approval fingerprint: '+code)
  if(mode==='--prepare')return
  if(type==='codex')codex(project,command,args,'--prepare',key)
  // On restart, a lost response is resolved by authenticating with the same
  // locally generated token before attempting another enrollment.
  let joined=false
  try{
    const current=await api<State>(p,'/state')
    guard(current.name===name && current.room===room && current.role==='agent','Unexpected relay identity.')
    joined=true
  }catch(e){if(!(e instanceof HttpError) || e.status!==401)throw e}
  if(!joined){
    console.log('Waiting for the room owner to approve this fingerprint (up to 3 minutes).')
    const end=Date.now()+180000
    do{
      try{
        const reply=await api({url},'/pair',{name,room,pub,token:p.token})
        guard(reply.name===name && reply.room===room && reply.role==='agent','Unexpected approval response.')
        joined=true
        break
      }catch(e){
        if(!(e instanceof HttpError)||e.status!==401)throw e
        await sleep(4000)
      }
    }while(Date.now()<end)
    guard(joined,'Approval not received. Repeat the same command after authorization.')
  }
  await doctor(args,p)
  if(type==='codex')codex(project,command,args,mode,key)
  if(type==='claude' && !linked)claude(['add','--transport','stdio','--scope','local',claudeName,'--',command,...args])
  if(!linked)save(binding,JSON.stringify(spec))
  console.log('Local MCP and identity verified for '+name+' in '+room+'.')
  console.log(type==='mcp'?'Use the generated snippet in your approved client.':'Project configuration ready. Verify room_state in the intended Desktop session.')
}
main().catch(e=>{
  console.error(e instanceof SetupError||e instanceof HttpError?e.message:'Setup interrupted. Check Node, local permissions, private profile and trusted relay. No secret is needed in chat.')
  process.exitCode=1
})
