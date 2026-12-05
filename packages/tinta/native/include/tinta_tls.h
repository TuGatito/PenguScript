/* SPDX-License-Identifier: MIT */

#ifndef TINTA_TLS_H
#define TINTA_TLS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` B.1.2b: cliente TLS bloqueante sobre OpenSSL 3.
 *
 * El shim posee los `SSL_CTX`, `SSL` y sockets. El llamador recibe un
 * identificador opaco (`int64_t`) validado contra una tabla interna con
 * generación y contador de referencias: un identificador inventado no se
 * desreferencia y devuelve `closed`.
 *
 * La verificación del certificado y del nombre del servidor está siempre
 * activa. No existe ninguna opción para desactivarla. `ca_file` vacío usa el
 * almacén de confianza del sistema; un archivo PEM lo sustituye. SNI se envía
 * para nombres DNS y una IP literal se verifica contra los SAN de IP.
 *
 * Esta capa solo transfiere bytes. El parser HTTP/1.1, los límites de
 * cabeceras/cuerpo y la construcción de mensajes viven en PenguScript.
 */

typedef struct tinta_tls_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} tinta_tls_status;

typedef struct tinta_tls_connect_result {
  int ok;
  int kind;
  /* Identificador opaco del stream; 0 si la conexión falló. */
  int64_t handle;
  /* Protocolo ALPN negociado: 0 ninguno, 1 http/1.1, 2 h2, 3 otro. */
  int protocol;
} tinta_tls_connect_result;

typedef struct tinta_tls_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* 1 si el par cerró ordenadamente y no hay más datos. */
  int eof;
} tinta_tls_read_result;

typedef struct tinta_tls_write_result {
  int ok;
  int kind;
  /* Bytes de entrada escritos en el stream. */
  size_t written;
} tinta_tls_write_result;

enum {
  TINTA_TLS_OK = 0,
  TINTA_TLS_INVALID_HOST = 1,
  TINTA_TLS_INVALID_PORT = 2,
  TINTA_TLS_INVALID_TIMEOUT = 3,
  TINTA_TLS_INVALID_ARGUMENT = 4,
  TINTA_TLS_CONNECT_FAILED = 5,
  TINTA_TLS_REFUSED = 6,
  TINTA_TLS_DNS_FAILURE = 7,
  TINTA_TLS_TIMEOUT = 8,
  TINTA_TLS_CLOSED = 9,
  TINTA_TLS_IO_FAILURE = 10,
  TINTA_TLS_INPUT_TOO_LARGE = 11,
  TINTA_TLS_BACKEND_FAILURE = 12,
  TINTA_TLS_HANDSHAKE_FAILED = 13,
  TINTA_TLS_CERTIFICATE_VERIFICATION = 14,
  TINTA_TLS_HOSTNAME_MISMATCH = 15,
  TINTA_TLS_INVALID_CA_FILE = 16,
  TINTA_TLS_INVALID_ALPN = 17,
  TINTA_TLS_ALPN_MISMATCH = 18
};

enum {
  TINTA_TLS_ALPN_NONE = 0,
  TINTA_TLS_ALPN_HTTP1 = 1,
  TINTA_TLS_ALPN_H2 = 2,
  TINTA_TLS_ALPN_OTHER = 3
};

/*
 * Conecta y hace el handshake TLS aceptando solo los protocolos ALPN de
 * `accept` (lista separada por comas) y exigiendo selección salvo que
 * `allow_no_alpn` sea distinto de cero. `protocol` del resultado distingue
 * `http/1.1`, `h2`, ningún ALPN u otro. La verificación del certificado y del
 * nombre sigue siendo obligatoria. `tinta_tls_connect` conserva la semántica
 * histórica: acepta solo `http/1.1` y tolera que el servidor no elija ALPN.
 */
tinta_tls_connect_result tinta_tls_connect_negotiated(
    const char *host, size_t host_len, int port, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, const char *accept,
    size_t accept_len, int allow_no_alpn, int timeout_ms);

/*
 * Conecta y hace el handshake TLS como cliente.
 *
 * `host` es el nombre DNS (SNI y verificación) o una dirección IP literal sin
 * corchetes (verificación contra SAN de IP, sin SNI). `ca_file` vacío usa el
 * almacén de confianza del sistema; si no está vacío, es un archivo PEM de CAs.
 * `alpn` es una lista separada por comas en orden de preferencia; vacío
 * desactiva ALPN. `timeout_ms` cubre el connect TCP y, por separado, el
 * handshake; debe estar entre 1 y 600000 ms. La verificación del certificado y
 * del nombre es obligatoria y no configurable.
 */
tinta_tls_connect_result tinta_tls_connect(
    const char *host, size_t host_len, int port, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, int timeout_ms);

/*
 * Hace el handshake TLS como cliente sobre un socket ya conectado.
 *
 * `tcp_handle` es el identificador opaco devuelto por `tinta_tcp_connect`.
 * Esta operación transfiere la propiedad del descriptor desde el registro TCP
 * al registro TLS: el handle TCP queda cerrado y no debe volver a usarse. Si
 * el handshake falla, el shim TLS cierra el descriptor; si termina bien, el
 * nuevo handle TLS es el único dueño y `tinta_tls_close` lo cierra. Un handle
 * inventado, ya cerrado o ya transferido devuelve `TINTA_TLS_CLOSED` sin tocar
 * ningún descriptor.
 *
 * `host` se usa para SNI y para verificar el certificado y el nombre; no se
 * resuelve DNS ni se conecta. `ca_file`, `alpn` y `timeout_ms` tienen la misma
 * semántica que en `tinta_tls_connect`. La verificación del certificado y del
 * nombre es obligatoria.
 */
tinta_tls_connect_result tinta_tls_connect_adopted(
    int64_t tcp_handle, const char *host, size_t host_len, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, int timeout_ms);

/* Bytes que necesita `tinta_tls_read` para `max_bytes` en hexadecimal. */
tinta_tls_status tinta_tls_read_measure(size_t max_bytes);

/*
 * Lee hasta `max_bytes` con `timeout_ms` de plazo y escribe el resultado en
 * hexadecimal terminado en NUL. `out` debe tener al menos `cap` bytes; el
 * llamador obtiene `cap` de `tinta_tls_read_measure`. Si `eof` es 1, el par
 * cerró ordenadamente y no se escribió ningún byte de datos.
 */
tinta_tls_read_result tinta_tls_read(int64_t handle, size_t max_bytes,
                                     int timeout_ms, char *out, size_t cap);

/*
 * Escribe todos los bytes de `data` con `timeout_ms` de plazo. La entrada es
 * binaria: la longitud es explícita y no se interpreta como texto terminado
 * en NUL.
 */
tinta_tls_write_result tinta_tls_write(int64_t handle, const char *data,
                                       size_t data_len, int timeout_ms);

/* Cierra el stream y libera el contexto y el socket. Un handle ya cerrado o
 * inventado devuelve `closed`. */
tinta_tls_status tinta_tls_close(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif
