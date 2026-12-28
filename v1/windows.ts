// The private root gets its DACL at creation. No repair, inheritance reset,
// permission prompt or executable selection based on profile data.
import {execFileSync,spawn} from 'node:child_process'
import {lstatSync,realpathSync} from 'node:fs'
import {win32} from 'node:path'
import type {Socket} from 'node:net'

const denied=()=>Error('Private Windows profile required on local NTFS. Check the owner, ACL and paths.')
function check(ok:unknown):asserts ok {if(!ok)throw denied()}
const drive=/^[A-Za-z]:\\/
const devices=/^(?:aux|prn|con|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])(?: *\.|$)/i
function pathParts(path:string){
  check(typeof path==='string'&&path.length<=240&&drive.test(path))
  const parts=path.slice(3).split('\\')
  for(const part of parts){
    check(part&&part.trim()===part&&!part.endsWith('.')&&!devices.test(part)&&
      !/[<>:"/|?*\p{Cc}\p{Cf}\p{Cs}]|~\d/u.test(part))
  }
  return parts
}
function prepare(dir:string,files:string[],create=false){
  pathParts(dir)
  check(Array.isArray(files)&&files.length<=256)
  for(const f of files){
    pathParts(f)
    check(f.startsWith(dir+'\\'))
  }
  const paths=[dir,...new Set(files)]
  const line=[create?'C':'V',...paths.map(p=>Buffer.from(p,'utf8').toString('base64'))].join('|')+'\n'
  check(process.platform==='win32'&&line.length<=128*1024)
  return {paths,line}
}

// PowerShell 5.1 / .NET Framework. Static script, ASCII framing, no command,
// module, path or expression is loaded from stdin. Every request walks the
// entire chain again, even when the process stays warm.
const script=String.raw`
$ErrorActionPreference='Stop'
$PSModuleAutoLoadingPreference='None'
if ($PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -ne 1) { exit 2 }
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$sid=$identity.User.Value
if (!$sid -or $sid -in @('S-1-5-18','S-1-5-19','S-1-5-20')) { exit 2 }
function Assert-PrivateNode([string]$path,[bool]$folder,[bool]$root) {
  if ($folder) { $acl=[IO.Directory]::GetAccessControl($path) }
  else { $acl=[IO.File]::GetAccessControl($path) }
  $raw=[Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(),0)
  if ($raw.Owner.Value -cne $sid) { throw 'owner' }
  if ($raw.DiscretionaryAcl.Count -ne 1) { throw 'entries' }
  $ace=$raw.DiscretionaryAcl[0]
  $flags=0
  if ($folder) { $flags=3 }
  if ($root -and !$acl.AreAccessRulesProtected) { throw 'inheritance' }
  if ([int]$ace.AceType -ne 0 -or $ace.SecurityIdentifier.Value -cne $sid) { throw 'principal' }
  if ($ace.AccessMask -ne 2032127) { throw 'mask' }
  # A child can have an explicit or inherited identical owner-only ACE.
  # Never accept propagation restrictions, extra grants or an inherited root.
  $actual=[int]$ace.AceFlags
  if ($actual -ne $flags -and ($root -or $actual -ne ($flags+16))) { throw 'flags' }
}
function Assert-PlainNode([string]$path,[bool]$mustBeFolder) {
  $attr=[int][IO.File]::GetAttributes($path)
  if (($attr -band 1024) -or ($mustBeFolder -and !($attr -band 16))) { throw 'type' }
  return [bool]($attr -band 16)
}
function Assert-LocalPath([string]$dir,[bool]$create) {
  $root=[IO.Path]::GetPathRoot($dir)
  $drive=[IO.DriveInfo]::new($root)
  if ($drive.DriveType -ne [IO.DriveType]::Fixed -or $drive.DriveFormat -cne 'NTFS') { throw 'volume' }
  $null=Assert-PlainNode $root $true
  $parent=$root
  $parts=$dir.Substring(3).Split([char]92)
  for ($i=0; $i -lt ($parts.Length-1); $i++) {
    $parent=[IO.Path]::Combine($parent,$parts[$i])
    $null=Assert-PlainNode $parent $true
  }
  if ($create) {
    $acl=[Security.AccessControl.DirectorySecurity]::new()
    $acl.SetSecurityDescriptorSddlForm('O:'+$sid+'D:PAI(A;OICI;FA;;;'+$sid+')')
    $stage=[IO.Path]::Combine($parent,'.room-'+[Guid]::NewGuid().ToString('N'))
    $null=[IO.Directory]::CreateDirectory($stage,$acl)
    try {
      $null=Assert-PlainNode $stage $true
      Assert-PrivateNode $stage $true $true
      [IO.Directory]::Move($stage,$dir)
    } catch {
      [IO.Directory]::Delete($stage,$false)
      throw
    }
  }
  $null=Assert-PlainNode $dir $true
  Assert-PrivateNode $dir $true $true
}
function Read-LocalName([string]$encoded) {
  return [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
}
while ($null -ne ($line=[Console]::In.ReadLine())) {
  try {
    $items=$line.Split([char]124)
    if ($items.Length -lt 2 -or $items[0] -cnotin @('C','V','S')) { throw 'packet' }
    if ($identity.Owner.Value -cne $sid) { throw 'token-owner' }
    $dir=Read-LocalName $items[1]
    Assert-LocalPath $dir ($items[0] -ceq 'C')
    for ($i=2;$i -lt $items.Length;$i++) {
      $file=Read-LocalName $items[$i]
      if (!$file.StartsWith($dir+[char]92,[StringComparison]::Ordinal)) { throw 'outside' }
      $parts=$file.Substring($dir.Length+1).Split([char]92)
      $path=$dir
      for ($j=0;$j -lt $parts.Length;$j++) {
        $path=[IO.Path]::Combine($path,$parts[$j])
        $folder=Assert-PlainNode $path ($j -lt ($parts.Length-1))
        Assert-PrivateNode $path $folder $false
      }
    }
    [Console]::Out.WriteLine('OK')
  } catch {
    $reason=$_.Exception.Message
    if ($reason -cnotin @('token-owner','owner','inheritance','entries','mask','principal','flags','outside','volume','type','packet')) { $reason='system' }
    if ($items[0] -cne 'V') { [Console]::Out.WriteLine('NO '+$reason) }
    else { [Console]::Out.WriteLine('NO') }
  }
  [Console]::Out.Flush()
}
`

function system(){
  const root=process.env.SystemRoot
  check(root&&/^[A-Za-z]:\\Windows$/i.test(root))
  const cwd=win32.join(root,'System32')
  const exe=win32.join(cwd,'WindowsPowerShell','v1.0','powershell.exe')
  const args=['-NoLogo','-NonInteractive','-NoProfile','-Command',script]
  return {exe,args,options:{windowsHide:true,cwd,env:{SystemRoot:root,WINDIR:root,Path:cwd}}}
}

// File attributes alone cannot identify a second hard link. Require the
// actual NTFS spelling as well, to reject aliases of an otherwise valid path.
function verify(paths:string[]){
  for(const [i,path] of paths.entries()){
    const st=lstatSync(path)
    check(!st.isSymbolicLink()&&(st.isDirectory()||i>0&&st.isFile()&&st.nlink===1))
    const actual=realpathSync.native(path)
    check(actual[0].toUpperCase()===path[0].toUpperCase()&&actual.slice(1)===path.slice(1))
  }
}
function once(dir:string,files:string[],create:boolean){
  let failure='system'
  try{
    const {line,paths}=prepare(dir,files,create)
    const {exe,args,options}=system()
    const reply=execFileSync(exe,args,{...options,timeout:15000,maxBuffer:256,
      input:create?line:'S'+line.slice(1),encoding:'utf8',stdio:['pipe','pipe','ignore']})
    failure=/^NO (token-owner|owner|inheritance|entries|mask|principal|flags|outside|volume|type|packet)\r?\n$/.exec(reply)?.[1]??'system'
    check(/^OK\r?\n$/.test(reply))
    failure='path'
    verify(paths)
  }catch{throw Error(denied().message+' ['+failure+']')}
}
export function winCreate(dir:string):void {once(dir,[],true)}
export function winCheck(dir:string,files:string[]=[]):void {once(dir,files,false)}

function start(){
  const {exe,args,options}=system()
  const ps=spawn(exe,args,{...options,stdio:['pipe','pipe','ignore']})
  // The worker has no independent handles. EOF closes its loop if the parent
  // dies. Unref idle pipes so an otherwise finished client exits immediately.
  const input=ps.stdin as Socket,output=ps.stdout as Socket
  let waiting:((ok:boolean)=>void)|undefined,timer:NodeJS.Timeout|undefined
  let stopped=false,buffer=''
  function close(){
    if(stopped)return
    stopped=true
    worker=undefined
    clearTimeout(timer)
    process.off('exit',close)
    input?.destroy()
    output?.destroy()
    try{
      if(ps.exitCode==null&&ps.signalCode==null)ps.kill()
    }catch{/* A closed parent pipe also ends the script. */}
    waiting?.(false)
  }
  process.once('exit',close)
  ps.once('error',close)
  ps.once('exit',close)
  if(!input||!output){close();throw denied()}
  ps.unref()
  input.on('error',close)
  output.on('error',close)
  output.on('data',(chunk:Buffer)=>{
    buffer+=chunk.toString('utf8')
    if(!waiting||buffer.length>4)return close()
    if(!buffer.endsWith('\n'))return
    if(!/^(?:OK|NO)\r?\n$/.test(buffer))return close()
    clearTimeout(timer)
    const finish=waiting
    waiting=undefined
    const ok=buffer.startsWith('OK')
    buffer=''
    input.unref()
    output.unref()
    timer=setTimeout(close,3000)
    timer.unref()
    finish(ok)
  })
  return (line:string)=>new Promise<boolean>(resolve=>{
    check(!waiting&&!stopped)
    waiting=resolve
    clearTimeout(timer)
    timer=setTimeout(close,15000)
    input.ref()
    output.ref()
    input.write(line)
  })
}
let worker:ReturnType<typeof start>|undefined
let tail=Promise.resolve(),requests=0
export async function winCheckAsync(dir:string,files:string[]=[]):Promise<void>{
  const {line,paths}=prepare(dir,files)
  check(requests<64)
  requests++
  const run=tail.then(async()=>{
    try{
      worker??=start()
      check(await worker(line))
      verify(paths)
    }catch{throw denied()}
  })
  tail=run.catch(()=>{})
  try{await run}finally{requests--}
}
