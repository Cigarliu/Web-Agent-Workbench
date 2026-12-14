// Package only the web SDK. The three large WASM assets already ship under site/sdk/assets.
const fs = require('node:fs'),
  path = require('node:path'),
  { createHash } = require('node:crypto')
const source = path.resolve(process.argv[2])
const pkg = require(path.join(source, 'package.json'))
if (pkg.name !== 'unkernel') throw Error('Expected Unkernel build directory')
const out = path.resolve(process.argv[3])
fs.mkdirSync(out, { recursive: true })
for (const name of ['dist', 'LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md', 'README.md'])
  fs.cpSync(path.join(source, name), path.join(out, name), { recursive: true })
const files = ['unkernel.wasm', 'virgl.wasm', 'kwvk-naga.wasm']
const hashes = {}
for (const file of files) {
  const asset = path.join(out, 'dist', file)
  hashes[file] = createHash('sha256').update(fs.readFileSync(asset)).digest('hex')
  fs.unlinkSync(asset)
}
for (const f of ['node.mjs', 'node.d.mts', 'cli.mjs', 'cli.d.mts']) fs.rmSync(path.join(out, 'dist', f))
fs.writeFileSync(
  path.join(out, 'package.json'),
  JSON.stringify(
    {
      name: 'unkernel',
      version: '0.3.0-261214-294f213.wb.1',
      type: 'module',
      license: pkg.license,
      repository: pkg.repository,
      sideEffects: false,
      workbenchWasm: hashes,
      exports: {
        '.': './dist/web.mjs',
        './web': pkg.exports['./web'],
        './package.json': './package.json',
        ...Object.fromEntries([...files, 'virgl.mjs'].map((f) => ['./' + f, './dist/' + f])),
      },
    },
    null,
    2,
  ),
)
