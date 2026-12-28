// Local OS boundary for private Agent Room state. No discovery or network access.
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {lstatSync,mkdirSync,readdirSync,realpathSync,existsSync,openSync,constants,
        closeSync,fsyncSync,writeFileSync,renameSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {dirname,join,resolve,relative,sep,isAbsolute} from 'node:path'

export const windows=process.platform==='win32'
const native=()=>createRequire(import.meta.url)('./windows.ts') as typeof import('./windows.ts')
function guard(ok:unknown):asserts ok{if(!ok)throw Error('Private storage verification failed')}
function noAlias(path:string){
  const absolute=resolve(path)
  const real=realpathSync.native(absolute)
  if(process.platform==='darwin'&&/^\/(tmp|var)\//.test(absolute)&&real==='/private'+absolute)return
  guard(real===absolute)
}
function validate(dir:string,files:string[]){
  const root=lstatSync(dir)
  guard(root.isDirectory()&&!root.isSymbolicLink())
  if(!windows){
    noAlias(dir)
    guard(root.uid===process.getuid?.()&&!(root.mode&0o7077))
  }
  for(const file of files){
    const rel=relative(dir,file)
    guard(rel&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))
    const entry=lstatSync(file)
    guard(entry.isDirectory()||(entry.isFile()&&entry.nlink===1))
    if(!windows){
      if(dirname(resolve(file))!==resolve(dir))noAlias(file)
      guard(entry.uid===process.getuid?.()&&!(entry.mode&0o7077))
    }
  }
  // macOS named allow entries can override the POSIX mode bits.
  if(process.platform==='darwin'){
    const acl=execFileSync('/bin/ls',['-lde',resolve(dir),...files.map(f=>resolve(f))],{
      encoding:'utf8',env:{LC_ALL:'C'},stdio:['ignore','pipe','ignore'],timeout:5000})
    guard(!/\ballow\b/m.test(acl.split('\n').filter(line=>/^\s*\d+:/.test(line)).join('\n')))
  }
}
export function storage(dir:string,files:string[]=[]){
  if(windows)return native().winCheck(resolve(dir),files.map(f=>resolve(f)))
  validate(dir,files)
}
export async function storageAsync(dir:string,files:string[]){
  if(windows)return native().winCheckAsync(resolve(dir),files.map(f=>resolve(f)))
  validate(dir,files)
}
export function createPrivate(dir:string){
  if(windows)native().winCreate(resolve(dir))
  else{
    noAlias(dirname(resolve(dir)))
    mkdirSync(dir,{mode:0o700})
    storage(dir)
  }
}
// Reject unknown linked database companions before allowing SQLite to open them.
// Include the actual journal names only while present. Never remove them.
export function databaseFiles(dir:string,name:string){
  if(windows)storage(dir)
  const names=new Set(readdirSync(dir))
  return [name,name+'-wal',name+'-shm',name+'-journal'].filter(n=>names.has(n)).map(n=>join(dir,n))
}
export function syncDirectory(dir:string){
  if(windows)return // Node cannot fsync a directory handle on Windows.
  const fd=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
  try{fsyncSync(fd)}finally{closeSync(fd)}
}
export function replaceJSON(path:string,value:unknown){
  const tmp=path+'.'+randomUUID()
  if(existsSync(path)){
    const entry=lstatSync(path)
    guard(entry.isFile()&&entry.nlink===1)
  }
  writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600,flush:true})
  try{renameSync(tmp,path)}catch(e){unlinkSync(tmp);throw e}
  syncDirectory(dirname(path))
}
export function tlsTool(){
  if(!windows)return process.platform==='darwin'?'/usr/bin/openssl':'openssl'
  // Git for Windows also ships OpenSSL in its per-user distribution.
  const candidates=[process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs','Git'),
    process.env.ProgramFiles&&join(process.env.ProgramFiles,'Git')]
  for(const root of candidates){
    if(!root||!isAbsolute(root))continue
    const exe=join(root,'usr','bin','openssl.exe')
    if(existsSync(exe)&&lstatSync(exe).isFile())return exe
  }
  throw Error('Install Git for Windows for the current user, with bundled OpenSSL')
}
