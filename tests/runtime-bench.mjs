import { harness } from './harness.mjs'
import { appendFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const home = process.env.WB_HOME || process.cwd()
const pins = await import(join(home, 'core/build.js'))
const sizes = {}, hashes = {}
for (const [label, path] of Object.entries({
  alpine:'public/runtime/alpine.erofs', agent:'public/runtime/agentc', kernel:'runtime/wasm/unkernel.wasm',
  full:'Agent-Workbench-'+pins.version+'.zip', sdk:'Agent-Workbench-SDK-'+pins.version+'.zip'
})) {
  const b = await readFile(join(home,path))
  sizes[label] = b.length
  hashes[label] = createHash('sha256').update(b).digest('hex')
}
assert.equal(hashes.alpine,pins.imageHash)
assert.equal(hashes.agent,pins.agentHash)
assert.equal(hashes.kernel,pins.kernelHash)
await harness(async ({page,site,browser})=>{
  const begin = performance.now()
  await page.goto(site+'minimal.html')
  const kernel = await page.evaluate(async ()=>{
    const a = window.benchAgent = (await import('./minimal.js')).agent
    const r = await a.exec('uname',['-r'])
    if (r.exitCode) throw Error(r.stderr)
    return r.stdout.trim()
  })
  const cold = performance.now()-begin
  assert.match(kernel,pins.version==='0.14.0'?/^7\.3\.8/:/^7\.4(?:\D|$)/)
  const metrics = await page.evaluate(async ()=>{
    const a = window.benchAgent
    const run = async (cmd,args)=>{
      const r = await a.exec(cmd,args)
      if(r.exitCode!==0) throw Error(r.stderr || cmd)
      return r.stdout.trim()
    }
    const sh = script=>run('sh',['-ec',script])
    const m = {}
    async function time(key,fn){
      const t=performance.now()
      const r=await fn()
      m[key]=performance.now()-t
      return r
    }
    await sh('echo marker >/tmp/ab; echo "int main(){return 0;}" >ab.c')
    await time('shell100',async()=>{
      for(let i=0;i<100;i++) if(await sh('echo '+i)!==String(i)) throw Error('shell')
    })
    await time('tinycc',async()=>{await run('tcc',['ab.c','-o','/workspace/ab']);await run('/workspace/ab',[])})
    const data = new Uint8Array(10485760)
    for(let i=0;i<data.length;i++) data[i]=i%251
    await a.attach([new File([data],'ab.bin')])
    await time('copy10MiB',()=>sh('cp /input/ab.bin /workspace/copy.bin'))
    await sh('cmp /input/ab.bin /workspace/copy.bin; rm /workspace/copy.bin')
    const snap=await time('save',()=>a.createSnapshot('AB'))
    await sh('rm /tmp/ab')
    await time('restore',()=>a.restoreSnapshot(snap.id))
    if(await sh('cat /tmp/ab')!=='marker') throw Error('snapshot mismatch')
    await a.deleteSnapshot(snap.id)
    return m
  })
  const result={version:pins.version, chromium:browser.version(), kernel, sizes, hashes, ms:{cold,...metrics}}
  console.log(JSON.stringify(result))
  appendFileSync(process.env.RESULTS,JSON.stringify(result)+'\n')
})
