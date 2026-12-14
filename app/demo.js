export async function sample(wb) {
  const source = String.raw`
 let filename='squares.csv'
 for(let n=1; os.stat(filename)[0]; n++) filename='squares-'+n+'.csv'
 const f=std.open(filename,'w')
 if (!f) throw Error('无法创建文件')
 f.puts('\uFEFF整数,平方\r\n')
 for(let n=1;n<=20;n++) f.puts(n+','+n*n+'\r\n')
 if(f.close()) throw Error('无法保存文件')
 print(filename)
 `
  const result = await wb.exec('qjs', ['--std', '-e', source])
  if (result.exitCode !== 0) throw Error('示例运行失败。' + result.stderr)
  wb.toast('QuickJS 已生成 ' + result.stdout.trim())
  return '/workspace/' + result.stdout.trim()
}

import cSource from '../examples/scan.c?raw'

// Invoked by a button. The SDK, prompts and model never need to know this example.
export async function tinyDemo(wb) {
  const script = String.raw`
set -eu
folder=$(mktemp -d /workspace/tiny-XXXXXX)
cd "$folder"
cat >scan.c
tcc scan.c -o scan
qjs --std -e '
const buf=new ArrayBuffer(65536*8)
const view=new DataView(buf)
for(let i=0;i<65536;i++) {
  view.setUint32(i*8,(i*31)%1024,true)
  view.setUint32(i*8+4,(i*7+13)%1000,true)
}
const f=std.open("pairs.bin","wb")
if(!f || f.write(buf,0,buf.byteLength)!==buf.byteLength || f.close()) throw Error("write failed")
'
a=$(./scan pairs.bin 17)
b=$(./scan pairs.bin 20)
test "$a" = 34944 && test "$b" = 33592 || exit 7
printf 'TinyCC 编译和两次查询均已通过\n\n数据量    65,536 条 · 512 KiB\n键 17     合计 %s\n键 20     合计 %s\n\n程序类型\n' "$a" "$b" >result.txt
file -b scan >> result.txt
printf '\n在本次对话的终端里复用\ncd %s\n./scan pairs.bin 17\n\n换个键试试，例如 ./scan pairs.bin 42\n查看源码可打开同一目录中的 scan.c。\n' "$folder" >>result.txt
printf '%s/result.txt\n' "$folder"
`
  const r = await wb.exec('sh', ['-c', script], { input: cSource })
  if (r.exitCode !== 0) throw Error('TinyCC 示例未完成。' + (r.stderr || r.exitCode))
  wb.toast('已编译并核对两次查询结果')
  return r.stdout.trim()
}
