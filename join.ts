import {generateKeyPairSync} from 'node:crypto'
import {homedir} from 'node:os'
import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve,join} from 'node:path'
import {origin,api,privateFile} from './client.ts'

try {
  process.umask(0o077)
  const [type,url,file,name=type]=process.argv.slice(2)
  if(!['codex','claude','human','mcp'].includes(type)||!/^[a-z0-9_-]{1,48}$/i.test(name)||!file)
    throw Error('usage')
  const folder=resolve(process.env.AGENT_ROOM_HOME||join(homedir(),'.agent-room'))
  mkdirSync(folder,{recursive:true,mode:0o700})
  const path=join(folder,name+'.json'), key=path+'.owner'
  if(existsSync(path)||existsSync(key)) throw Error('exists')
  const base=origin(url),code=privateFile(file).trim()
  const keys=type==='human'?null:generateKeyPairSync('ed25519',{
    privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}})
  const self=await api({url:base},'/join',{code,pub:keys?.publicKey??null})
  const save=(path:string,value:string)=>writeFileSync(path,value,{flag:'wx',mode:0o600})
  save(path,JSON.stringify({...self,url:base},null,2)+'\n')
  if(keys) save(key,keys.privateKey)
  console.error('Joined '+self.room+' as '+self.name+'. Private profile: '+path)
  const connector=fileURLToPath(new URL('./connector.ts',import.meta.url))
  const command=process.execPath, server={command,args:[connector],env:{AGENT_ROOM_CONFIG:path}}
  if(type==='codex') console.log('[mcp_servers.agent_room]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify([connector])+'\n[mcp_servers.agent_room.env]\nAGENT_ROOM_CONFIG = '+JSON.stringify(path))
  else if(type!=='human') console.log(JSON.stringify({mcpServers:{agent_room:server}},null,2))
  else console.log('Open the trusted relay origin in a browser and select the human profile locally.')
} catch(err){
  const e=err as {status?:number,message?:string}
  console.error(e.message==='exists'?'Choose a new profile name.':e.status?'Invitation refused ('+e.status+').':
    'Usage: node join.ts codex|claude|mcp|human https://relay.example invitation.private [profile]. Check origin and file mode (0600). If interrupted, rotate the invitation.')
  process.exitCode=1
}
