import {spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {isAbsolute} from 'node:path'
import {profile,api} from './client.ts'
import {watch,watchDuo,pointer} from './notify.ts'

const [opt,id,bin,...extra]=process.argv.slice(2)
const duo=opt==='--duo-test-once'
if((duo?(!bin||!isAbsolute(bin)):opt!=='--one-neutral-notice'||!!bin)||extra.length||
  !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id||'')){
  console.error('Test only: --one-neutral-notice UUID (hosted) or --duo-test-once UUID ABSOLUTE_CODEX_PATH')
  process.exit(2)
}
const control=new AbortController()
process.once('SIGINT',()=>control.abort())
try{
  const local=profile()
  if(duo!==local.room.startsWith('duo/'))throw Error()
  const send=()=>{
    // Only local constants, owner-selected targets and a locally generated ID.
    // No remote input, --resume, terminal interaction or fallback invocation.
    const msg=duo?pointer+' Check the local Agent Room inbox. Notice '+randomUUID():pointer
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('AGENT_ROOM_')&&!k.startsWith('CLAUDE_CODE_MESSAGING_')))
    const result=spawnSync(duo?bin:'codex',['queue','--thread',id,'--message',msg],
      {env,timeout:15000,stdio:['ignore','ignore','pipe'],shell:false})
    if(result.status!==0 || result.stderr?.length) throw Error()
    console.error('Queue returned. Session delivery and reading are unverified.')
  }
  if(duo){
    const state=await api(local,'/state')
    if(state.mode!=='peer'||state.name!==local.name||state.room!==local.room||typeof state.version!=='number')throw Error()
    console.error('Armed for one new question or request for up to five minutes. May consume a turn.')
    const end=setTimeout(()=>control.abort(),300000)
    try{await watchDuo(local,control.signal,send,1,state.version)}
    finally{clearTimeout(end)}
  }else await watch(local,control.signal,send)
}catch{console.error('No confirmed delivery. Inspect the test session before retrying.');process.exitCode=1}
