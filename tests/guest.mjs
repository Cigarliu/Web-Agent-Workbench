import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site }) => {
  const ranges = []
  page.on('response', (r) => {
    if (!r.url().endsWith('/alpine.erofs')) return
    const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(r.headers()['content-range'] || '')
    if (m) ranges.push([+m[1], +m[2] + 1, +m[3]])
  })
  const report = (label) =>
    console.log(
      label,
      ranges.length,
      'ranges,',
      ranges.reduce((n, [lo, hi]) => n + hi - lo, 0),
      'of',
      ranges[0]?.[2],
      'bytes',
    )
  await page.goto(site + 'minimal.html')
  const run = (code, args) =>
    page.evaluate(
      async ([code, args]) => {
        const a = (await import('./minimal.js')).agent
        const result = await a.exec(code, args)
        if (result.exitCode !== 0) throw Error(result.stderr || result.stdout)
        return result.stdout.trim()
      },
      [code, args],
    )
  const sh = (code) => run('sh', ['-ec', code])
  const js = (code) => run('qjs', ['--std', '-e', code])
  assert.equal(await sh('id -u; cat /etc/alpine-release'), '1000\n3.24.4')
  report('Alpine shell')
  assert.equal(await js('print(21*2)'), '42')
  report('QuickJS')
  await page.getByRole('button', { name: '运行 TinyCC 示例' }).click()
  await page.getByText('TinyCC · 5050', { exact: true }).waitFor()
  report('TinyCC')
  const pkg = await sh(`
    for p in python3 python pip pip3; do if command -v "$p"; then exit 1; fi; done
    if apk info | grep -E '^(python|pyc$|py3-)'; then exit 2; fi
    test ! -d /usr/lib/python3.14
    for p in file libmagic busybox sqlite jq quickjs-ng tcc tcc-libs; do apk info -e "$p"; done
    test -e /usr/lib/tcc/libtcc1.a && test -r /usr/include/stdio.h
    tcc -v 2>&1
    busybox |head -1
    busybox --list |wc -l
    jq --version
    sqlite3 :memory: 'select sqlite_version();'
    file --version
    qjs -h|head -1
  `)
  console.log(pkg)
  assert.match(pkg, /libmagic/)
  assert.match(pkg, /QuickJS-ng/)
  await page.evaluate(async () => {
    const a = (await import('./minimal.js')).agent
    const png = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+gfcAAAAASUVORK5CYII='),
      (c) => c.charCodeAt(0),
    )
    const bytes = new ArrayBuffer(16)
    const v = new DataView(bytes)
    v.setUint32(0, 0x57423038)
    v.setInt16(4, -1234, true)
    v.setFloat32(6, 4.25, true)
    v.setUint32(10, 0x89abcdef, true)
    v.setUint16(14, 0xabcd)
    await a.attach([new File([png], '改名.txt'), new File([bytes], '未知.wbx')])
  })
  assert.equal(await sh('file -b --mime-type /input/改名.txt'), 'image/png')
  console.log(
    'PASS renamed PNG recognized by libmagic, custom format returned',
    await sh('file -b /input/未知.wbx'),
  )
  const receipt = await js(`
    const f=std.open('/input/未知.wbx','rb')
    const buf=new ArrayBuffer(16)
    if(f.read(buf,0,16)!==16)throw Error('truncated file')
    f.close()
    const view=new DataView(buf)
    if(view.getUint32(0)!==0x57423038)throw Error('unexpected header')
    const values=[view.getInt16(4,true),view.getFloat32(6,true),view.getUint32(10,true),view.getUint16(14)]
    const out=std.open('/workspace/repacked.bin','wb')
    if(out.write(buf,0,16)!==16)throw Error('binary write')
    out.close()
    const json=std.open('/workspace/values.json','w')
    json.puts(JSON.stringify(values))
    json.close()
    print(std.loadFile('/workspace/values.json'))
  `)
  assert.deepEqual(JSON.parse(receipt), [-1234, 4.25, 0x89abcdef, 0xabcd])
  assert.equal(
    await sh("cmp /input/未知.wbx /workspace/repacked.bin && jq -r '.[1]' /workspace/values.json"),
    '4.25',
  )
  const sql = await sh(`
    printf 'item,qty,price\\n"甲,乙",3,8\\n丙,2,4\\n' > /workspace/data.csv
    sqlite3 /workspace/report.db <<'SQL'
.bail on
.mode csv
.import /workspace/data.csv sales
select sum(qty*price), count(*) from sales;
SQL`)
  assert.equal(sql, '32,2')
  await page.reload()
  const saved = await page.evaluate(async () => {
    const a = (await import('./minimal.js')).agent
    return [
      a.file('repacked.bin').bytes.length,
      (await a.exec('sqlite3', ['/workspace/report.db', 'select count(*) from sales'])).stdout.trim(),
    ]
  })
  assert.deepEqual(saved, [16, '2'])
  console.log(
    'PASS binary roundtrip, signed and unsigned values, float, both byte orders, jq, SQLite quoted CSV, persistent DB',
  )
})
