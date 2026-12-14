import { readFileSync } from 'node:fs'
// A test caller can supply a temporary key through stdin. Never put it on the command line.
export function liveProfile() {
  const { MODEL_BASE: endpoint, MODEL_ID: model } = process.env
  if (!endpoint || !model) throw Error('Set MODEL_BASE and MODEL_ID')
  const key = process.env.WB_LIVE_KEY_STDIN === '1' ? readFileSync(0, 'utf8').trim() : ''
  return { model, endpoint, key }
}
