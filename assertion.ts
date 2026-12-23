import type {Job,WorkRequest} from './types.ts'
export function assertion(room:string,j:Job,r:WorkRequest) {
  if(!r.git) throw Error('missing offer')
  return Buffer.from(JSON.stringify(['agent-room-git-v1',room,j.ticket,j.rev,j.owner,r.id,r.to,r.git.sha,r.deadline]))
}
