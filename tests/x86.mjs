// Exercise real Linux executables through the installed SDK, without a shell emulator.
import { harness } from './harness.mjs'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir=mkdtempSync(join(tmpdir(),'wb-elf-'))
try {
  execFileSync('bash',['tools/vendor/x86.sh',dir],{stdio:'inherit'})
  const files=[]
  for(const [arch,bits,machine] of [['x86_64',64,62],['i386',32,3]]) {
    // A hot integer loop and a distinct Linux exit syscall per ISA.
    const exit=bits===64 ? 'mov $60,%eax; mov %ebx,%edi; syscall' : 'mov $1,%eax; int $0x80'
    const asm='.global _start\n_start: mov $500000,%ecx; xor %ebx,%ebx\n1: add $3,%ebx; dec %ecx; jnz 1b\n'+
      'cmp $1500000,%ebx; jne 2f; mov $37,%ebx; jmp 3f\n2: mov $42,%ebx\n3: '+exit+'\n'
    execFileSync('as',['--'+bits,'-o',join(dir,'probe.o'),'-'],{input:asm})
    execFileSync('ld',['-m',bits===64?'elf_x86_64':'elf_i386','-static','-o',join(dir,'static-'+arch),join(dir,'probe.o')])
    for(const name of ['static-'+arch,'busybox-'+arch]) {
      const bytes=readFileSync(join(dir,name))
      assert.equal(bytes.readUInt32LE(),0x464c457f)
      assert.equal(bytes.readUInt16LE(18),machine)
      assert.equal(bytes[4],bits===64?2:1)
      if(name.startsWith('busybox')) assert(bytes.includes('/lib/ld-musl-'+arch+'.so.1'))
      files.push([name,bytes.toString('base64')])
    }
  }
  await harness(async ({page,site})=>{
    await page.goto(site+'minimal.html')
    const result=await page.evaluate(async files=>{
      const a=(await import('./minimal.js')).agent
      if(a.getNetwork().mode!=='off') throw Error('expected offline guest')
      await a.attach(files.map(([n,b])=>new File([Uint8Array.from(atob(b),ch=>ch.charCodeAt(0))],n)))
      async function run(script) {
        const r=await a.exec('sh',['-ec',script])
        if(r.exitCode) throw Error(script+' => '+r.exitCode+' '+r.stderr+' '+r.stdout)
        return r.stdout.trim()
      }
      const out=[]
      await run('test ! -e /proc/sys/fs/binfmt_misc/x86_64; test ! -e /proc/sys/fs/binfmt_misc/i386; test -x /lib/ld-musl-x86_64.so.1; test -x /lib/ld-musl-i386.so.1')
      for(const arch of ['x86_64','i386']) {
        const d='/tmp/'+arch
        await run('mkdir '+d+'; cp /input/busybox-'+arch+' '+d+'/busybox; cp /input/static-'+arch+' '+d+'/probe; chmod 755 '+d+'/*')
      }
      const check=async()=>{
        for(const arch of ['x86_64','i386']) {
          const d='/tmp/'+arch
          const probe=await a.exec(d+'/probe',[])
          if(probe.exitCode!==37) throw Error(arch+' static: '+probe.exitCode+' '+probe.stderr)
          const value=await run(d+'/busybox echo '+arch+' | '+d+'/busybox tr a-z A-Z; '+d+'/busybox id -u; uname -m')
          if(value!==arch.toUpperCase()+'\n1000\naarch64') throw Error(arch+' output: '+value)
          out.push([arch,probe.exitCode,value])
        }
      }
      await check()
      const snapshot=await a.createSnapshot('x86')
      await run('rm -rf /tmp/x86_64 /tmp/i386')
      await a.restoreSnapshot(snapshot.id)
      await check()
      await a.deleteSnapshot(snapshot.id)
      return out
    },files)
    assert.equal(result.length,4)
    console.log('PASS static loop, dynamic musl BusyBox, pipe, uid 1000 and ARM64 after exec, before/after snapshot',JSON.stringify(result))
  })
} finally { rmSync(dir,{recursive:true,force:true}) }
