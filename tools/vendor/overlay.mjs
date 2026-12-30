// Append a second newc archive, like Unkernel's own base-test.cpio.
// Keep the kernel, boot arguments, disk template and custom EROFS intact.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, chmodSync, copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
const src = resolve(process.argv[2]), dir = resolve(process.argv[3])
const { bundle, sections, kernelInfo } = await import(pathToFileURL(src + '/kernel/tools/bundle.mjs'))
const path = src + '/dist/unkernel.wasm'
const wasm = readFileSync(path)
const info = kernelInfo(wasm)
assert.equal(info.smp, false)
assert.equal(info.abi, 10)
const module = new WebAssembly.Module(wasm)
const get = name => {
  const parts = WebAssembly.Module.customSections(module, 'unkernel.' + name)
  assert.equal(parts.length, 1)
  return Buffer.from(parts[0])
}
const initrd = get('initrd')
assert.equal(initrd.subarray(0, 6).toString(), '070701')
assert(!initrd.includes('kw/layer/lib/ld-musl-'))
const opts = { cmdline: get('cmdline').toString(), datadisk: get('datadisk'), gzip: false }
assert(Buffer.from(bundle(wasm, initrd, opts).bytes).equals(wasm), 'unexpected bundle extension')
// The old Alpine /etc/kw-binfmt.sh would hand x86 ELF files to QEMU
// before the kernel's own ABI handler. Replace only its registration script.
const etc=dir+'/root/kw/layer/etc'
mkdirSync(etc,{recursive:true})
copyFileSync(src+'/guest/distro/alpine/rootfs/etc/kw-binfmt.sh',etc+'/kw-binfmt.sh')
chmodSync(etc+'/kw-binfmt.sh',0o755)
execFileSync('python3', [src + '/guest/tools/mkcpio.py', dir + '/root', dir + '/x86.cpio'])
const layer = readFileSync(dir + '/x86.cpio')
for (const arch of ['x86_64','i386']) assert(layer.includes('kw/layer/lib/ld-musl-' + arch + '.so.1'))
const { bytes, kernelBytes } = bundle(wasm, Buffer.concat([initrd, layer]), opts)
assert.equal(kernelBytes, sections(wasm).find(s=>s.name === 'unkernel.initrd').start)
assert(wasm.subarray(0,kernelBytes).equals(bytes.subarray(0,kernelBytes)))
console.log({info, kernelBytes, layerBytes:layer.length, total:bytes.length})
writeFileSync(path,bytes)
