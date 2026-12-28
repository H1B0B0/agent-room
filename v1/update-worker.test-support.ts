// Test process only. supervise() sets process.umask(), unavailable in worker_threads.
// All reads go through the parent synthetic publisher, never the network.
import {once} from 'node:events'
import {supervise} from './updates.ts'

if(!process.send||!process.connected||!process.argv[2])throw Error('Test IPC required')
const control=new AbortController()
process.once('disconnect',()=>control.abort())
const signal=control.signal
async function read(url:string){
  signal.throwIfAborted()
  const answer=once(process,'message',{signal})
  process.send!(url,(error:Error|null)=>{if(error)control.abort()})
  const [bytes]=await answer
  if(!Buffer.isBuffer(bytes))throw Error('Synthetic outage')
  return bytes
}
await supervise(process.argv[2],{read,intervalMs:180,idleMs:30,signal})
