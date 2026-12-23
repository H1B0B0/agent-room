export function assertion(room,j,r) {
  return Buffer.from(JSON.stringify(['agent-room-git-v1',room,j.ticket,j.rev,j.owner,r.id,r.to,r.git.sha,r.deadline]))
}
