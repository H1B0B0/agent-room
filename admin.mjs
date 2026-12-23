import {openDB,dir,check} from './store.mjs'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const [command,room,name,role='agent',caps='',minutes='15']=process.argv.slice(2)
try {
  const s=openDB()
  if(command==='revoke') {
    s.revoke(room,name)
    console.log('Revoked.')
  } else {
    check(['invite','rotate'].includes(command),400,'usage: node admin.mjs invite|rotate|revoke project/room name [agent|human] [labels,comma,separated] [minutes]')
    const code=s.invite(room,name,role,caps?caps.split(','):[],Number(minutes),command==='rotate')
    const file=join(dir,name+'-'+randomUUID().slice(0,8)+'.private')
    writeFileSync(file,code+'\n',{mode:0o600,flag:'wx'})
    console.log('One-time invitation ('+minutes+' min) saved in '+file)
  }
  s.db.close()
} catch(e) {console.error(e.status?e.message:'Local administration failed');process.exitCode=1}
