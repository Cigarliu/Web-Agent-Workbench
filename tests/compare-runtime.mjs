import { readFileSync,writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
const dir=process.argv[2]
const data=readFileSync(dir+'/results.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line))
const [a,b]=['0.15.0','0.16.0'].map(version=>data.filter(row=>row.version===version))
assert.equal(data.length,10)
assert.equal(a[0].upstream,'a4099b4373250bdba9ac6b5809f465d5b6aab9b1')
assert.equal(b[0].upstream,'242405bba3ba617b63044c03e6d7d8ce53bf82f1')
assert.notEqual(a[0].hashes.kernel,b[0].hashes.kernel)
// Linux 7.4 on both sides. Compare immutable bundle hashes, not uname.
assert.equal(new Set([...a,...b]).size,10)
for(const group of [a,b]) {
  assert.equal(group.length,5)
  for(const r of group){
    assert.equal(r.upstream,group[0].upstream)
    assert.deepEqual(r.hashes,group[0].hashes)
    assert.equal(r.chromium,a[0].chromium)
    for(const k of ['agent','alpine']) assert.equal(r.hashes[k],a[0].hashes[k])
  }
}
const lines=['# Workbench 0.15.0 → 0.16.0','',
  cpus()[0].model+' · Chromium '+a[0].chromium+' · '+a[0].kernel+' → '+b[0].kernel,'',
  '同一台 Linux x64 运行器，单核来宾，288 MiB。两版交替执行，各启动 5 次全新浏览器，取中位数。冷启动从导航到 uname 返回，包括 SDK 和内核加载。agentToRequest 单独计量热机首次发送至本地测试端点收到请求的时间，不含模型推理。文件复制从 /input 到 /workspace，校验在计时外。','',
  '| 指标 | 0.15.0 | 0.16.0 | 变化 |','|---|---:|---:|---:|']
function add(label,x,y){
  assert(Number.isFinite(x)&&x>0&&Number.isFinite(y)&&y>0,label)
  lines.push('| '+label+' | '+x.toLocaleString('en-US')+' | '+y.toLocaleString('en-US')+' | '+((y/x-1)*100).toFixed(2)+'% |')
}
for(const k of Object.keys(a[0].sizes)) add(k+' (bytes)',a[0].sizes[k],b[0].sizes[k])
const median=xs=>xs.sort((x,y)=>x-y)[Math.floor(xs.length/2)]
for(const k of Object.keys(a[0].ms)) add(k+' (ms)',...[a,b].map(g=>median(g.map(r=>r.ms[k]))))
const profile=readFileSync(dir+'/memory.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line))
for(const key of ['idleKiB','peakKiB']) {
  add('Chromium PSS '+key,...[a,b].map(g=>{
    const rows=profile.filter(r=>r.version===g[0].version)
    assert.equal(rows.length,3)
    return median(rows.map(r=>r[key]))
  }))
}

const scans=['old','new'].map(name=>JSON.parse(readFileSync(dir+'/'+name+'.txt','utf8').match(/^results (.+)$/m)[1]))
for(const k of Object.keys(scans[0])) add('scan '+k+' (ms)',...scans.map(s=>{assert.equal(s[k].length,7);return median(s[k])}))
lines.push('','内存各另跑三次，取中位数。每 100 ms 汇总 Chromium 各进程的 PSS，冷启动完成 1 秒后取 1.5 秒空闲中位数，峰值覆盖整个任务。扫描使用相同的 65,536 条记录，每项预热一次后取 7 次中位数。百分比为新版相对原版变化，负值表示耗时或体积下降。','','两版镜像 SHA-256 为 '+a[0].hashes.alpine+'。AgentC SHA-256 为 '+a[0].hashes.agent+'。')
console.log(lines.join('\n'))
writeFileSync(dir+'/comparison.md',lines.join('\n')+'\n')
