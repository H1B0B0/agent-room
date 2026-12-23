import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
export function clones(dir) {
  const env={PATH:process.env.PATH,HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8',stdio:'pipe'}).trim()
  const origin=join(dir,'upstream.git'),left=join(dir,'left'),right=join(dir,'right')
  git(dir,'init','--bare','--initial-branch=main',origin)
  git(dir,'clone',origin,left)
  function commit(value) {
    writeFileSync(join(left,'fixture.txt'),value)
    git(left,'add','fixture.txt')
    git(left,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-m',value)
    return git(left,'rev-parse','HEAD')
  }
  function push(){git(left,'push','origin','main')}
  const base=commit('baseline');push()
  git(dir,'clone','--no-local',origin,right)
  const sha=commit('candidate')
  return {git,base,sha,left,right,push,commit}
}
export const details=(sha,owner=null)=>({sha,ref:'refs/heads/main',done:'updated fixture',changes:'clean',
  tested:'fixture only',remaining:'hardware',test_owner:owner,next:'review fixture',blockers:'no bench'})
