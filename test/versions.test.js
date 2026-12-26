import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

test('mixed-version fixtures identify themselves as the requested versions',()=>{
  for(const [suffix,version] of Object.entries({'05':'0.5.0','060':'0.6.0','061':'0.6.1','070':'0.7.0','080':'0.8.0','082':'0.8.2','083':'0.8.3'})){
    const path=process.env['AGENT_ROOM_V'+suffix]
    if(path)assert.equal(JSON.parse(readFileSync(resolve(path,'package.json'))).version,version,'AGENT_ROOM_V'+suffix)
  }
})
