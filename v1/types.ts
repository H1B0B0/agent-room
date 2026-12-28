export type Member = {
  id:string, name:string, owner:string, client:string, role:'owner'|'member'|'observer',
  host:string, port:number
}
export type Receipt = 'pending'|'stored'|'received'|'read'|'revoked'|'rejected'
export type Message = {
  seq:number, id:string, kind:string, from:string, to:string[], scope:'direct'|'group'|'room',
  text:string, at:number, parent?:string, data?:Record<string,unknown>, receipts:Record<string,Receipt>
}
