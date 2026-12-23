import {spawnSync} from 'node:child_process'
import {profile} from './client.mjs'
import {watch,pointer} from './notify.mjs'
const [opt,id]=process.argv.slice(2)
if(opt!=='--one-neutral-notice'|| !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id||'')) {
  console.error('Opt-in only: --one-neutral-notice <isolated test thread UUID>')
  process.exit(2)
}
const control=new AbortController()
process.once('SIGINT',()=>control.abort())
try{
  await watch(profile(),control.signal,()=>{
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('AGENT_ROOM_')))
    const result=spawnSync('codex',['queue','--thread',id,'--message',pointer],
      {env,timeout:15000,stdio:['ignore','ignore','pipe'],shell:false})
    if(result.status!==0 || result.stderr?.length) throw Error()
    console.error('Queue returned. Session delivery and reading are unverified.')
  })
} catch {console.error('Queue outcome uncertain. Inspect the test session before retrying.');process.exitCode=1}
