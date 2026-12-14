#!/bin/sh
set -eu
cd "$(dirname "$0")/../launcher"
GO=${GO:-go}
export CGO_ENABLED=0 GOARCH=amd64
"$GO" test ./...
GOOS=linux "$GO" build -buildvcs=false -trimpath -ldflags="-s -w" -o ../workbench-linux .
GOOS=windows "$GO" build -buildvcs=false -trimpath -ldflags="-s -w" -o ../workbench.exe .
