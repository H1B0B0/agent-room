import {readFileSync,writeFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
const avatar=readFileSync('../web/avatar.ts','utf8').replace('export function person','function person')
const room=readFileSync('../web/room-art.ts','utf8').replace('export function drawRoom','function drawRoom')
const source=avatar+'\n'+room+'\n'+readFileSync('src/loft.ts','utf8').replace(/^import .*\n/gm,'').replace('export function studio','function studio')
const js=stripTypeScriptTypes(source)
const host=readFileSync('src/shell.html','utf8')
if(js.includes('</script>'))throw Error('Unsafe script terminator')
writeFileSync('Agent-Room-Loft.html',host.replace('__STUDIO__',()=>js).replace('__WALL__',readFileSync('src/wall.png').toString('base64')).replace('__SCENE__',readFileSync('src/loft.png').toString('base64')))
