/*
 * sello_sign.c — shim de firmas Ed25519 sobre EVP de OpenSSL 3.
 *
 * El shim posee toda la memoria temporal y no conserva punteros después de la
 * llamada. Las claves y la firma cruzan como texto hexadecimal para que
 * PenguScript no necesite `raw<T>` ni libere memoria nativa. Es código nativo:
 * no promete memoria segura ni sustituye a las garantías de OpenSSL.
 */

#include "sello_sign.h"

#include <stdint.h>
#include <stdlib.h>

#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/opensslv.h>

#define SELLO_SIGN_SEED_BYTES 32
#define SELLO_SIGN_PUBLIC_BYTES 32
#define SELLO_SIGN_SIGNATURE_BYTES 64

static sello_sign_status ok_status(size_t needed, int kind) {
  sello_sign_status status;
  status.ok = 1;
  status.kind = kind;
  status.needed = needed;
  return status;
}

static sello_sign_status error_status(int kind) {
  sello_sign_status status;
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

int sello_sign_backend_major(void) {
  return OPENSSL_VERSION_MAJOR;
}

const char *sello_sign_backend_version(void) {
  return OpenSSL_version(OPENSSL_VERSION);
}

sello_sign_status sello_sign_public_from_seed(const char *seed, size_t seed_len,
                                              char *out, size_t cap) {
  EVP_PKEY *pkey = NULL;
  unsigned char public_key[SELLO_SIGN_PUBLIC_BYTES];
  size_t public_key_len = sizeof public_key;
  size_t needed = 0;
  sello_sign_status status;

  if (seed_len != SELLO_SIGN_SEED_BYTES) {
    return error_status(SELLO_SIGN_INVALID_SEED);
  }
  if (!slice_ok(seed, seed_len) || out == NULL) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  if (!hex_size(SELLO_SIGN_PUBLIC_BYTES, &needed)) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  if (cap < needed) return error_status(SELLO_SIGN_BACKEND_FAILURE);

  pkey = EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, NULL,
                                      (const unsigned char *)seed, seed_len);
  if (pkey == NULL) return error_status(SELLO_SIGN_BACKEND_FAILURE);
  if (EVP_PKEY_get_raw_public_key(pkey, public_key, &public_key_len) != 1 ||
      public_key_len != SELLO_SIGN_PUBLIC_BYTES) {
    EVP_PKEY_free(pkey);
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  EVP_PKEY_free(pkey);

  if (!hex_write(public_key, SELLO_SIGN_PUBLIC_BYTES, out, cap)) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  status = ok_status(needed, SELLO_SIGN_OK);
  return status;
}

sello_sign_status sello_sign_create(const char *seed, size_t seed_len,
                                    const char *message, size_t message_len,
                                    char *out, size_t cap) {
  EVP_PKEY *pkey = NULL;
  EVP_MD_CTX *ctx = NULL;
  unsigned char signature[SELLO_SIGN_SIGNATURE_BYTES];
  size_t signature_len = sizeof signature;
  size_t needed = 0;
  int ok = 0;

  if (seed_len != SELLO_SIGN_SEED_BYTES) {
    return error_status(SELLO_SIGN_INVALID_SEED);
  }
  if (!slice_ok(seed, seed_len) || !slice_ok(message, message_len) ||
      out == NULL) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  if (!hex_size(SELLO_SIGN_SIGNATURE_BYTES, &needed)) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  if (cap < needed) return error_status(SELLO_SIGN_BACKEND_FAILURE);

  pkey = EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, NULL,
                                      (const unsigned char *)seed, seed_len);
  if (pkey == NULL) return error_status(SELLO_SIGN_BACKEND_FAILURE);
  ctx = EVP_MD_CTX_new();
  if (ctx == NULL) {
    EVP_PKEY_free(pkey);
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }

  if (EVP_DigestSignInit(ctx, NULL, NULL, NULL, pkey) != 1) goto done;
  if (EVP_DigestSign(ctx, signature, &signature_len,
                     (const unsigned char *)message, message_len) != 1) {
    goto done;
  }
  if (signature_len != SELLO_SIGN_SIGNATURE_BYTES) goto done;
  if (!hex_write(signature, signature_len, out, cap)) goto done;
  ok = 1;

done:
  EVP_MD_CTX_free(ctx);
  EVP_PKEY_free(pkey);
  if (!ok) return error_status(SELLO_SIGN_BACKEND_FAILURE);
  return ok_status(needed, SELLO_SIGN_OK);
}

sello_sign_status sello_sign_verify(const char *public_key,
                                    size_t public_key_len,
                                    const char *signature, size_t signature_len,
                                    const char *message, size_t message_len) {
  EVP_PKEY *pkey = NULL;
  EVP_MD_CTX *ctx = NULL;
  int result = 0;

  if (public_key_len != SELLO_SIGN_PUBLIC_BYTES) {
    return error_status(SELLO_SIGN_INVALID_PUBLIC_KEY);
  }
  if (signature_len != SELLO_SIGN_SIGNATURE_BYTES) {
    return error_status(SELLO_SIGN_INVALID_SIGNATURE);
  }
  if (!slice_ok(public_key, public_key_len) ||
      !slice_ok(signature, signature_len) ||
      !slice_ok(message, message_len)) {
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }

  pkey = EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, NULL,
                                     (const unsigned char *)public_key,
                                     public_key_len);
  if (pkey == NULL) return error_status(SELLO_SIGN_BACKEND_FAILURE);
  ctx = EVP_MD_CTX_new();
  if (ctx == NULL) {
    EVP_PKEY_free(pkey);
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }

  if (EVP_DigestVerifyInit(ctx, NULL, NULL, NULL, pkey) != 1) {
    EVP_MD_CTX_free(ctx);
    EVP_PKEY_free(pkey);
    return error_status(SELLO_SIGN_BACKEND_FAILURE);
  }
  result = EVP_DigestVerify(ctx, (const unsigned char *)signature, signature_len,
                            (const unsigned char *)message, message_len);
  EVP_MD_CTX_free(ctx);
  EVP_PKEY_free(pkey);

  if (result == 1) return ok_status(0, SELLO_SIGN_OK);
  if (result == 0) return ok_status(0, SELLO_SIGN_VERIFICATION_FAILED);
  return error_status(SELLO_SIGN_BACKEND_FAILURE);
}
