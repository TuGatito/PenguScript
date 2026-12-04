#ifndef SELLO_SIGN_H
#define SELLO_SIGN_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `sello-sign`: firmas Ed25519 sobre EVP de OpenSSL 3.
 *
 * El shim valida longitudes fijas (semilla de 32 bytes, clave pública de 32 y
 * firma de 64), firma mensajes completos con la interfaz one-shot de Ed25519 y
 * entrega claves y firmas como hexadecimal para no exponer punteros ni
 * `raw<T>` en la API pública. Toda la memoria temporal es del shim; PenguScript
 * solo aporta buffers de entrada y de salida.
 *
 * No se inventan formatos de firma: las firmas son Ed25519 puras (RFC 8032),
 * sin prehash, sin contexto y sin envoltorio ASN.1.
 */

typedef struct sello_sign_status {
  /* 1 si la operación terminó; 0 si falló antes de producir un resultado. */
  int ok;
  /* Código estable de resultado (ver enum). */
  int kind;
  /* Bytes necesarios para la salida hexadecimal, incluido el NUL. */
  size_t needed;
} sello_sign_status;

enum {
  SELLO_SIGN_OK = 0,
  SELLO_SIGN_INVALID_SEED = 1,
  SELLO_SIGN_INVALID_PUBLIC_KEY = 2,
  SELLO_SIGN_INVALID_SIGNATURE = 3,
  SELLO_SIGN_VERIFICATION_FAILED = 4,
  SELLO_SIGN_BACKEND_FAILURE = 5
};

/* Versión mayor de la cabecera de OpenSSL con la que se compiló el shim. */
int sello_sign_backend_major(void);

/* Texto de versión de OpenSSL en tiempo de ejecución. */
const char *sello_sign_backend_version(void);

/*
 * Deriva la clave pública Ed25519 de una semilla de 32 bytes. `out` recibe 32
 * bytes en hexadecimal y terminado en NUL; debe tener al menos 65 bytes.
 */
sello_sign_status sello_sign_public_from_seed(const char *seed, size_t seed_len,
                                              char *out, size_t cap);

/*
 * Firma un mensaje completo con Ed25519. `out` recibe la firma de 64 bytes en
 * hexadecimal y terminada en NUL; debe tener al menos 129 bytes. El mensaje
 * puede estar vacío.
 */
sello_sign_status sello_sign_create(const char *seed, size_t seed_len,
                                    const char *message, size_t message_len,
                                    char *out, size_t cap);

/*
 * Verifica una firma Ed25519 detached. Devuelve `ok = 1` tanto para una firma
 * válida (`kind = SELLO_SIGN_OK`) como para una firma inválida
 * (`kind = SELLO_SIGN_VERIFICATION_FAILED`); `ok = 0` significa que la
 * operación no pudo completarse. El mensaje puede estar vacío.
 */
sello_sign_status sello_sign_verify(const char *public_key,
                                    size_t public_key_len,
                                    const char *signature, size_t signature_len,
                                    const char *message, size_t message_len);

#ifdef __cplusplus
}
#endif

#endif
