#ifndef SELLO_AES_H
#define SELLO_AES_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `sello-aes`: AES-256-GCM sobre EVP de OpenSSL 3.
 *
 * El shim valida longitudes fijas (clave de 32 bytes, nonce de 12 y tag de 16),
 * autentica con GCM y entrega el resultado como hexadecimal para no exponer
 * punteros ni `raw<T>` en la API pública. Toda la memoria temporal es del shim;
 * PenguScript solo aporta buffers de entrada y de salida.
 *
 * No se exponen ECB, CBC sin autenticación ni modos obsoletos.
 */

typedef struct sello_aes_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida hexadecimal, incluido el NUL. */
  size_t needed;
} sello_aes_status;

enum {
  SELLO_AES_OK = 0,
  SELLO_AES_INVALID_KEY = 1,
  SELLO_AES_INVALID_NONCE = 2,
  SELLO_AES_INVALID_TAG = 3,
  SELLO_AES_AUTHENTICATION_FAILED = 4,
  SELLO_AES_INPUT_TOO_LARGE = 5,
  SELLO_AES_BACKEND_FAILURE = 6
};

/* Versión mayor de la cabecera de OpenSSL con la que se compiló el shim. */
int sello_aes_backend_major(void);

/* Texto de versión de OpenSSL en tiempo de ejecución. */
const char *sello_aes_backend_version(void);

/*
 * Calcula los bytes que necesita `sello_aes_seal` para el ciphertext y el tag
 * en hexadecimal. No cifra ni valida la clave.
 */
sello_aes_status sello_aes_seal_measure(const char *plaintext,
                                        size_t plaintext_len);

/*
 * Cifra y autentica con AES-256-GCM. `out` recibe el ciphertext seguido del tag
 * de 16 bytes, todo en hexadecimal y terminado en NUL. Debe tener al menos
 * `cap` bytes; el llamador obtiene `cap` de `sello_aes_seal_measure`.
 */
sello_aes_status sello_aes_seal(const char *key, size_t key_len,
                                const char *nonce, size_t nonce_len,
                                const char *aad, size_t aad_len,
                                const char *plaintext, size_t plaintext_len,
                                char *out, size_t cap);

/*
 * Calcula los bytes que necesita `sello_aes_open` para el plaintext en
 * hexadecimal. Valida la longitud del tag, no su contenido.
 */
sello_aes_status sello_aes_open_measure(const char *ciphertext,
                                        size_t ciphertext_len,
                                        const char *tag, size_t tag_len);

/*
 * Verifica el tag y descifra con AES-256-GCM. `out` recibe el plaintext en
 * hexadecimal y terminado en NUL. Si la autenticación falla no se escribe
 * ningún plaintext y se devuelve `SELLO_AES_AUTHENTICATION_FAILED`.
 */
sello_aes_status sello_aes_open(const char *key, size_t key_len,
                                const char *nonce, size_t nonce_len,
                                const char *aad, size_t aad_len,
                                const char *ciphertext, size_t ciphertext_len,
                                const char *tag, size_t tag_len,
                                char *out, size_t cap);

#ifdef __cplusplus
}
#endif

#endif
