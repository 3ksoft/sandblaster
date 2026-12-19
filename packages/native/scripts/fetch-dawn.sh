#!/usr/bin/env bash
# Fetch the pinned prebuilt Dawn release (static libwebgpu_dawn.a + headers)
# into vendor/dawn. Google publishes these on github.com/google/dawn/releases;
# bump DAWN_TAG / DAWN_COMMIT / DAWN_SHA256 together.
set -euo pipefail

DAWN_TAG="v20260923.214225"
DAWN_COMMIT="9de0fd67086127228e8aa28e69616da37220cfc3"
DAWN_SHA256="5bf3607197b7b8579b4f51bef889d1a9ebf6a183d17da97d354e6009f2f1afd5"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) PLATFORM="ubuntu-latest" ;;
  *) echo "fetch-dawn: no pinned prebuilt for $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/vendor/dawn"
STAMP="$DEST/.release"
NAME="Dawn-${DAWN_COMMIT}-${PLATFORM}-Release"

if [[ -f "$STAMP" && "$(cat "$STAMP")" == "$DAWN_TAG $NAME" &&
      -f "$DEST/include/webgpu/webgpu.h" && -f "$DEST/lib64/libwebgpu_dawn.a" ]]; then
  echo "fetch-dawn: $DAWN_TAG already in vendor/dawn"
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
URL="https://github.com/google/dawn/releases/download/${DAWN_TAG}/${NAME}.tar.gz"
echo "fetch-dawn: downloading $URL"
curl -fL --retry 3 -o "$TMP/dawn.tar.gz" "$URL"
echo "${DAWN_SHA256}  $TMP/dawn.tar.gz" | sha256sum -c --quiet -

# Only the monolithic static library and the headers are needed; the tarball
# also carries per-component tint archives and tools.
tar -xzf "$TMP/dawn.tar.gz" -C "$TMP" "$NAME/include" "$NAME/lib64/libwebgpu_dawn.a"
rm -rf "$DEST"
mkdir -p "$DEST"
mv "$TMP/$NAME/include" "$TMP/$NAME/lib64" "$DEST/"
echo "$DAWN_TAG $NAME" > "$STAMP"
echo "fetch-dawn: installed $DAWN_TAG into vendor/dawn"
