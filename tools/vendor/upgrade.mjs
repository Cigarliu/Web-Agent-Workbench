// Install a freshly compiled upstream dist into the source checkout.
// Fail before replacing any pins if a guest asset or the old runtime changed.
import { readFileSync, writeFileSync, copyFileSync, rmSync, mkdtempSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import * as before from '../../core/build.js'

const src = resolve(process.argv[2])
const upstream = '242405bba3ba617b63044c03e6d7d8ce53bf82f1'
const release = '0.3.0-261230-242405b.wb.1'
const read = f => readFileSync(f,'utf8')
const write = (f,s) => writeFileSync(f,s)
const hash = (f,alg='sha256',encoding='hex') => createHash(alg).update(readFileSync(f)).digest(encoding)
assert.equal(execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),upstream)
assert.equal(hash('public/runtime/agentc'),before.agentHash)
assert.equal(hash('public/runtime/alpine.erofs'),before.imageHash)
assert.equal(before.version,'0.15.0')
assert.equal(hash('runtime/wasm/unkernel.wasm'),before.kernelHash)
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const oldPackage = pkg.dependencies.unkernel.slice(5)
assert.equal(oldPackage,'tools/vendor/unkernel-0.3.0-261226-a4099b4.wb.1.tgz')
const layer = mkdtempSync(join(tmpdir(),'wb-x86-'))
try {
  execFileSync('bash',['tools/vendor/x86.sh',layer],{stdio:'inherit'})
  execFileSync(process.execPath,['tools/vendor/overlay.mjs',src,layer],{stdio:'inherit'})
} finally { rmSync(layer,{recursive:true,force:true}) }
const temp = mkdtempSync(join(tmpdir(),'wb016-'))
execFileSync(process.execPath,['tools/vendor/package.cjs',src,temp])
const meta=JSON.parse(read(join(temp,'package.json')))
assert.equal(meta.version,release)
const kernel=meta.workbenchWasm['unkernel.wasm']
assert.notEqual(kernel,before.kernelHash)
for(const file of ['virgl.wasm','kwvk-naga.wasm'])
  assert.equal(hash('runtime/wasm/'+file),meta.workbenchWasm[file])
const dest=resolve('tools/vendor')
execFileSync('npm',['pack','--ignore-scripts','--pack-destination',dest],{cwd:temp})
const tgz='tools/vendor/unkernel-'+release+'.tgz'
pkg.version=lock.version=lock.packages[''].version='0.16.0'
pkg.dependencies.unkernel=lock.packages[''].dependencies.unkernel='file:'+tgz
lock.packages['node_modules/unkernel']={version:release,resolved:'file:'+tgz,integrity:'sha512-'+hash(tgz,'sha512','base64'),license:meta.license}
write('package.json',JSON.stringify(pkg,null,2)+'\n')
write('package-lock.json',JSON.stringify(lock,null,2)+'\n')
rmSync(oldPackage)
copyFileSync(join(src,'dist/unkernel.wasm'),'runtime/wasm/unkernel.wasm')
copyFileSync(join(src,'THIRD-PARTY.md'),'notices/THIRD-PARTY.md')

rmSync(temp,{recursive:true,force:true})
const build=read('core/build.js').replace(before.unkernelCommit,upstream).replace(before.kernelHash,kernel)
  .replace(before.version,pkg.version)
write('core/build.js',build+"export const prior015BuildId = '"+before.buildId+"'\n")
write('core/snapshots.js',read('core/snapshots.js').replaceAll('priorKernelBuildId','priorKernelBuildId, prior015BuildId'))
assert.match(read('core/snapshots.js'),/prior015BuildId\]\.includes/)
console.log({kernel,upstream,release,guest:before.imageHash,agent:before.agentHash})
