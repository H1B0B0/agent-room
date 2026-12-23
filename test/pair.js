import {mkdirSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,delimiter} from 'node:path'
import {LocalStreams,until,config,client,run} from './duo-fixture.js'
import {api} from '../client.ts'

// Real installer and private stdio connector on each side. The Claude CLI
// registration is a no-op in a disposable directory. There is no model.
export async function pair(t,first=run,second=run){
  const dir=mkdtempSync(join(tmpdir(),'duo-preview-'))
  mkdirSync(join(dir,'bin'))
  const fake=join(dir,'bin','claude')
  writeFileSync(fake,'#!/bin/sh\nexit 0\n',{mode:0o700})
  const side=(clientName,start)=>{
    const base=join(dir,clientName,'private'),project=join(dir,clientName,'project'),lines=[]
    mkdirSync(project,{recursive:true})
    return {base,project,lines,go:async(...args)=>{
      const old=process.env.PATH
      try{
        process.env.PATH=join(dir,'bin')+delimiter+old
        return await start(args,{base,DHT:LocalStreams,log:line=>lines.push(line)})
      }finally{process.env.PATH=old}
    }}
  }
  const a=side('codex',first),b=side('claude',second)
  let left,right
  t.after(async()=>{await right?.close();await left?.close();rmSync(dir,{recursive:true,force:true})})
  left=await a.go('create','codex',a.project)
  right=await b.go('join',left.host,'claude',b.project)
  await until(()=>b.lines.some(line=>line.startsWith('Code à confirmer')))
  const code=b.lines.join(' ').match(/confirmer .*?· ([a-f0-9]{16})/)[1]
  await a.go('allow',code)
  const l=config(left),r=config(right)
  const online=async p=>(await api(p,'/state')).members.every(m=>m.online)
  await until(async()=>await online(l)&&await online(r))
  return {a,b,left,right,l,r,code,A:await client(t,left),B:await client(t,right)}
}
