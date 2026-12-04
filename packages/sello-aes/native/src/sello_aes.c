/*
 * sello_aes.c — shim de AES-256-GCM sobre EVP de OpenSSL 3.
 *
 * El shim posee toda la memoria temporal y no conserva punteros después de la
 * llamada. La salida cruza como texto hexadecimal para que PenguScript no
 * necesite `raw<T>` ni libere memoria nativa. Es código nativo: no promete
 * memoria segura ni sustituye a las garantías de OpenSSL.
 */

#include "sello_aes.h"

#include <limits.h>
#include <stdint.h>
#include <stdlib.h>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/opensslv.h>

#define SELLO_AES_KEY_BYTES 32
#define SELLO_AES_NONCE_BYTES 12
#define SELLO_AES_TAG_BYTES 16

static sello_aes_status ok_status(size_t needed) {
  sello_aes_status status;
  status.ok = 1;
  status.kind = SELLO_AES_OK;
  status.needed = needed;
  return status;
}

static sello_aes_status error_status(int kind) {
  sello_aes_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static int slice_ok(const char *data, size_t len) {
  return len == 0 || data != NULL;
}

/* Longitud hexadecimal, incluido el NUL, sin desbordar `size_t`. */
static int hex_size(size_t binary_len, size_t *out) {
  if (binary_len > (SIZE_MAX - 1) / 2) return 0;
  *out = binary_len * 2 + 1;
  return 1;
}

static int hex_write(const unsigned char *data, size_t len, char *out,
                     size_t cap) {
  static const char digits[] = "0123456789abcdef";
  size_t needed = 0;
  size_t i = 0;

  if (!hex_size(len, &needed)) return 0;
  if (out == NULL || cap < needed) return 0;
  while (i < len) {
    out[i * 2] = digits[(data[i] >> 4) & 0x0F];
    out[i * 2 + 1] = digits[data[i] & 0x0F];
    i += 1;
  }
  out[len * 2] = '\0';
  return 1;
}

static int aad_update(EVP_CIPHER_CTX *ctx, const char *aad, size_t aad_len,
                      int encrypt) {
  size_t offset = 0;

  while (offset < aad_len) {
    size_t chunk = aad_len - offset;
    int written = 0;
    int ok;
    if (chunk > (size_t)INT_MAX) chunk = (size_t)INT_MAX;
    if (encrypt) {
      ok = EVP_EncryptUpdate(ctx, NULL, &written,
                             (const unsigned char *)aad + offset, (int)chunk);
    } else {
      ok = EVP_DecryptUpdate(ctx, NULL, &written,
                             (const unsigned char *)aad + offset, (int)chunk);
    }
    if (ok != 1 || written < 0) return 0;
    offset += chunk;
  }
  return 1;
}

static int encrypt_update(EVP_CIPHER_CTX *ctx, const char *plaintext,
                          size_t plaintext_len, unsigned char *out,
                          size_t *produced) {
  size_t offset = 0;

  while (offset < plaintext_len) {
    size_t chunk = plaintext_len - offset;
    int written = 0;
    if (chunk > (size_t)INT_MAX) chunk = (size_t)INT_MAX;
    if (EVP_EncryptUpdate(ctx, out + *produced, &written,
                          (const unsigned char *)plaintext + offset,
                          (int)chunk) != 1) {
      return 0;
    }
    if (written < 0) return 0;
    *produced += (size_t)written;
    offset += chunk;
  }
  return 1;
}

static int decrypt_update(EVP_CIPHER_CTX *ctx, const char *ciphertext,
                          size_t ciphertext_len, unsigned char *out,
                          size_t *produced) {
  size_t offset = 0;

  while (offset < ciphertext_len) {
    size_t chunk = ciphertext_len - offset;
    int written = 0;
    if (chunk > (size_t)INT_MAX) chunk = (size_t)INT_MAX;
    if (EVP_DecryptUpdate(ctx, out + *produced, &written,
                          (const unsigned char *)ciphertext + offset,
                          (int)chunk) != 1) {
      return 0;
    }
    if (written < 0) return 0;
    *produced += (size_t)written;
    offset += chunk;
  }
  return 1;
}

int sello_aes_backend_major(void) {
  return OPENSSL_VERSION_MAJOR;
}

const char *sello_aes_backend_version(void) {
  return OpenSSL_version(OPENSSL_VERSION);
}

sello_aes_status sello_aes_seal_measure(const char *plaintext,
                                        size_t plaintext_len) {
  size_t binary_len = 0;
  size_t needed = 0;

  if (!slice_ok(plaintext, plaintext_len)) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }
  if (plaintext_len > SIZE_MAX - SELLO_AES_TAG_BYTES) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  binary_len = plaintext_len + SELLO_AES_TAG_BYTES;
  if (!hex_size(binary_len, &needed)) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  return ok_status(needed);
}

