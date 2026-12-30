#!/usr/bin/env bash
# Only the two musl loaders go into /kw/layer. BusyBox is an external QA input.
set -euo pipefail
umask 022
out=${1:?output directory}
mkdir -p "$out/root/kw/layer/lib"
for arch in x86_64 x86; do
  case "$arch" in
    x86_64) machine=x86_64; hash=cdaa38cb8de3537967ee5b6c9b6cd00cc962da2b018e6eea48696bb274923012 ;;
    x86) machine=i386; hash=df793865bf166c10acaad3a4d5d40498f9ee3f89fa405d39c7f540464fb3b0c1 ;;
  esac
  file=alpine-minirootfs-3.24.4-$arch.tar.gz
  input=${WB_ALPINE_CACHE:-$out}/$file
  if [[ ! -f "$input" ]]; then
    curl --fail --location --retry 3 "https://dl-cdn.alpinelinux.org/alpine/v3.24/releases/$arch/$file" -o "$input"
  fi
  echo "$hash  $input" | sha256sum -c -
  loader="ld-musl-$machine.so.1"
  tar -xOzf "$input" "./lib/$loader" > "$out/root/kw/layer/lib/$loader"
  chmod 755 "$out/root/kw/layer/lib/$loader"
  ln -sfn "$loader" "$out/root/kw/layer/lib/libc.musl-$arch.so.1"
  tar -xOzf "$input" ./bin/busybox > "$out/busybox-$machine"
done
