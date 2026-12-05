/* SPDX-License-Identifier: MIT */

#ifndef TINTA_TCP_H
#define TINTA_TCP_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` B.1.2a: transporte TCP bloqueante sobre sockets
 * POSIX. No hay TLS, DNS asíncrono, event loop, HTTP/2 ni servidor.
 *
 * El shim posee los descriptores y el llamador recibe un identificador opaco
 * (`int64_t`) validado contra una tabla interna con generación. Un
 * identificador inventado no se desreferencia: devuelve `closed`.
 *
 * Esta capa solo transfiere bytes. El parser HTTP/1.1, los límites de
 * cabeceras/cuerpo y la construcción de mensajes viven en PenguScript.
 */

typedef struct tinta_tcp_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} tinta_tcp_status;

typedef struct tinta_tcp_connect_result {
  int ok;
  int kind;
  /* Identificador opaco del stream; 0 si la conexión falló. */
  int64_t handle;
} tinta_tcp_connect_result;

typedef struct tinta_tcp_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* 1 si el par cerró ordenadamente y no hay más datos. */
  int eof;
} tinta_tcp_read_result;

typedef struct tinta_tcp_write_result {
  int ok;
  int kind;
  /* Bytes de entrada escritos en el socket. */
  size_t written;
} tinta_tcp_write_result;

enum {
  TINTA_TCP_OK = 0,
  TINTA_TCP_INVALID_HOST = 1,
  TINTA_TCP_INVALID_PORT = 2,
  TINTA_TCP_INVALID_TIMEOUT = 3,
  TINTA_TCP_INVALID_ARGUMENT = 4,
  TINTA_TCP_CONNECT_FAILED = 5,
  TINTA_TCP_REFUSED = 6,
  TINTA_TCP_DNS_FAILURE = 7,
  TINTA_TCP_TIMEOUT = 8,
  TINTA_TCP_CLOSED = 9,
  TINTA_TCP_IO_FAILURE = 10,
  TINTA_TCP_INPUT_TOO_LARGE = 11,
  TINTA_TCP_BACKEND_FAILURE = 12
};

/*
 * Conecta a `host:port` con un plazo de `connect_timeout_ms`.
 *
 * `host` es un nombre DNS, una IPv4 o una IPv6 literal sin corchetes. Los
 * timeouts deben estar entre 1 y 600000 ms. La conexión es TCP en claro.
 */
tinta_tcp_connect_result tinta_tcp_connect(const char *host, size_t host_len,
                                           int port, int connect_timeout_ms);

/* Bytes que necesita `tinta_tcp_read` para `max_bytes` en hexadecimal. */
tinta_tcp_status tinta_tcp_read_measure(size_t max_bytes);

/*
 * Lee hasta `max_bytes` con `timeout_ms` de plazo y escribe el resultado en
 * hexadecimal terminado en NUL. `out` debe tener al menos `cap` bytes; el
 * llamador obtiene `cap` de `tinta_tcp_read_measure`. Si `eof` es 1, el par
 * cerró ordenadamente y no se escribió ningún byte de datos.
 */
tinta_tcp_read_result tinta_tcp_read(int64_t handle, size_t max_bytes,
                                     int timeout_ms, char *out, size_t cap);

/*
 * Escribe todos los bytes de `data` con `timeout_ms` de plazo. La entrada es
 * binaria: la longitud es explícita y no se interpreta como texto terminado
 * en NUL.
 */
tinta_tcp_write_result tinta_tcp_write(int64_t handle, const char *data,
                                       size_t data_len, int timeout_ms);

/* Cierra el socket y libera el identificador. Un handle ya cerrado o
 * inventado devuelve `closed`. */
tinta_tcp_status tinta_tcp_close(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif
