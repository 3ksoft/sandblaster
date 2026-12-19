#!/usr/bin/env bash
set -euo pipefail

# Dawn loads libvulkan.so.1 at runtime. Keep the executable runnable outside nix shell.
if [[ -d /run/current-system ]]; then
  loader=$(nix build --no-link --print-out-paths 'nixpkgs#vulkan-loader^out')
  export NIX_LDFLAGS="-rpath $loader/lib ${NIX_LDFLAGS:-}"
fi
scriptc build examples/terminal.ts --ffi ffi.json -o build/terminal
