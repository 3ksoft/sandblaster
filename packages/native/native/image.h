// Image decoding for chg: PNG and JPEG through stb_image, WebP through libwebp.
#ifndef CHG_IMAGE_H
#define CHG_IMAGE_H

#include <stddef.h>
#include <stdint.h>

typedef struct ChgImage {
  uint32_t width;
  uint32_t height;
  // width * height * 4 bytes of RGBA8, rows top to bottom, straight alpha.
  uint8_t *rgba;
  int decoder;
} ChgImage;

// Decodes an encoded image into RGBA8. Returns NULL and points *error at a
// static message when the bytes are not a supported, valid image.
ChgImage *chg_image_decode_rgba(const uint8_t *data, size_t len, const char **error);

void chg_image_destroy(ChgImage *image);

#endif
