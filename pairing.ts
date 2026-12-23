import {createHash, createPublicKey} from 'node:crypto'

export function isName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value)
}
export function isRoom(value: unknown): value is string {
  return typeof value === 'string' && value.split('/').length === 2 && value.split('/').every(isName)
}
export function isPublicKey(pub: unknown): pub is string {
  if(typeof pub !== 'string' || pub.length>200 || !pub.startsWith('-----BEGIN PUBLIC KEY-----'))return false
  try {
    const key=createPublicKey(pub)
    return key.asymmetricKeyType==='ed25519' && key.export({type:'spki',format:'pem'})===pub
  } catch {return false}
}
export function isToken(token: unknown): token is string {
  return typeof token==='string' && /^[A-Za-z0-9_-]{43}$/.test(token)
}
export const hash = (value:string) => createHash('sha256').update(value).digest('hex')

// The operator sees only this commitment. The 256-bit random credential and
// handoff key are generated on the joining computer. Never accept this digest
// itself as a bearer token. A QR code or public fingerprint grants no access.
export function fingerprint(room:string,name:string,pub:string,token:string):string {
  return hash(JSON.stringify(['agent-room/pair/v1',room,name,pub,token]))
}
export function validFingerprint(value:unknown):value is string {
  return typeof value==='string' && /^[a-f0-9]{64}$/.test(value)
}
