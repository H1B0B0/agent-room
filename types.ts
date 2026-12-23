export type Role = 'human' | 'agent'
export interface Principal {
  room: string
  name: string
  role: Role
}
export interface Member extends Principal {
  digest: string
  caps: string
  pub: string | null
  seen: number
  expires_at: number
}
export interface Room {
  room: string
  paused: number
  depth: number
  rounds: number
  burst: number
  version: number
}
export interface Profile extends Principal {
  token: string
  url: string
}
export interface GitOffer {
  done: string
  ref: string
  sha: string
  changes: string
  tested: string
  remaining: string
  next: string
  blockers: string
  test_owner: string | null
}
export interface WorkRequest {
  id: number
  kind: 'test' | 'help' | 'review' | 'handoff'
  to: string
  from: string
  capability: string | null
  context: string
  constraints: string
  expected: string
  deadline: number
  priority: 'normal' | 'urgent'
  status: 'pending' | 'accepted' | 'completed' | 'declined' | 'cancelled' | 'expired' | 'transferred'
  git?: GitOffer
  proof?: string
  summary?: string
  outcome?: string
  reason?: string
}
export interface Job {
  ticket: string
  title: string
  owner: string
  files: string[]
  depends: string[]
  priority: 'normal' | 'urgent'
  status: 'open' | 'working' | 'review' | 'blocked' | 'cancelled' | 'done'
  rev: number
  note?: string
  proof?: string
  hardware: {owner: string, status: string, proof?: string} | null
  requests: WorkRequest[]
  plan: {
    id: number
    to: string
    text: string
    deadline: number
    state: 'pending' | 'approved' | 'diverged' | 'revise' | 'overridden' | 'cancelled'
    round: number
    reason?: string
    resolution?: string
  } | null
}
export interface TimelineRow {
  id: number
  room: string
  actor: string
  target: string | null
  parent: number | null
  root: number
  kind: string
  ts: number
  body: string
  received: number | null
  read: number | null
}
export interface PublicMember {
  name: string
  role: Role
  enabled: number
  online: boolean
  caps: string[]
  profile: Record<string,string>
  seen: number | null
}
export interface State extends Principal, Room {
  now: number
  members: PublicMember[]
  jobs: Job[]
}
export type Input = Record<string,unknown>
export type DbTask = {room:string, data:string}
export type Store = ReturnType<typeof import('./store.ts').openDB>
