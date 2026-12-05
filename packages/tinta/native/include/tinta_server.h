/* SPDX-License-Identifier: MIT */

#ifndef TINTA_SERVER_H
#define TINTA_SERVER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` B.1.2c: servidor TCP/HTTP en claro sobre sockets
 * POSIX. No hay TLS servidor, hilos, event loop, pool ni HTTP/2.
 *
 * El shim solo liga, escucha, acepta y transporta bytes. El parser HTTP/1.1,
 * el framing, los límites y la construcción de respuestas viven en
 * PenguScript. Los handles son opacos y se validan contra una tabla interna
 * con generación: un identificador inventado no se desreferencia.
 *
 * Una instancia de servidor mantiene, como máximo, una conexión aceptada a la
 * vez. La concurrencia y el pool llegan en B.1.2d.
 */

typedef struct tinta_server_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} tinta_server_status;

typedef struct tinta_server_bind_result {
  int ok;
  int kind;
  /* Identificador opaco del listener; 0 si falló. */
  int64_t handle;
  /* Puerto local real; con `port == 0` es el efímero elegido por el SO. */
  int port;
} tinta_server_bind_result;

typedef struct tinta_server_accept_result {
  int ok;
  int kind;
  /* Identificador opaco de la conexión; 0 si no hubo conexión. */
  int64_t handle;
  /* 1 si venció el plazo sin una conexión nueva. */
  int timed_out;
} tinta_server_accept_result;

typedef struct tinta_server_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* 1 si el par cerró ordenadamente y no hay más datos. */
  int eof;
} tinta_server_read_result;

typedef struct tinta_server_write_result {
  int ok;
  int kind;
  /* Bytes de entrada escritos en el socket. */
  size_t written;
} tinta_server_write_result;

enum {
  TINTA_SERVER_OK = 0,
  TINTA_SERVER_INVALID_HOST = 1,
  TINTA_SERVER_INVALID_PORT = 2,
  TINTA_SERVER_INVALID_TIMEOUT = 3,
  TINTA_SERVER_INVALID_ARGUMENT = 4,
  TINTA_SERVER_BIND_FAILED = 5,
  TINTA_SERVER_ADDRESS_IN_USE = 6,
  TINTA_SERVER_LISTEN_FAILED = 7,
  TINTA_SERVER_ACCEPT_FAILED = 8,
  TINTA_SERVER_TIMEOUT = 9,
  TINTA_SERVER_CLOSED = 10,
  TINTA_SERVER_IO_FAILURE = 11,
  TINTA_SERVER_INPUT_TOO_LARGE = 12,
  TINTA_SERVER_BACKEND_FAILURE = 13
};

/*
 * Liga un listener TCP a `host:port` y lo pone en `listen`.
 *
 * `host` es un nombre DNS, una IPv4 o una IPv6 literal sin corchetes. `port`
 * admite 0 para que el sistema elija un puerto efímero; el puerto real se
 * devuelve en `port`. `backlog` debe estar entre 1 y 1024.
 */
tinta_server_bind_result tinta_server_bind(const char *host, size_t host_len,
                                           int port, int backlog);

/*
 * Acepta una conexión con `timeout_ms` de plazo. Si el plazo vence, devuelve
 * `ok` con `timed_out == 1` y `handle == 0`. La conexión aceptada es no
 * bloqueante y usa los mismos timeouts en `read`/`write`.
 */
tinta_server_accept_result tinta_server_accept(int64_t handle, int timeout_ms);

/* Bytes que necesita `tinta_server_read` para `max_bytes` en hexadecimal. */
tinta_server_status tinta_server_read_measure(size_t max_bytes);

/*
 * Lee hasta `max_bytes` de una conexión aceptada con `timeout_ms` de plazo y
 * escribe el resultado en hexadecimal terminado en NUL. `out` debe tener al
 * menos `cap` bytes. Si `eof` es 1, el par cerró ordenadamente.
 */
tinta_server_read_result tinta_server_read(int64_t handle, size_t max_bytes,
                                           int timeout_ms, char *out,
                                           size_t cap);

/*
 * Escribe todos los bytes de `data` con `timeout_ms` de plazo. La entrada es
 * binaria: la longitud es explícita y no se interpreta como texto terminado
 * en NUL.
 */
tinta_server_write_result tinta_server_write(int64_t handle, const char *data,
                                             size_t data_len, int timeout_ms);

/* Cierra un listener o una conexión. Un handle ya cerrado o inventado
 * devuelve `closed`. */
tinta_server_status tinta_server_close(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif
