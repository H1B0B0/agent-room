// Test-only loopback listener audit. Never modifies the port or consumes an error.
import {Server} from 'node:net'
import {errorMonitor} from 'node:events'
import {basename} from 'node:path'
import {appendFileSync} from 'node:fs'
const test=basename(process.argv[1]??'')
if(test.endsWith('.test.js')&&process.env.ROOM_TEST_TRACE){
 const listen=Server.prototype.listen
 let count=0
 Server.prototype.listen=function(...args){
   const host=args[0]?.host??args[1]
   if(host==='127.0.0.1'){
     const seq=++count
     const port=args[0]?.port??args[0]
     const note=(stage,actual)=>appendFileSync(process.env.ROOM_TEST_TRACE,JSON.stringify({
       ms:Date.now(),test,seq,stage,port:Number(port),actual
     })+'\n')
     note('start')
     this.once('listening',()=>note('bound',this.address()?.port))
     this.once(errorMonitor,e=>note(e.code==='EADDRINUSE'?'EADDRINUSE':'error'))
     this.once('close',()=>note('closed'))
   }
   return Reflect.apply(listen,this,args)
 }
}
