import assert from 'node:assert/strict'
import {test} from 'node:test'
import {EventEmitter,once} from 'node:events'
import {registerHooks} from 'node:module'
import {PassThrough} from 'node:stream'
import {execFileSync as run} from 'node:child_process'
import {existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,realpathSync as real,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {winCheck,winCheckAsync,winCreate} from './windows.ts'

const native=process.platform==='win32'
const rejected=/Private Windows profile required/
const invalid=[
  'relative','C:relative','C:\\','C:/mixed/path','C:\\a\\..\\b','C:\\x\\.\\y','C:\\e\\\\f',
  '\\\\host\\share\\dir','\\\\?\\C:\\data','\\\\.\\NUL','C:\\test:stream','C:\\file.','C:\\end ',
  'C:\\nul.txt','C:\\COM¹','C:\\AUX','C:\\CONOUT$','C:\\PROGRA~1','C:\\bad\nvalue','C:\\x\u202E'
]

test('Windows checks never fall back to POSIX permissions',{skip:native},async()=>{
  assert.throws(()=>winCreate('C:\\Profiles\\Example'),rejected)
  assert.throws(()=>winCheck('C:\\Profiles\\Example'),rejected)
  await assert.rejects(winCheckAsync('C:\\Profiles\\Example'),rejected)
})

// The isolated module instance below receives synthetic OS and subprocess
// bindings. No OS change, process launch, ACL change or remote connection.
const root='C:\\Profiles\\Léa $(not-a-command)'
const nested=root+'\\service-updates',file=nested+'\\item.json'
const packets:string[][]=[]
const workers:EventEmitter[]=[]
let links=1,answer='OK',terminated=0,missing=false
export const fakeProcess=Object.assign(new EventEmitter(),{platform:'win32',env:{SystemRoot:'C:\\Windows'}})
export function lstatSync(path:string){
  return {isDirectory:()=>path!==file,isSymbolicLink:()=>false,isFile:()=>path===file,nlink:links}
}
export const realpathSync={native:(p:string)=>p}
function observe(line:string){
  const [op,...fields]=line.trimEnd().split('|')
  packets.push([op,...fields.map(s=>Buffer.from(s,'base64').toString())])
  return answer+'\r\n'
}
function command(exe:string,args:string[]){
  assert.equal(exe,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  assert.deepEqual(args.slice(0,-1),['-NoLogo','-NonInteractive','-NoProfile','-Command'])
  assert(!args.at(-1)!.includes(root))
  assert(!/Invoke-Expression|ExecutionPolicy|Start-Process|Set-Acl/i.test(args.at(-1)!))
}
export function execFileSync(exe:string,args:string[],options:{input:string}){
  command(exe,args)
  return observe(options.input)
}
function pipe(){
  return Object.assign(new PassThrough(),{ref(){},unref(){}})
}
export function spawn(exe:string,args:string[]){
  command(exe,args)
  const events=new EventEmitter()
  const child=Object.assign(events,{
    stdin:pipe(),stdout:pipe(),unref(){},kill(){terminated++;events.emit('exit')}
  })
  if(missing){
    queueMicrotask(()=>child.emit('error',new Error('spawn failed')))
    return Object.assign(child,{stdin:null,stdout:null})
  }
  child.stdin.on('data',chunk=>queueMicrotask(()=>child.stdout.write(observe(chunk.toString()))))
  workers.push(child)
  return child
}

test('simulated Windows IPC · canonical path gate, fresh decisions, serial checks and worker cleanup',
  {skip:native,timeout:10000},async()=>{
    const url=new URL('./windows.ts?simulation',import.meta.url).href
    const hooks=registerHooks({
      resolve(specifier,context,next){
        if(context.parentURL===url&&['node:fs','node:child_process','test:system'].includes(specifier))
          return {url:import.meta.url,shortCircuit:true}
        return next(specifier,context)
      },
      load(id,context,next){
        if(id!==url)return next(id,context)
        const source=readFileSync(new URL(url),'utf8')
        return {format:'module-typescript',source:"import {fakeProcess as process} from 'test:system'\n"+source,shortCircuit:true}
      }
    })
    let api:typeof import('./windows.ts')
    try{api=await import(url)}finally{hooks.deregister()}
    for(const path of invalid)assert.throws(()=>api.winCreate(path),rejected)
    assert.throws(()=>api.winCheck(root,[root+'-elsewhere\\file']),rejected)
    await assert.rejects(api.winCheckAsync(root,['D:\\different']),rejected)
    assert.equal(packets.length,0)
    api.winCreate(root)
    api.winCheck(root,[nested,file])
    assert.deepEqual(packets,[['C',root],['S',root,nested,file]])
    links=2
    assert.throws(()=>api.winCheck(root,[file]),rejected)
    links=1
    await Promise.all([api.winCheckAsync(root,[nested,file]),api.winCheckAsync(root)])
    answer='NO'
    await assert.rejects(api.winCheckAsync(root,[nested,file]),rejected)
    assert.deepEqual(packets.slice(-3),[['V',root,nested,file],['V',root],['V',root,nested,file]])
    assert.equal(workers.length,1)
    answer='invalid'
    await assert.rejects(api.winCheckAsync(root),rejected)
    assert.equal(terminated,1)
    answer='OK'
    await api.winCheckAsync(root)
    assert.equal(workers.length,2)
    const keepAlive=setTimeout(()=>{},6000)
    try{await once(workers[1],'exit')}finally{clearTimeout(keepAlive)}
    assert.equal(terminated,2)
    missing=true
    await assert.rejects(api.winCheckAsync(root),rejected)
    assert.equal(fakeProcess.listenerCount('exit'),0)
    missing=false
    await api.winCheckAsync(root)
    fakeProcess.emit('exit')
    assert.equal(terminated,4)
    assert.equal(fakeProcess.listenerCount('exit'),0)
  })

// Negative tests change only ACLs of freshly-created empty disposable objects.
function widen(path:string){
  const script=String.raw`
$ErrorActionPreference='Stop'
$p=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))
$everyone=[Security.Principal.SecurityIdentifier]::new('S-1-1-0')
$rule=[Security.AccessControl.FileSystemAccessRule]::new($everyone,'Read','Allow')
if ([IO.Directory]::Exists($p)) {
  $a=[IO.Directory]::GetAccessControl($p)
  $a.AddAccessRule($rule)
  [IO.Directory]::SetAccessControl($p,$a)
} else {
  $a=[IO.File]::GetAccessControl($p)
  $a.AddAccessRule($rule)
  [IO.File]::SetAccessControl($p,$a)
}`
  run(join(process.env.SystemRoot!,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoLogo','-NonInteractive','-NoProfile','-Command',script],{
      windowsHide:true,input:Buffer.from(path).toString('base64')+'\n',timeout:15000
    })
}

test('native NTFS · private root, inheritance, existing destination, hard links, junction and widened ACLs',
  {skip:!native,timeout:120000},async t=>{
    const base=real.native(mkdtempSync(join(tmpdir(),'private-acl-')))
    t.after(()=>rmSync(base,{force:true,recursive:true}))
    const dir=join(base,'Atelier Équipe'),folder=join(dir,'service-updates')
    const item=join(folder,'empty.json'),alias=join(dir,'other')
    winCreate(dir)
    assert.throws(()=>winCreate(dir),rejected)
    mkdirSync(folder)
    writeFileSync(item,'',{flag:'wx'})
    winCheck(dir,[folder,item])
    await winCheckAsync(dir,[folder,item])
    assert.throws(()=>winCheck(dir,[join(base,'missing')]),rejected)
    linkSync(item,alias)
    await assert.rejects(winCheckAsync(dir,[item]),rejected)
    unlinkSync(alias)
    symlinkSync(folder,alias,'junction')
    await assert.rejects(winCheckAsync(dir,[join(alias,'empty.json')]),rejected)
    assert.throws(()=>winCreate(join(alias,'must-not-exist')),rejected)
    assert(!existsSync(join(folder,'must-not-exist')))
    await winCheckAsync(dir,[item])
    widen(item)
    await assert.rejects(winCheckAsync(dir,[item]),rejected)
    winCheck(dir,[folder])
    widen(folder)
    await assert.rejects(winCheckAsync(dir,[folder]),rejected)
    winCheck(dir)
    widen(dir)
    assert.throws(()=>winCheck(dir),rejected)
  })
