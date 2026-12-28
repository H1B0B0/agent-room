// Local owner CLI. No MCP tool, network input, shell, password or privileged unit.
import {spawnSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {lstatSync,mkdirSync,readFileSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs'
import {userInfo} from 'node:os'
import {isDeepStrictEqual} from 'node:util'
import {isAbsolute,join,posix,resolve,win32} from 'node:path'
import {check,localIdentity} from './profile.ts'

const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const entry=join(import.meta.dirname,'cli.ts')
const sidPattern=/^S-1-5-21-(?:\d+-){3}\d+$|^S-1-12-1-(?:\d+-){3}\d+$/
type Binding={identity:string,sid?:string}
type Reply={code:number,out:string}
export type NativeHost={
  os:string,home:string,uid:number,node:string,cli:string,systemRoot?:string,
  call:(executable:string,args:string[])=>Reply
}

function pathOK(s:string,windows:boolean){
  // Keep the accepted set safe across XML, Windows argv and systemd's
  // environment/specifier expansion. Never concatenate into a shell command.
  if(windows)return /^[A-Za-z]:\\[\p{L}\p{M}\p{N} _.()\\-]+$/u.test(s)
    && win32.normalize(s)===s && !s.endsWith('\\') && !/[. ](?:\\|$)/.test(s)
  return /^\/[\p{L}\p{M}\p{N} _.()\/-]+$/u.test(s)&&posix.resolve(s)===s
}
const quote=(s:string)=>s.includes(' ')?'"'+s+'"':s
export function service(os:string,dir:string,node=process.execPath,cli=entry,binding?:Binding){
  const windows=os==='win32'
  check([node,cli,dir].every(s=>pathOK(s,windows)))
  if(binding)check(/^[a-f0-9]{64}$/.test(binding.identity))
  const args=[node,cli,'run',dir,...(binding?['--identity',binding.identity]:[])]
  const label='org.agentroom.v1.'+sha(windows?binding?.sid+'|'+dir.toLowerCase():dir).slice(0,16)
  if(os==='linux')return {label,file:label+'.service',body:`[Unit]
Description=Agent Room private peer

[Service]
Type=simple
ExecStart=${args.map(quote).join(' ')}
UMask=0077
Restart=on-failure
RestartSec=15
NoNewPrivileges=true

[Install]
WantedBy=default.target
`}
  if(os==='darwin')return {label,file:label+'.plist',body:`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>
${args.map(s=>'<string>'+s+'</string>').join('\n')}
</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>15</integer>
</dict>
</plist>
`}
  check(windows&&binding?.sid&&sidPattern.test(binding.sid))
  const sid=binding.sid
  return {label,file:label+'.xml',body:`<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Agent Room private peer (${label})</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${sid}</UserId></LogonTrigger></Triggers>
  <Principals><Principal id="Owner"><UserId>${sid}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <Hidden>false</Hidden><ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Owner"><Exec><Command>${node}</Command><Arguments>${args.slice(1).map(quote).join(' ')}</Arguments></Exec></Actions>
</Task>
`}
}

function native():NativeHost{
  const user=userInfo()
  if(process.platform==='linux'){
    const config=process.env.XDG_CONFIG_HOME
    check(!config||config===join(user.homedir,'.config'))
  }
  return {os:process.platform,uid:user.uid,home:user.homedir,node:process.execPath,cli:entry,
    systemRoot:process.env.SystemRoot,call(executable,args){
      const r=spawnSync(executable,args,{shell:false,stdio:['ignore','pipe','ignore'],timeout:20000,maxBuffer:512*1024})
      check(!r.error&&r.status!==null)
      const wide=r.stdout[1]===0||r.stdout[0]===255&&r.stdout[1]===254
      return {code:r.status,out:r.stdout.toString(wide?'utf16le':'utf8').trim()}
    }}
}
function success(r:Reply){check(r.code===0);return r.out}
const stat=(path:string)=>lstatSync(path,{throwIfNoEntry:false})
function folder(h:NativeHost,parts:string[],create:boolean){
  let path=h.home
  for(const part of ['',...parts]){
    if(part)path=join(path,part)
    if(part&&create&&!stat(path))mkdirSync(path,{mode:0o700})
    const f=stat(path)
    if(!f&&!create)return
    check(f?.isDirectory()&&f.uid===h.uid&&!(f.mode&0o022))
  }
  return path
}
function exactFile(path:string,expected:string,uid?:number){
  const f=stat(path)
  check(f&&f.isFile()&&f.nlink===1&&f.size===Buffer.byteLength(expected))
  if(uid!==undefined)check(f.uid===uid&&!(f.mode&0o077))
  check(readFileSync(path,'utf8')===expected)
}

type Plan=ReturnType<typeof service>
function unix(h:NativeHost,op:string,plan:Plan){
  const linux=h.os==='linux'
  const {label,file,body}=plan
  const base=folder(h,linux?['.config','systemd','user']:['Library','LaunchAgents'],op==='install')
  if(!base){check(op==='status');return 'No managed file'}
  const path=join(base,file)
  if(!stat(path)&&op==='status')return 'No managed file'
  if(op!=='install')exactFile(path,body,h.uid)
  const systemctl=(...args:string[])=>success(h.call('/usr/bin/systemctl',['--user',...args]))
  const domain='gui/'+h.uid,target=domain+'/'+label
  const launch=(...args:string[])=>h.call('/bin/launchctl',args)
  function loaded(){
    if(linux){
      const output=systemctl('show','--all','--property=FragmentPath,DropInPaths',file)
      const lines=output.split(/\r?\n/)
      check(lines.includes('DropInPaths='))
      if(lines.includes('FragmentPath='))return false
      check(lines.includes('FragmentPath='+path))
    }else{
      const result=launch('print',target)
      if(result.code===113||result.code===3)return false
      check(success(result).split('\n').some(line=>line.trim()==='path = '+path))
    }
    return true
  }
  if(op==='install'){
    check(!stat(path)&&!loaded())
    writeFileSync(path,body,{flag:'wx',mode:0o600,flush:true})
    if(linux){
      systemctl('daemon-reload')
      check(loaded())
      systemctl('enable','--now',file)
    }else success(launch('bootstrap',domain,path))
    return 'Registered. Check room_state for live presence.'
  }
  const registered=loaded()
  if(op==='status')return registered?'Definition loaded. Check room_state for live presence.':'Definition present but not loaded'
  if(op==='start'){
    if(linux){check(registered);systemctl('start',file)}
    else success(registered?launch('kickstart',target):launch('bootstrap',domain,path))
    return 'Start requested'
  }
  if(linux){
    if(registered)systemctl('stop',file)
    if(op==='remove')systemctl('disable',file)
  }else if(registered)success(launch('bootout',target))
  if(op==='stop')return 'Stopped. Login registration retained.'
  exactFile(path,body,h.uid)
  unlinkSync(path)
  if(linux)systemctl('daemon-reload')
  return 'Registration removed'
}

// Recognize a bounded subset of Task Scheduler XML, not arbitrary XML. Compare
// unique element paths and literal values, not serialized whitespace or order.
// Only the namespace and attributes in our template are supported. No DTD,
// comments, processing instructions, qualified tags or external resolution.
function taskFields(xml:string,label:string){
  check(xml.length<=65536&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(xml))
  const root='<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">'
  const doc=xml.trim().replace(/^<\?xml version="1\.0" encoding="UTF-16"\?>/,'').trim()
  const end='</Task>'
  check(doc.startsWith(root)&&doc.endsWith(end))
  const fields=new Map<string,string>(),stack:string[]=[]
  const parts=doc.slice(root.length,-end.length).split(/(<[^<>]*>)/)
  check(parts.length<=1024)
  for(const part of parts){
    if(!part||/^[ \t\r\n]+$/.test(part))continue
    if(part.startsWith('</')){
      check(stack.length&&part==='</'+stack.pop()+'>')
    }else if(part.startsWith('<')){
      const name=/^<([A-Za-z][A-Za-z0-9]*)(?: id="Owner"| Context="Owner")?>$/.exec(part)?.[1]
      check(name&&stack.length<8)
      const expected=name==='Principal'?' id="Owner"':name==='Actions'?' Context="Owner"':''
      check(part==='<'+name+expected+'>')
      stack.push(name)
      const path=stack.join('/')
      check(!fields.has(path))
      fields.set(path,'')
    }else{
      const path=stack.join('/'),value=part.replaceAll('&quot;','"')
      check(fields.get(path)===''&&!/[<>&]/.test(value))
      fields.set(path,value)
    }
  }
  check(!stack.length)
  // Windows can add registration metadata and default settings on import.
  // Never ignore an extra action, trigger, principal or unknown nested node.
  for(const [path,value] of fields){
    if(/^RegistrationInfo\/(Author|Date)$/.test(path))fields.delete(path)
    if(path==='RegistrationInfo/URI'&&value==='\\'+label)fields.delete(path)
    if(/^Settings\/(Enabled|AllowHardTerminate|AllowStartOnDemand)$/.test(path)&&value==='true')fields.delete(path)
    if(/^Settings\/(StartWhenAvailable|RunOnlyIfNetworkAvailable|RunOnlyIfIdle|WakeToRun|UseUnifiedSchedulingEngine)$/.test(path)&&value==='false')fields.delete(path)
    if(path==='Settings/Priority'&&value==='7')fields.delete(path)
    if(/^Settings\/IdleSettings(\/(Duration|WaitTimeout|StopOnIdleEnd|RestartOnIdle))?$/.test(path))fields.delete(path)
  }
  return fields
}

function windows(h:NativeHost,op:string,plan:Plan,dir:string,exe:string){
  // Task Scheduler reserializes imported XML. Pin its read-back, not the
  // template bytes. Never overwrite a task, even if the name already exists.
  const {label,body}=plan
  const invoke=(action:string,...args:string[])=>h.call(exe,[action,'/TN',label,...args])
  const task=(action:string,...args:string[])=>success(invoke(action,...args))
  const receipt=join(dir,label+'.registration')
  const fingerprint=()=>{
    const xml=task('/Query','/XML')
    check(isDeepStrictEqual(taskFields(xml,label),taskFields(body,label)))
    return sha(body)+' '+sha(xml)
  }
  if(op==='install'){
    check(!stat(receipt)&&invoke('/Query','/XML').code!==0)
    const tmp=join(dir,label+'-'+randomUUID()+'.xml')
    writeFileSync(tmp,Buffer.from('\uFEFF'+body,'utf16le'),{flag:'wx',mode:0o600,flush:true})
    try{task('/Create','/XML',tmp)}finally{unlinkSync(tmp)}
    writeFileSync(receipt,fingerprint(),{flag:'wx',mode:0o600,flush:true})
    task('/Run')
    return 'Registered. Check room_state for live presence.'
  }
  if(!stat(receipt)&&op==='status')return 'No managed receipt'
  localIdentity(dir,[receipt])
  const expected=fingerprint()
  exactFile(receipt,expected)
  if(op==='status')return 'Definition registered. Check room_state for live presence.'
  if(op==='start'){task('/Run');return 'Start requested'}
  task('/End')
  if(op==='stop')return 'Stop requested. Login registration retained.'
  check(fingerprint()===expected)
  task('/Delete','/F')
  exactFile(receipt,expected)
  unlinkSync(receipt)
  return 'Registration removed'
}

// The injected manager is for offline tests. No runtime overrides from JSON,
// MCP, the room or CLI flags. The profile is always checked by localIdentity.
export function manage(args:string[],h:NativeHost){
  const [first,second,...flags]=args
  const legacy=args.length===1||args.length===2&&second==='--name'
  const op=legacy?'plan':first, raw=legacy?first:second
  check(raw&&isAbsolute(raw)&&resolve(raw)===raw)
  const mutates=['install','start','stop','remove'].includes(op)
  check(mutates?flags.length===1&&flags[0]==='--approve':(op==='plan'||op==='status')&&!flags.length)
  const identity=localIdentity(raw).id
  check(realpathSync(raw)===raw)
  let sid:string|undefined,exe=''
  const windowsHost=h.os==='win32'
  if(windowsHost){
    check(h.systemRoot&&/^[A-Za-z]:\\Windows$/i.test(h.systemRoot))
    const bin=win32.join(h.systemRoot,'System32')
    exe=win32.join(bin,'schtasks.exe')
    const who=success(h.call(win32.join(bin,'whoami.exe'),['/user','/fo','csv','/nh']))
    sid=who.match(/,"(S-[\d-]+)"$/)?.[1]
    check(sid&&sidPattern.test(sid))
  }else check((h.os==='linux'||h.os==='darwin')&&Number.isInteger(h.uid)&&h.uid>0)
  const dir=windowsHost?win32.resolve(h.systemRoot!,raw):raw
  const plan=service(h.os,dir,h.node,h.cli,{identity,sid})
  if(op==='plan')return legacy&&second==='--name'?plan.file:plan.body
  return windowsHost?windows(h,op,plan,raw,exe):unix(h,op,plan)
}

if(import.meta.main){
  try{console.log(manage(process.argv.slice(2),native()))}
  catch{
    console.error('Agent Room service operation refused or incomplete. Check the profile, user manager and existing registration. See docs/V1-SERVICE.md.')
    process.exitCode=1
  }
}
