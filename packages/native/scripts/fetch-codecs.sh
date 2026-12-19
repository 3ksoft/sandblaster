#!/usr/bin/env bash
# Vendor the image decoders behind chg_image_decode into vendor/:
#  - stb_image.h (PNG, JPEG), one pinned header checked against its SHA-256;
#  - libwebp (WebP), the pinned tag from chromium.googlesource.com, checked
#    against its commit and built as the static decoder-only libwebpdecoder.a.
# Building libwebp needs cmake (and ninja when available) next to clang.
set -euo pipefail

STB_COMMIT="21866938dc8288aec83f31bb02e655a0d3847cd7"
STB_SHA256="dfc2aadda6295f67f677587773f25e5bf8c8ad427ed0db7c518525c91e72e020"
WEBP_TAG="v1.6.0"
WEBP_COMMIT="4fa21912338357f89e4fd51cf2368325b59e9bd9"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP=""
trap '[[ -n "$TMP" ]] && rm -rf "$TMP"' EXIT

STB="$ROOT/vendor/stb"
if [[ -f "$STB/.release" && "$(cat "$STB/.release")" == "$STB_COMMIT" && -f "$STB/stb_image.h" ]]; then
  echo "fetch-codecs: stb_image ${STB_COMMIT:0:7} already in vendor/stb"
else
  TMP="$(mktemp -d)"
  URL="https://raw.githubusercontent.com/nothings/stb/${STB_COMMIT}/stb_image.h"
  echo "fetch-codecs: downloading $URL"
  curl -fsSL --retry 3 -o "$TMP/stb_image.h" "$URL"
  echo "${STB_SHA256}  $TMP/stb_image.h" | sha256sum -c --quiet -
  rm -rf "$STB"
  mkdir -p "$STB"
  mv "$TMP/stb_image.h" "$STB/stb_image.h"
  echo "$STB_COMMIT" > "$STB/.release"
  rm -rf "$TMP"
  TMP=""
fi

WEBP="$ROOT/vendor/libwebp"
if [[ -f "$WEBP/.release" && "$(cat "$WEBP/.release")" == "$WEBP_TAG $WEBP_COMMIT" &&
      -f "$WEBP/lib/libwebpdecoder.a" && -f "$WEBP/include/webp/decode.h" ]]; then
  echo "fetch-codecs: libwebp $WEBP_TAG already in vendor/libwebp"
  exit 0
fi
if ! command -v cmake >/dev/null; then
  echo "fetch-codecs: building libwebp needs cmake, e.g. nix shell nixpkgs#cmake nixpkgs#ninja" >&2
  exit 1
fi
TMP="$(mktemp -d)"
echo "fetch-codecs: cloning libwebp $WEBP_TAG"
git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$WEBP_TAG" \
  https://chromium.googlesource.com/webm/libwebp "$TMP/src"
HEAD="$(git -C "$TMP/src" rev-parse HEAD)"
if [[ "$HEAD" != "$WEBP_COMMIT" ]]; then
  echo "fetch-codecs: libwebp $WEBP_TAG is $HEAD, expected $WEBP_COMMIT" >&2
  exit 1
fi
GENERATOR=()
if command -v ninja >/dev/null; then GENERATOR=(-G Ninja); fi
cmake -S "$TMP/src" -B "$TMP/build" "${GENERATOR[@]}" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_C_COMPILER="${CC:-clang}" \
  -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
  -DBUILD_SHARED_LIBS=OFF \
  -DWEBP_BUILD_ANIM_UTILS=OFF -DWEBP_BUILD_CWEBP=OFF -DWEBP_BUILD_DWEBP=OFF \
  -DWEBP_BUILD_GIF2WEBP=OFF -DWEBP_BUILD_IMG2WEBP=OFF -DWEBP_BUILD_VWEBP=OFF \
  -DWEBP_BUILD_WEBPINFO=OFF -DWEBP_BUILD_WEBPMUX=OFF -DWEBP_BUILD_LIBWEBPMUX=OFF \
  -DWEBP_BUILD_EXTRAS=OFF >/dev/null
cmake --build "$TMP/build" --target webpdecoder >/dev/null
rm -rf "$WEBP"
mkdir -p "$WEBP/lib" "$WEBP/include/webp"
cp "$TMP/build/libwebpdecoder.a" "$WEBP/lib/"
cp "$TMP/src/src/webp/decode.h" "$TMP/src/src/webp/types.h" "$WEBP/include/webp/"
cp "$TMP/src/COPYING" "$WEBP/COPYING"
echo "$WEBP_TAG $WEBP_COMMIT" > "$WEBP/.release"
echo "fetch-codecs: libwebp $WEBP_TAG -> vendor/libwebp"
