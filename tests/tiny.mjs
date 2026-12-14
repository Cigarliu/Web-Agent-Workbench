import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site, start, shot }) => {
  await start()
  await page.locator('button.tccDemo').click()
  await page.locator('.toast').waitFor({ timeout: 45000 })
  console.log('Workbench', await page.locator('.toast').textContent())
  await page.locator('.previewPane .source').waitFor()
  const result = await page.locator('.source').innerText()
  console.log(result)
  assert.match(result, /34944/)
  assert.match(result, /33592/)
  assert.match(result, /ELF.*aarch64/i)
  const dir = result.match(/cd (\/workspace\/tiny-[a-zA-Z0-9]+)/)[1]
  await shot('tinycc-result')
  await page.goto(site + 'minimal.html')
  const check = await page.evaluate(async (path) => {
    const { agent } = await import('./minimal.js')
    const query = (input, key) => agent.exec(path + '/scan', [path + '/' + input, key])
    const generated = await query('pairs.bin', '42')
    const invalid = await query('pairs.bin', '17x')
    const cut = await agent.exec('sh', ['-c', 'printf abc > "$1/truncated.bin"', 'sh', path])
    if (cut.exitCode !== 0) throw Error(cut.stderr)
    const truncated = await query('truncated.bin', '0')
    const fromSource = await agent.exec('tcc', ['-run', path + '/scan.c', path + '/pairs.bin', '17'])
    const info = await agent.exec('sh', ['-ec', 'id -u; command -v tcc; test ! -e /usr/bin/python3'])
    return [
      generated.stdout.trim(),
      invalid.exitCode,
      truncated.exitCode,
      fromSource.stdout.trim(),
      info.stdout.trim(),
    ]
  }, dir)
  let expected = 0
  for (let i = 0; i < 65536; i++) if ((i * 31) % 1024 === 42) expected += (i * 7 + 13) % 1000
  assert.deepEqual(check, [String(expected), 2, 4, '34944', '1000\n/usr/bin/tcc'])
  console.log(
    'PASS TinyCC real compile, ELF reuse from plain HTML, malformed arguments, truncated data, -run',
    check,
  )
})
