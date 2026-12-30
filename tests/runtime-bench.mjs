import { gzipSync } from 'node:zlib'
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
  if (label==='kernel') sizes.kernelGzip = gzipSync(b,{level:9}).length
  hashes[label] = createHash('sha256').update(b).digest('hex')
}
assert.equal(hashes.alpine,pins.imageHash)
assert.equal(hashes.agent,pins.agentHash)
assert.equal(hashes.kernel,pins.kernelHash)
import http from 'node:http'
import { once } from 'node:events'
let started, firstRequest
const server=http.createServer(async(req,res)=>{
  firstRequest ??= performance.now()-started
  for await (const _ of req) {}
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  for(const [delta,finish_reason] of [[{role:'assistant',content:'ack'},null],[{},'stop']]){
    res.write('data: '+JSON.stringify({id:'bench',object:'chat.completion.chunk',model:'bench',choices:[{index:0,delta,finish_reason}]})+'\n\n')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
try {
await harness(async ({page,site,browser})=>{
  // Profile memory in a separate run so sampling never changes the reported timings.
  const profile = !!process.env.WB_PROFILE
  let peakKiB = 0, samples = 0, timer, busy = false, idleKiB
  const readings=[]
  if (profile) {
    const cdp = await browser.newBrowserCDPSession()
    timer=setInterval(async()=>{
      if (busy) return
      busy=true
      try {
        const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
        const ids=[...new Set(processInfo.map(p=>p.id))]
        const values=await Promise.all(ids.map(async id=>{
          const contents=await readFile('/proc/'+id+'/smaps_rollup','utf8')
          return Number(contents.match(/^Pss:\s+(\d+)/m)[1])
        }))
        const total=values.reduce((x,y)=>x+y,0)
        readings.push(total)
        peakKiB=Math.max(peakKiB,total)
        samples++
      } catch (e) {
        if (!['ENOENT','ESRCH'].includes(e.code)) console.warn(e.message)
      } finally {busy=false}
    },100)
    timer.unref()
  }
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
  if (profile) {
    await page.waitForTimeout(1000)
    const mark=readings.length
    await page.waitForTimeout(1500)
    const settled=readings.slice(mark).sort((a,b)=>a-b)
    assert(settled.length>=5, 'Insufficient idle PSS samples')
    idleKiB=settled[Math.floor(settled.length/2)]
  }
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
  await page.evaluate(endpoint=>window.benchAgent.configure({model:'bench',endpoint}),'http://127.0.0.1:'+server.address().port+'/v1')
  started=performance.now()
  assert.equal(await page.evaluate(async()=>(await window.benchAgent.send('hello')).text),'ack')
  assert(firstRequest>0)
  metrics.agentToRequest=firstRequest
  if (profile) {
    clearInterval(timer)
    assert(samples>=3 && peakKiB>0,'Chromium PSS not available')
    const sample={version:pins.version,idleKiB,peakKiB,samples}
    console.log(sample)
    appendFileSync(process.env.WB_PROFILE,JSON.stringify(sample)+'\n')
    return
  }
  const result={version:pins.version, upstream:pins.unkernelCommit, chromium:browser.version(), kernel, sizes, hashes, ms:{cold,...metrics}}
  console.log(JSON.stringify(result))
  appendFileSync(process.env.RESULTS,JSON.stringify(result)+'\n')
})
} finally {
  server.closeAllConnections()
  server.close()
}
