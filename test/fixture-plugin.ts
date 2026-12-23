// Test-only source authored against the public SDK. Nothing loads this
// module in production. The synthetic revision does not name a real project.
import {definePlugin,protocol} from '../plugin-sdk.ts'

export const sample={
  protocol,id:'fixture',version:'1.0.0',
  source:{project:'sample/fixture',revision:'a'.repeat(40)},
  permissions:['send','receive'],
  types:{alpha:{code:'integer'},beta:{ok:'boolean'}}
} as const

export const fixture=definePlugin(sample)
