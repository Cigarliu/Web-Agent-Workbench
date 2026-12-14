// Scan the same synthetic key/value distribution, then repeat after reload.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
const rows = Number(process.env.ROWS || 65536)
if (![65536, 262144].includes(rows)) throw Error('ROWS must be 65536 or 262144')
const c = `#include <stdint.h>
#include <stdio.h>
int main(void) {
  uint32_t data[2048];
  FILE *f=fopen("/input/pairs.bin", "rb");
  if(!f)return 1;
  size_t n;
  int sum=0;
  while((n=fread(data,8,1024,f))) {
    for (size_t i=0; i<n; i++) if (data[i*2]==17) sum+=data[i*2+1];
  }
  if(ferror(f))return 2;
  fclose(f);
  printf("%d\\n",sum);
  return 0;
}`
const js = `const f=std.open('/input/pairs.bin','rb')
const buf=new ArrayBuffer(8192), data=new Uint32Array(buf)
let n, sum=0
while((n=f.read(buf,0,8192))) {
  for(let i=0;i<n/8;i++)if(data[i*2]===17)sum+=data[i*2+1]
}
f.close()
print(sum)`
const sql = `pragma journal_mode=memory;
create table pairs(k integer,v integer);
with recursive counter(n) as (values(0) union all select n+1 from counter where n<${rows - 1})
insert into pairs select (n*31)%1024,(n*7+13)%1000 from counter;
create index idx on pairs(k,v);
explain query plan select sum(v) from pairs where k=17;`

await harness(async ({ site, page }) => {
  page.on('console', (m) => {
    if (m.text().startsWith('bench:')) console.log(m.text())
  })
  await page.goto(site + 'minimal.html')
  const setup = await page.evaluate(
    async ({ c, js, sql, total }) => {
      const a = (window.a = (await import('./minimal.js')).agent)
      const rows = new Uint32Array(total * 2)
      let sum = 0
      for (let i = 0; i < total; i++) {
        const key = (rows[2 * i] = (i * 31) % 1024),
          v = (rows[2 * i + 1] = (i * 7 + 13) % 1000)
        if (key === 17) sum += v
      }
      await a.attach([new File([rows], 'pairs.bin'), new File([c], 'scan.c'), new File([js], 'scan.js')])
      const cmd = (window.run = async (exe, args, options = {}) => {
        const t = performance.now()
        const r = await a.exec(exe, args, options)
        if (r.exitCode) throw Error(r.stderr + ' ' + r.stdout + ' exit=' + r.exitCode)
        return { ms: +(performance.now() - t).toFixed(2), out: r.stdout.trim() }
      })
      await cmd('sh', ['-c', 'true'])
      const compile = await cmd('tcc', ['/input/scan.c', '-o', '/workspace/scan'])
      const db = await cmd('sqlite3', ['pairs.db'], { input: sql })
      console.log('bench: setup ' + JSON.stringify({ sum, compile, db, bytes: a.file('scan').bytes.length }))
      return { sum, compile, db }
    },
    { c, js, sql, total: rows },
  )
  const pairs = await page.evaluate(async (sum) => {
    const runs = {
      compiled: ['/workspace/scan', []],
      jitC: ['tcc', ['-run', '/input/scan.c']],
      js: ['qjs', ['--std', '/input/scan.js']],
      sqlscan: ['sqlite3', ['pairs.db', 'select sum(v) from pairs not indexed where k=17']],
      index: ['sqlite3', ['pairs.db', 'select sum(v) from pairs where k=17']],
    }
    const records = { compiled: [], jitC: [], js: [], sqlscan: [], index: [] }
    for (let n = -1; n < 7; n++) {
      const names = Object.keys(runs)
      for (let i = 0; i < names.length; i++) {
        const label = names[(i + n + names.length) % names.length]
        const r = await window.run(...runs[label])
        if (+r.out !== sum) throw Error(label + ' mismatch ' + r.out)
        if (n >= 0) records[label].push(r.ms)
      }
      console.log('bench: completed round ' + n)
    }
    return records
  }, setup.sum)
  console.log('results', JSON.stringify(pairs))
  console.log(
    'medians',
    JSON.stringify(
      Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, v.sort((a, b) => a - b)[3]])),
    ),
  )
  await page.reload()
  const again = await page.evaluate(async () => {
    const a = (await import('./minimal.js')).agent
    return (await a.exec('/workspace/scan')).stdout.trim()
  })
  assert.equal(again, String(setup.sum))
  console.log('PASS same result after refresh', again)
})
