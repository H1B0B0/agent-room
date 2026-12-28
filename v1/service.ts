// Generate a user-service file for review. No shell, installation or OS changes.
import {createHash} from 'node:crypto'
import {resolve,join} from 'node:path'
import {lstatSync} from 'node:fs'

export function service(os:string,dir:string,node=process.execPath,cli=join(import.meta.dirname,'cli.ts')){
  const args=[node,cli,'run',dir]
  if(![node,cli,dir].every(s=>/^\/[a-zA-Z0-9_./-]+$/.test(s)&&resolve(s)===s))
    throw Error('Use canonical absolute paths without spaces or special characters')
  const label='org.agentroom.v1.'+createHash('sha256').update(dir).digest('hex').slice(0,16)
  if(os==='linux')return {file:label+'.service',body:`[Unit]
Description=Agent Room private peer

[Service]
Type=simple
ExecStart=${args.join(' ')}
UMask=0077
Restart=on-failure
RestartSec=15
NoNewPrivileges=true

[Install]
WantedBy=default.target
`}
  if(os==='darwin')return {file:label+'.plist',body:`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>
${args.map(s=>'<string>'+s+'</string>').join('\n')}
</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>15</integer>
</dict>
</plist>
`}
  throw Error('Unsupported service manager')
}
if(import.meta.main){
  const [dir,flag]=process.argv.slice(2)
  if(!dir||!lstatSync(dir).isDirectory()||!lstatSync(join(dir,'profile.json')).isFile())throw Error('Profile required')
  const result=service(process.platform,dir)
  process.stdout.write(flag==='--name'?result.file+'\n':result.body)
}
