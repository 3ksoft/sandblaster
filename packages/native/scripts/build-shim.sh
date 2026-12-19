#!/usr/bin/env bash
# Compile native/chg.c and native/image.c against the vendored Dawn headers and
# image decoders into build/libchg.a.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
"$ROOT/scripts/fetch-dawn.sh"
"$ROOT/scripts/fetch-codecs.sh"
mkdir -p "$ROOT/build"
for name in chg image; do
  "${CC:-clang}" -std=c17 -O2 -fPIC -Wall -Wextra -Werror \
    -I "$ROOT/vendor/dawn/include" -I "$ROOT/vendor/stb" -I "$ROOT/vendor/libwebp/include" \
    -c "$ROOT/native/$name.c" -o "$ROOT/build/$name.o"
done
rm -f "$ROOT/build/libchg.a"
ar rcs "$ROOT/build/libchg.a" "$ROOT/build/chg.o" "$ROOT/build/image.o"
echo "build-shim: $ROOT/build/libchg.a"
