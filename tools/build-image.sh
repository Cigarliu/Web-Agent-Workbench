#!/bin/sh
# Build the guest from the exact Alpine ARM64 base used by Agent Workbench 0.7.
# Only the release maintainer needs the old input. Nothing is installed at runtime.
set -eu
export LC_ALL=C
dir=$(CDPATH='' cd -- "$(dirname "$0")" && pwd)
[ "$#" = 3 ] || { echo "Usage: $0 old-alpine.erofs verified-apk-directory new-image.erofs" >&2; exit 2; }
src=$(realpath "$1")
pack=$(realpath "$2")
out=$(realpath -m "$3")
[ ! -e "$out" ] || { echo "Output already exists" >&2; exit 2; }
echo "e045081021e8c5c8b7c67300b89ccc86ab0a3a595fd9637e0426d8fcb1a78cb0  $src" | sha256sum -c -
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
cp "$src" original.erofs
fsck.erofs --extract=root --no-preserve-owner --preserve-perms original.erofs
while read -r hash name; do cp "$pack/$name" "$name"; done < "$dir/image-additions.sha256"
sha256sum -c "$dir/image-additions.sha256"
guest_apk() {
  "${APK:-apk}" --root "$tmp/root" --arch aarch64 --no-network --no-scripts "$@"
}
guest_apk del python3 python3-pyc python3-pycache-pyc0 python3-ndbm pyc mpdecimal gdbm libexpat libffi libpanelw libbz2 xz-libs libgcc libstdc++
guest_apk add --force-non-repository --no-chown quick*.apk openssl*.apk lib*.apk netcat*.apk tcc-0*.apk tcc-libs-0*.apk
# Keep the native compiler and its shared library registered in apk. Stage just
# the dynamic C development files from pinned, signed Alpine packages.
mkdir devel
for f in tcc-dev-*.apk tcc-libs-static*.apk musl-dev*.apk; do
  "${APK:-apk}" --root "$tmp/root" --arch aarch64 --no-network verify "$f"
  tar --warning=no-unknown-keyword -xzf "$f" -C devel usr
done
cp -a devel/usr/include root/usr/
for name in crt1.o crti.o crtn.o Scrt1.o libc.so libm.a libdl.a libpthread.a tcc; do
  cp -a "devel/usr/lib/$name" root/usr/lib/
done
test -f root/usr/lib/tcc/libtcc1.a
test -f root/usr/include/stdio.h
test -x root/usr/bin/tcc
# The installed sqlite3 CLI already contains the engine.
guest_apk del sqlite-libs
sed -i 's/><Q1.*$//' root/etc/apk/world
awk '/^P:/{p=substr($0,3)} /^V:/{v=substr($0,3)} /^L:/{print p, v, substr($0,3)}' root/lib/apk/db/installed | diff - "$dir/../notices/alpine-packages.txt"
cat >root/home/user/README <<'TXT'
Agent Workbench 0.9 on Unkernel Alpine ARM64
/workspace   Your files. Use regular files for persistence.
/input       Original attachments, read only.
Run qjs --std for JavaScript and tcc -run for C. Use tcc -o program source.c to keep an executable.
Also available: file, jq, sqlite3, busybox, openssl, ssh.
Network access depends on the current session. Closing the page stops guest processes.
TXT
printf '%s\n' alpine-3.24.4-wb09 >root/usr/lib/kw-image
tar --sort=name --numeric-owner --owner=0 --group=0 --exclude=./home/user -C root -cf root.tar .
tar --sort=name --numeric-owner --owner=1000 --group=1000 -C root -rf root.tar ./home/user
mkfs.erofs -Lkwroot -T1797206400 -U4c70f81b-1551-45ca-81ea-33e1765e5069 --tar=f -zzstd,level=16 -C65536 -Efragments,dedupe --quiet --workers=1 out.erofs root.tar
test "$(stat -c %s out.erofs)" -lt 50000000
node --input-type=module <<'JS'
import {readFileSync,writeFileSync} from 'node:fs'
const image=readFileSync('out.erofs')
const header=readFileSync('original.erofs').subarray(0,128)
header.writeBigUInt64LE(BigInt(image.length),16)
header.writeBigUInt64LE(2097152n,24)
header.fill(0,64)
header.write('alpine-3.24.4-wb09',64)
header.copy(image)
writeFileSync('out.erofs',image)
JS
fsck.erofs out.erofs
cp out.erofs "$out"
sha256sum "$out"
