// Disposable one-computer lab. Does not read or edit any Desktop configuration.
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,writeFileSync,existsSync,unlinkSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {openDB,dir} from './store.ts'

const root=fileURLToPath(new URL('.',import.meta.url))
const port=Number(process.env.PORT??8787)
if(!Number.isInteger(port)||port<1||port>65535)throw Error('Choose a fixed local PORT')
const home=resolve(dir,'local-lab-'+port)
const env={...process.env,HOST:'127.0.0.1',PORT:String(port),ROOM_DIR:resolve(dir),AGENT_ROOM_HOME:home}
const url='http://127.0.0.1:'+port
const server=spawn(process.execPath,['server.ts'],{env,cwd:root,stdio:['ignore','pipe','inherit']})
for(const sig of ['SIGINT','SIGTERM'] as const)process.on(sig,()=>server.kill(sig))
try {
  const started=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>null)])
  if(!started)throw Error('port')
  mkdirSync(home,{recursive:true,mode:0o700})
  const s=openDB()
  const room='sandbox/lab-'+port
  for(const [name,type,caps] of [['Pilot','human',[]],['Aster','codex',[]],['Iris','claude',['simulation']]] as [string,string,string[]][]){
    const path=join(home,name+'.json')
    if(existsSync(path)){
      if(!s.member(room,name))throw Error('profile')
      continue
    }
    const invite=join(home,name+'.private')
    const code=s.invite(room,name,type==='human'?'human':'agent',caps)
    writeFileSync(invite,code,{flag:'wx',mode:0o600})
    const snippet=execFileSync(process.execPath,['join.ts',type,url,invite,name],{cwd:root,env,encoding:'utf8',stdio:'pipe'})
    unlinkSync(invite)
    if(type!=='human')writeFileSync(join(home,type+'.txt'),snippet,{mode:0o600,flag:'wx'})
  }
  s.db.close()
  console.log('Local lab ready · '+url+'\nHuman profile: '+join(home,'Pilot.json')+'\nMCP snippets: '+join(home,'codex.txt')+' and '+join(home,'claude.txt')+'\nLocal test only. Do not copy profiles to teammates. Ctrl+C to stop.')
  const [code,signal]=await once(server,'exit')
  if(!signal && code)process.exitCode=code
}catch{
  server.kill()
  console.error('Could not start this local lab. Check Node 24, port and private folder. Use a fresh ROOM_DIR after interrupted setup.')
  process.exitCode=1
}
