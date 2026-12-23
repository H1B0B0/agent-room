import {fileURLToPath} from 'node:url'

// Generate only. The owner reviews and registers this as their own login agent.
export function plist(base:string,room:string,guest?:string){
  const xml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const args=[process.execPath,fileURLToPath(new URL('../room.ts',import.meta.url)),'serve',...(guest?[guest]:[])]
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>org.agentroom.${room.split('/')[1]}</string>
<key>ProgramArguments</key><array>${args.map(v=>'<string>'+xml(v)+'</string>').join('')}</array>
<key>EnvironmentVariables</key><dict><key>AGENT_ROOM_HOME</key><string>${xml(base)}</string>
<key>PATH</key><string>/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
</dict></plist>`
}

// Emit a fragment for the owner's review. Never write the host's configuration.
export function hookConfig(base:string,guest?:string){
  const quote=(s:string)=>"'"+s.replaceAll("'","'\\''")+"'"
  const args=[process.execPath,fileURLToPath(new URL('../room.ts',import.meta.url)),'watch-hook',...(guest?[guest]:[])]
  const command='export AGENT_ROOM_HOME='+quote(base)+' && exec '+args.map(quote).join(' ')
  const hooks=[{type:'command',command,timeout:3}]
  return JSON.stringify({hooks:{SessionStart:[{matcher:'startup|resume',hooks}],SessionEnd:[{hooks}]}},null,2)
}
