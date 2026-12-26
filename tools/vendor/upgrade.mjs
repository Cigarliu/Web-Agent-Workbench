// Install a freshly compiled upstream dist into the source checkout.
// Fail before replacing any pins if a guest asset or the old runtime changed.
import { readFileSync, writeFileSync, copyFileSync, rmSync, mkdtempSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import * as before from '../../core/build.js'

const src = resolve(process.argv[2])
const upstream = 'a4099b4373250bdba9ac6b5809f465d5b6aab9b1'
const release = '0.3.0-261226-a4099b4.wb.1'
const read = f => readFileSync(f,'utf8')
const write = (f,s) => writeFileSync(f,s)
const hash = (f,alg='sha256',encoding='hex') => createHash(alg).update(readFileSync(f)).digest(encoding)
assert.equal(execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),upstream)
assert.equal(hash('public/runtime/agentc'),before.agentHash)
assert.equal(hash('public/runtime/alpine.erofs'),before.imageHash)
assert.equal(before.version,'0.14.0')
assert.equal(hash('runtime/wasm/unkernel.wasm'),before.kernelHash)
const pkg = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
const oldPackage = pkg.dependencies.unkernel.slice(5)
assert.equal(oldPackage,'tools/vendor/unkernel-0.3.0-261214-294f213.wb.1.tgz')
const temp = mkdtempSync(join(tmpdir(),'wb015-'))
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
pkg.version=lock.version=lock.packages[''].version='0.15.0'
pkg.dependencies.unkernel=lock.packages[''].dependencies.unkernel='file:'+tgz
lock.packages['node_modules/unkernel']={version:release,resolved:'file:'+tgz,integrity:'sha512-'+hash(tgz,'sha512','base64'),license:meta.license}
write('package.json',JSON.stringify(pkg,null,2)+'\n')
write('package-lock.json',JSON.stringify(lock,null,2)+'\n')
rmSync(oldPackage)
copyFileSync(join(src,'dist/unkernel.wasm'),'runtime/wasm/unkernel.wasm')
copyFileSync(join(src,'THIRD-PARTY.md'),'notices/THIRD-PARTY.md')
const build=read('core/build.js').replace(before.unkernelCommit,upstream).replace(before.kernelHash,kernel)
  .replace('0.14.0','0.15.0').split('// A binary change')[0]
write('core/build.js',build+'// Only files and conversation data may cross these runtime boundaries.\n'+
  ['previousBuildId','priorManifestId','priorAgentBuildId','priorKernelBuildId'].map(k=>
    "export const "+k+" = '"+before[k==='priorKernelBuildId'?'buildId':k]+"'\n").join(''))
write('core/snapshots.js',read('core/snapshots.js').replaceAll('priorManifestId, priorAgentBuildId','priorManifestId, priorAgentBuildId, priorKernelBuildId'))
assert.match(read('core/snapshots.js'),/priorKernelBuildId\]\.includes/)
const files=execFileSync('git',['grep','-IlF','0.14.0','--','docs','app','core','examples','launcher','ui','tests','README.md','QA.md','public','tools/shared.mjs'],{encoding:'utf8'}).trim().split('\n')
for (const f of files) {
  if (f==='tests/runtime-bench.mjs'||!f||!existsSync(f)) continue
  let s=read(f)
  if (f.endsWith('.md')) s=s.replace(/^## 0\.14\.0/gm,'## OLDVERSION')
  write(f,s.replaceAll('0.14.0','0.15.0').replaceAll('## OLDVERSION','## 0.14.0'))
}
const arch='docs/ARCHITECTURE.md'
write(arch,read(arch).replace(/^- 固定 \[294f213.*$/m,'- 固定 Unkernel '+upstream+'，本地 SDK 为 '+release+'。')
 .replace(/^- 使用 Linux 7\.3\.8.*$/m,'- Linux 7.4 (87b69755cfd30f028f8f8822a7f1ea88036f7d88)，LLVM 22、Zig 0.16、ARM64 JIT、KW_SMP=0、KW_RELEASE=1。保留原有可选渲染资源、288 MiB 内存、Alpine EROFS 和 AgentC。')
 .replaceAll(before.unkernelCommit,upstream).replaceAll('294f213','a4099b4'))
write('README.md',read('README.md').replaceAll(before.unkernelCommit,upstream).replaceAll('294f213','a4099b4')
 .replace('2026 年 12 月 15 日','2026 年 12 月 26 日')
 .replace('## 0.14.0','## 0.15.0 · Linux 7.4\n\n更新内核和浏览器 SDK。保留定制 Alpine、AgentC、单核和 288 MiB 内存。请先备份工作区，在原地址和端口成套更新。旧快照只能恢复对话和文件，无法恢复内存、进程和临时目录。\n\n## 0.14.0'))
console.log({kernel,upstream,release,guest:before.imageHash,agent:before.agentHash})
write('QA.md',read('QA.md').replace('## 0.14.0','## 0.15.0 内核升级验收\n\n通过同一运行器上的 tests/runtime-bench.mjs 和 tests/scan-bench.mjs 采集性能，tests/compare-runtime.mjs 汇总。旧版本固定为 a911ebe。tests/upgrade.mjs 以 --changed-stamp 检查旧快照仅恢复文件和对话。使用本地协议测试端点，不含外部模型推理。\n\n## 0.14.0'))
