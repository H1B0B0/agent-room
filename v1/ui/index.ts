import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'

type Asset={type:string,body:Buffer|string}
const assets=new Map<string,Asset>()
function add(path:string,file:string,type:string){
  const bytes=readFileSync(new URL(file,import.meta.url))
  const body=file.endsWith('.ts')?stripTypeScriptTypes(bytes.toString()):bytes
  assets.set(path,{type,body})
}
// Fixed public files only. The request path is never used for a filesystem lookup.
export function asset(path:string):Asset|undefined{
  if(!assets.size){
    add('/','./index.html','text/html; charset=utf-8')
    add('/loft.css','./loft.css','text/css; charset=utf-8')
    add('/v1/world.ts','../world.ts','text/javascript; charset=utf-8')
    add('/web/avatar.ts','../../web/avatar.ts','text/javascript; charset=utf-8')
    for(const name of ['main','model','floor','isometric'])add('/v1/ui/'+name+'.ts','./'+name+'.ts','text/javascript; charset=utf-8')
  }
  return assets.get(path)
}
