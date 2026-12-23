import {execFileSync} from 'node:child_process'
import {readFileSync,readdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {room,assert} from './env.mjs'

export function enroll(c,type,name,role='agent',caps='') {
  const env={...c.env,AGENT_ROOM_HOME:c.dir}
  const run=args=>execFileSync(process.execPath,args,{env,encoding:'utf8',stdio:['ignore','pipe','pipe']})
  const notice=run(['admin.mjs','invite',room,name,role,caps])
  const file=join(c.dir,readdirSync(c.dir).find(file=>file.startsWith(name+'-')))
  const snippet=run(['join.mjs',type,c.url,file,name])
  const path=join(c.dir,name+'.json'), p=JSON.parse(readFileSync(path))
  assert.ok(!snippet.includes(p.token) && !notice.includes(readFileSync(file,'utf8').trim()))
  if(process.platform!=='win32')assert.equal(statSync(path).mode&0o077,0)
  return {path,p,snippet,env}
}
