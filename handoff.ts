// Run locally, by the recipient, outside the MCP surface. Only the exact
// validated object ID enters git. origin is chosen by the local repository.
import type {State} from './types.ts'
import {sign} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {profile,privateFile,action,api} from './client.ts'
import {assertion} from './assertion.ts'

const [approval,path,repo,ticket,request,sha]=process.argv.slice(2)
function fail(reason:string):never {throw Object.assign(Error(reason),{display:true})}
try {
  if(approval!=='--accept' || !repo || !/^[1-9]\d*$/.test(request||'') ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha||''))
    fail('Usage: node handoff.ts --accept PROFILE TRUSTED_CLONE TICKET REQUEST_ID FULL_SHA')
  const p=profile(path),state=await api<State>(p,'/state')
  const j=state.jobs.find(j=>j.ticket===ticket), r=j?.requests.find(r=>r.id===Number(request))
  if(!j || !r || r.kind!=='handoff' || r.to!==state.name || r.git?.sha!==sha)
    fail('No matching offer for this recipient and exact commit.')
  if(r.status==='transferred') {
    console.log('Acceptance already recorded. Check room_state for the current owner.')
    process.exit(0)
  }
  if(state.paused || r.status!=='pending' || r.deadline<=Date.now())fail('Offer unavailable.')
  const cwd=resolve(repo)
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_') && !k.startsWith('AGENT_ROOM_')))
  env.GIT_NO_REPLACE_OBJECTS='1'
  env.GIT_TERMINAL_PROMPT='0'
  env.GIT_NO_LAZY_FETCH='1'
  const git=(...args:string[])=>execFileSync('git',['-c','core.hooksPath='+ (process.platform==='win32'?'NUL':'/dev/null'),
    '-c','protocol.ext.allow=never',...args],{cwd,env,timeout:60000,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  if(git('rev-parse','--is-inside-work-tree')!=='true' || git('rev-parse','--show-toplevel')!==cwd)
    fail('Choose the top level of a trusted clone.')
  if(!git('remote','get-url','origin'))fail('Configure your own origin first.')
  // No checkout, reset, merge, URL from the proposal, or submodule action.
  git('fetch','--no-tags','--no-recurse-submodules','--no-auto-maintenance','origin')
  const heads=readFileSync(resolve(cwd,git('rev-parse','--git-path','FETCH_HEAD')),'utf8')
    .split('\n').map(l=>l.split('\t')[0]).filter(v=>/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v))
  if(git('cat-file','-t',sha)!=='commit')fail('Exact object is not a commit.')
  if(!heads.some(head=>{
    try{git('merge-base','--is-ancestor',sha,head);return true}catch{return false}
  }))fail('Exact commit not reachable from freshly fetched origin branches.')
  const signature=sign(null,assertion(state.room,j,r),privateFile(path+'.owner')).toString('base64url')
  const result=await action(p,'transfer',{ticket,request:r.id,rev:j.rev,signature,nonce:'git-'+r.id+'-'+j.rev+'-'+sha})
  console.log('Acceptance recorded at event',result.id,'for',sha,'(no checkout, tests or deployment).')
} catch(err) {
  const e=err as {display?:boolean,status?:number,message:string}
  console.error(e.display?e.message:e.status&&e.message.startsWith('Relay HTTP ')?e.message:'Could not verify or confirm acceptance. Check access, commit availability and room_state before trying again.')
  process.exitCode=1
}
