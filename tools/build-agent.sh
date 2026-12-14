#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
src=${1:?Pass the local AgentC git checkout}
mkdir -p "$here/public/runtime"
rev=8fabe5707277c1ec75afba03cf0cbf4bc5b39a18
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$src" archive "$rev" | tar -xf - -C "$tmp"
cd "$tmp"
patch -p1 < "$here/tools/agentc-core.patch"
make -j4 release CC="clang --target=aarch64-linux-gnu -fuse-ld=lld -Wno-unused-command-line-argument" ARCH_FLAGS=-fno-pic OUT=build/guest
cp build/guest "$here/public/runtime/agentc"
