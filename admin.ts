import {openDB,dir,check,RelayError} from './store.ts'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const [command,room,name,role='agent',caps='',minutes='15']=process.argv.slice(2)
try {
  const s=openDB()
  if(command==='approve'||command==='renew') {
    s.tx(()=>s.approve(room,name,role,caps?caps.split(','):[],'@admin',command==='renew'))
    console.log('Approval recorded for '+name+' in '+room+'. Valid for 10 minutes.')
  } else if(command==='revoke') {
    s.revoke(room,name)
    console.log('Revoked.')
  } else {
    check(['invite','rotate'].includes(command),400,'usage: node admin.ts approve|renew|invite|rotate|revoke project/room name [agent|human] [labels,comma,separated] [minutes]')
    const code=s.invite(room,name,role,caps?caps.split(','):[],Number(minutes),command==='rotate')
    const file=join(dir,name+'-'+randomUUID().slice(0,8)+'.private')
    writeFileSync(file,code+'\n',{mode:0o600,flag:'wx'})
    console.log('One-time invitation ('+minutes+' min) saved in '+file)
  }
  s.db.close()
} catch(e) {console.error(e instanceof RelayError?e.message:'Local administration failed');process.exitCode=1}
