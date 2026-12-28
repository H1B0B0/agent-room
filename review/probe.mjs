import assert from 'node:assert/strict'
import {existsSync,readFileSync,realpathSync} from 'node:fs'
import {join,sep} from 'node:path'

// Resolve only the public package entry. The matching search root is also
// what the temporary QA scripts need in NODE_PATH, even for scoped packages,
// symlinks and entry points nested several levels below the package root.
export function packageInfo(req,name,expected){
 const entry=req.resolve(name)
 const realEntry=realpathSync(entry)
 for(const modules of req.resolve.paths(name)??[]){
   const folder=join(modules,name)
   if(!existsSync(folder))continue
   const root=realpathSync(folder)
   if(!realEntry.startsWith(root+sep))continue
   const metadata=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
   assert.equal(metadata.name,name,'Unexpected package identity for '+name)
   assert.equal(metadata.version,expected,'Expected '+name+' '+expected+', found '+String(metadata.version))
   return {modules,version:metadata.version,entry}
 }
 throw Error('Cannot identify the package root for '+name)
}
