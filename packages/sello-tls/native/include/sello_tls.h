/* SPDX-License-Identifier: Apache-2.0 */

#ifndef SELLO_TLS_H
#define SELLO_TLS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `sello-tls`: cliente TLS bloqueante sobre OpenSSL 3.
 *
 * El shim posee los contextos, los sockets y los certificados. PenguScript solo
 * recibe un identificador opaco (`int64_t`) que se valida en una tabla interna:
 * un identificador inventado no se desreferencia, devuelve el error `closed`.
 * La API pública no expone `raw<T>`, `unsafe` ni `extern`.
 *
 * La verificación del certificado y del nombre del servidor está siempre
 * activa. No existe ninguna opción para desactivarla.
 */

typedef struct sello_tls_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} sello_tls_status;

typedef struct sello_tls_connect_result {
  int ok;
  int kind;
  /* Identificador opaco del stream; 0 si la conexión falló. */
  int64_t handle;
} sello_tls_connect_result;

typedef struct sello_tls_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* 1 si el par cerró ordenadamente y no hay más datos. */
  int eof;
} sello_tls_read_result;

typedef struct sello_tls_write_result {
  int ok;
  int kind;
  /* Bytes de entrada escritos en el stream. */
  size_t written;
} sello_tls_write_result;

enum {
  SELLO_TLS_OK = 0,
  SELLO_TLS_INVALID_HOST = 1,
  SELLO_TLS_INVALID_PORT = 2,
  SELLO_TLS_INVALID_CA_FILE = 3,
  SELLO_TLS_INVALID_ALPN = 4,
  SELLO_TLS_INVALID_ARGUMENT = 5,
  SELLO_TLS_CONNECT_FAILED = 6,
  SELLO_TLS_HANDSHAKE_FAILED = 7,
  SELLO_TLS_CERTIFICATE_VERIFICATION = 8,
  SELLO_TLS_HOSTNAME_MISMATCH = 9,
  SELLO_TLS_CLOSED = 10,
  SELLO_TLS_IO_FAILURE = 11,
  SELLO_TLS_INPUT_TOO_LARGE = 12,
  SELLO_TLS_BACKEND_FAILURE = 13
};

/* Versión mayor de la cabecera de OpenSSL con la que se compiló el shim. */
int sello_tls_backend_major(void);

/* Texto de versión de OpenSSL en tiempo de ejecución. */
const char *sello_tls_backend_version(void);

/*
 * Conecta y hace el handshake TLS como cliente.
 *
 * `host` es el nombre DNS (SNI y verificación) o una dirección IP literal
 * (verificación contra SAN de IP, sin SNI). `ca_file` vacío usa el almacén de
 * confianza del sistema; si no está vacío, es un archivo PEM de CAs. `alpn`
 * es una lista separada por comas en el orden de preferencia; vacío desactiva
 * ALPN. La verificación del certificado es obligatoria y no configurable.
 */
sello_tls_connect_result sello_tls_connect(const char *host, size_t host_len,
                                           int port, const char *ca_file,
                                           size_t ca_len, const char *alpn,
                                           size_t alpn_len);

/* Bytes que necesita `sello_tls_read` para `max_bytes` en hexadecimal. */
sello_tls_status sello_tls_read_measure(size_t max_bytes);

/*
 * Lee hasta `max_bytes` y escribe el resultado en hexadecimal terminado en NUL.
 * `out` debe tener al menos `cap` bytes; el llamador obtiene `cap` de
 * `sello_tls_read_measure`. Si `eof` es 1, la lectura fue un cierre ordenado y
 * no se escribió ningún byte de datos.
 */
sello_tls_read_result sello_tls_read(int64_t handle, size_t max_bytes,
                                     char *out, size_t cap);

/*
 * Escribe todos los bytes de `data`. La entrada es binaria: la longitud es
 * explícita y no se interpreta como UTF-8 ni como texto terminado en NUL.
 */
sello_tls_write_result sello_tls_write(int64_t handle, const char *data,
                                       size_t data_len);

/* Cierra el stream y libera el contexto y el socket. */
sello_tls_status sello_tls_close(int64_t handle);

/* Certificado del par en PEM. */
sello_tls_status sello_tls_peer_certificate_measure(int64_t handle);
sello_tls_status sello_tls_peer_certificate_write(int64_t handle, char *out,
                                                  size_t cap);

/* Huella SHA-256 del certificado del par en hexadecimal minúscula (64 + NUL). */
sello_tls_status sello_tls_peer_fingerprint_measure(int64_t handle);
sello_tls_status sello_tls_peer_fingerprint_write(int64_t handle, char *out,
                                                  size_t cap);

/* Protocolo ALPN negociado; cadena vacía si no se negoció ninguno. */
sello_tls_status sello_tls_alpn_measure(int64_t handle);
sello_tls_status sello_tls_alpn_write(int64_t handle, char *out, size_t cap);

/* Versión TLS negociada, por ejemplo "TLSv1.3". */
sello_tls_status sello_tls_version_measure(int64_t handle);
sello_tls_status sello_tls_version_write(int64_t handle, char *out, size_t cap);

#ifdef __cplusplus
}
#endif

#endif
