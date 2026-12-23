// Run only as a child of the consenting, disposable Claude Code session.
// Report capability presence only. Do not locate, open or authenticate a socket.
export function checkExports(env:NodeJS.ProcessEnv){
  return {socketAvailable:!!env.CLAUDE_CODE_MESSAGING_SOCKET,tokenAvailable:!!env.CLAUDE_CODE_MESSAGING_TOKEN}
}
if(import.meta.main)console.log(JSON.stringify(checkExports(process.env)))