sello_aes_status sello_aes_seal(const char *key, size_t key_len,
                                const char *nonce, size_t nonce_len,
                                const char *aad, size_t aad_len,
                                const char *plaintext, size_t plaintext_len,
                                char *out, size_t cap) {
  EVP_CIPHER_CTX *ctx = NULL;
  unsigned char *cipher = NULL;
  unsigned char tag[SELLO_AES_TAG_BYTES];
  size_t produced = 0;
  size_t binary_len = 0;
  size_t needed = 0;
  int written = 0;
  int ok = 0;

  if (key_len != SELLO_AES_KEY_BYTES) {
    return error_status(SELLO_AES_INVALID_KEY);
  }
  if (nonce_len != SELLO_AES_NONCE_BYTES) {
    return error_status(SELLO_AES_INVALID_NONCE);
  }
  if (!slice_ok(key, key_len) || !slice_ok(nonce, nonce_len) ||
      !slice_ok(aad, aad_len) || !slice_ok(plaintext, plaintext_len)) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }
  if (plaintext_len > SIZE_MAX - SELLO_AES_TAG_BYTES) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  binary_len = plaintext_len + SELLO_AES_TAG_BYTES;
  if (!hex_size(binary_len, &needed)) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  if (out == NULL || cap < needed) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }

  cipher = (unsigned char *)malloc(plaintext_len == 0 ? 1 : plaintext_len);
  if (cipher == NULL) return error_status(SELLO_AES_BACKEND_FAILURE);

  ctx = EVP_CIPHER_CTX_new();
  if (ctx == NULL) {
    free(cipher);
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }

  if (EVP_EncryptInit_ex(ctx, EVP_aes_256_gcm(), NULL, NULL, NULL) != 1) goto done;
  if (EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN,
                          (int)SELLO_AES_NONCE_BYTES, NULL) != 1) {
    goto done;
  }
  if (EVP_EncryptInit_ex(ctx, NULL, NULL, (const unsigned char *)key,
                         (const unsigned char *)nonce) != 1) {
    goto done;
  }
  if (!aad_update(ctx, aad, aad_len, 1)) goto done;
  if (!encrypt_update(ctx, plaintext, plaintext_len, cipher, &produced)) goto done;
  if (EVP_EncryptFinal_ex(ctx, cipher + produced, &written) != 1) goto done;
  if (written != 0) goto done;
  if (EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_GET_TAG, SELLO_AES_TAG_BYTES,
                          tag) != 1) {
    goto done;
  }
  if (produced != plaintext_len) goto done;
  if (!hex_write(cipher, produced, out, cap)) goto done;
  if (!hex_write(tag, SELLO_AES_TAG_BYTES, out + produced * 2,
                 cap - produced * 2)) {
    goto done;
  }
  ok = 1;

done:
  EVP_CIPHER_CTX_free(ctx);
  if (cipher != NULL) {
    OPENSSL_cleanse(cipher, plaintext_len);
    free(cipher);
  }
  if (!ok) return error_status(SELLO_AES_BACKEND_FAILURE);
  return ok_status(needed);
}

