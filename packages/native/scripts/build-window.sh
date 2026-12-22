#!/usr/bin/env bash
set -euo pipefail
./scripts/fetch-dawn.sh
mkdir -p build
if [[ -d /run/current-system ]]; then
  headers=$(nix build --no-link --print-out-paths 'nixpkgs#sdl3^dev')
  sdl=$(nix build --no-link --print-out-paths 'nixpkgs#sdl3^lib')
  loader=$(nix build --no-link --print-out-paths 'nixpkgs#vulkan-loader^out')
  flags=(-I"$headers/include" -L"$sdl/lib" -Wl,-rpath,"$sdl/lib:$loader/lib" -lSDL3)
else
  read -ra flags <<< "$(pkg-config --cflags --libs sdl3)"
fi
"${CXX:-clang++}" -std=c++20 -Wall -Wextra -Werror -O2 -shared -fPIC -Ivendor/dawn/include \
  native/window.cpp vendor/dawn/lib64/libwebgpu_dawn.a "${flags[@]}" -pthread -ldl -o build/window.so
