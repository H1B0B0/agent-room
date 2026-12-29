import {randomBytes} from 'node:crypto'

// The authority echoes the guest's latest per-link challenge inside TLS.
// Delaying an authentic roster can only shorten its usable lifetime.
// Check both clocks: wall time covers sleep, monotonic time covers rollback.
type Stamp={wall:number,mono:number}
const stamp=():Stamp=>({wall:Date.now(),mono:performance.now()})
export const leaseMs=4500
export class Lease {
  #clock:()=>Stamp
  #pending=new Map<string,Stamp>()
  #proof?:Stamp
  constructor(clock:()=>Stamp=stamp){this.#clock=clock}
  #fresh(sent:Stamp){
    const {wall,mono}=this.#clock()
    return wall>=sent.wall&&wall-sent.wall<leaseMs&&mono>=sent.mono&&mono-sent.mono<leaseMs
  }
  challenge(){
    if(this.#pending.size>=12)this.#pending.delete(this.#pending.keys().next().value!)
    const id=randomBytes(24).toString('hex')
    this.#pending.set(id,this.#clock())
    return id
  }
  accept(value:unknown){
    if(typeof value!=='string')return false
    const sent=this.#pending.get(value)
    if(!sent)return false
    this.#pending.delete(value)
    if(!this.#fresh(sent)||this.#proof&&sent.mono<this.#proof.mono)return false
    this.#proof=sent
    return true
  }
  valid(){return !!this.#proof&&this.#fresh(this.#proof)}
}
