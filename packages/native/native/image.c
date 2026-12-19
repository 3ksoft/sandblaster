// Image decoding for chg. glTF core allows PNG and JPEG (stb_image);
// EXT_texture_webp adds WebP (libwebp), which TRELLIS models use.
#include "image.h"

#include <limits.h>
#include <stdlib.h>
#include <string.h>

#include <webp/decode.h>

#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#define STBI_NO_STDIO
#define STBI_NO_LINEAR
#define STBI_NO_HDR
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
// Static keeps stbi_* out of the executable's symbols; the loaders this file
// does not call are then unused.
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#include <stb_image.h>
#pragma GCC diagnostic pop

enum { DECODER_STB = 1, DECODER_WEBP = 2 };

static int is_webp(const uint8_t *data, size_t len) {
  return len >= 12 && memcmp(data, "RIFF", 4) == 0 && memcmp(data + 8, "WEBP", 4) == 0;
}

ChgImage *chg_image_decode_rgba(const uint8_t *data, size_t len, const char **error) {
  int width = 0, height = 0;
  uint8_t *rgba = NULL;
  int decoder;
  if (is_webp(data, len)) {
    WebPBitstreamFeatures features;
    if (WebPGetFeatures(data, len, &features) != VP8_STATUS_OK) {
      *error = "webp: invalid bitstream";
      return NULL;
    }
    if (features.has_animation) {
      *error = "webp: animated images are not supported";
      return NULL;
    }
    rgba = WebPDecodeRGBA(data, len, &width, &height);
    if (!rgba) {
      *error = "webp: decoding failed";
      return NULL;
    }
    decoder = DECODER_WEBP;
  } else {
    if (len > INT_MAX) {
      *error = "image: input is larger than 2 GiB";
      return NULL;
    }
    int channels = 0;
    rgba = stbi_load_from_memory(data, (int)len, &width, &height, &channels, 4);
    if (!rgba) {
      // "unknown image type" for anything that is not PNG or JPEG.
      *error = stbi_failure_reason();
      return NULL;
    }
    decoder = DECODER_STB;
  }
  ChgImage *image = malloc(sizeof *image);
  if (!image) {
    if (decoder == DECODER_WEBP) WebPFree(rgba);
    else stbi_image_free(rgba);
    *error = "image: out of memory";
    return NULL;
  }
  image->width = (uint32_t)width;
  image->height = (uint32_t)height;
  image->rgba = rgba;
  image->decoder = decoder;
  return image;
}

void chg_image_destroy(ChgImage *image) {
  if (!image) return;
  if (image->decoder == DECODER_WEBP) WebPFree(image->rgba);
  else stbi_image_free(image->rgba);
  free(image);
}