sello_aes_status sello_aes_open_measure(const char *ciphertext,
                                        size_t ciphertext_len,
                                        const char *tag, size_t tag_len) {
  size_t needed = 0;

  if (tag_len != SELLO_AES_TAG_BYTES) {
    return error_status(SELLO_AES_INVALID_TAG);
  }
  if (!slice_ok(ciphertext, ciphertext_len) || !slice_ok(tag, tag_len)) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }
  if (!hex_size(ciphertext_len, &needed)) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  return ok_status(needed);
}

sello_aes_status sello_aes_open(const char *key, size_t key_len,
                               const char *nonce, size_t nonce_len,
                               const char *aad, size_t aad_len,
                               const char *ciphertext, size_t ciphertext_len,
                               const char *tag, size_t tag_len,
                               char *out, size_t cap) {
  EVP_CIPHER_CTX *ctx = NULL;
  unsigned char *plaintext = NULL;
  size_t produced = 0;
  size_t needed = 0;
  int written = 0;
  int ok = 0;
  int authenticated = 0;

  if (key_len != SELLO_AES_KEY_BYTES) {
    return error_status(SELLO_AES_INVALID_KEY);
  }
  if (nonce_len != SELLO_AES_NONCE_BYTES) {
    return error_status(SELLO_AES_INVALID_NONCE);
  }
  if (tag_len != SELLO_AES_TAG_BYTES) {
    return error_status(SELLO_AES_INVALID_TAG);
  }
  if (!slice_ok(key, key_len) || !slice_ok(nonce, nonce_len) ||
      !slice_ok(aad, aad_len) || !slice_ok(ciphertext, ciphertext_len) ||
      !slice_ok(tag, tag_len)) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }
  if (!hex_size(ciphertext_len, &needed)) {
    return error_status(SELLO_AES_INPUT_TOO_LARGE);
  }
  if (out == NULL || cap < needed) {
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }

  plaintext = (unsigned char *)malloc(ciphertext_len == 0 ? 1 : ciphertext_len);
  if (plaintext == NULL) return error_status(SELLO_AES_BACKEND_FAILURE);

  ctx = EVP_CIPHER_CTX_new();
  if (ctx == NULL) {
    free(plaintext);
    return error_status(SELLO_AES_BACKEND_FAILURE);
  }

  if (EVP_DecryptInit_ex(ctx, EVP_aes_256_gcm(), NULL, NULL, NULL) != 1) goto done;
  if (EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_IVLEN,
                          (int)SELLO_AES_NONCE_BYTES, NULL) != 1) {
    goto done;
  }
  if (EVP_DecryptInit_ex(ctx, NULL, NULL, (const unsigned char *)key,
                         (const unsigned char *)nonce) != 1) {
    goto done;
  }
  if (!aad_update(ctx, aad, aad_len, 0)) goto done;
  if (!decrypt_update(ctx, ciphertext, ciphertext_len, plaintext, &produced)) {
    goto done;
  }
  if (EVP_CIPHER_CTX_ctrl(ctx, EVP_CTRL_GCM_SET_TAG, SELLO_AES_TAG_BYTES,
                          (void *)tag) != 1) {
    goto done;
  }
  if (EVP_DecryptFinal_ex(ctx, plaintext + produced, &written) != 1) {
    authenticated = 1;
    goto done;
  }
  if (written != 0) goto done;
  if (produced != ciphertext_len) goto done;
  if (!hex_write(plaintext, produced, out, cap)) goto done;
  ok = 1;

done:
  EVP_CIPHER_CTX_free(ctx);
  if (plaintext != NULL) {
    OPENSSL_cleanse(plaintext, ciphertext_len);
    free(plaintext);
  }
  if (authenticated) return error_status(SELLO_AES_AUTHENTICATION_FAILED);
  if (!ok) return error_status(SELLO_AES_BACKEND_FAILURE);
  return ok_status(needed);
}
