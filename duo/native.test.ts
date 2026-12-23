// Optional on purpose. Use HyperDHT's private loopback test network exclusively.
// Do not use the normal public bootstrap addresses in automated tests.
import test from 'node:test'
import DHT from 'hyperdht'
import testnet from 'hyperdht/testnet.js'
import {scenario} from '../test/duo.test.js'
test('native Noise streams · private loopback DHT', {timeout:80000},async t=>{
  const lab=await testnet(5,{host:'127.0.0.1'})
  if(!lab.bootstrap?.length||lab.bootstrap.some(n=>n.host!=='127.0.0.1'))throw Error('Local test network only')
  try{
    class PrivateDHT extends DHT {
      constructor(){super({ephemeral:true,host:'127.0.0.1',bootstrap:lab.bootstrap,firewalled:false})}
    }
    await scenario(t,PrivateDHT)
  }finally{await lab.destroy()}
})
