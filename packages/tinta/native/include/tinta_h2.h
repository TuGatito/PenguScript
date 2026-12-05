/* SPDX-License-Identifier: MIT */

#ifndef TINTA_H2_H
#define TINTA_H2_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` F11.B.4a: cliente HTTP/2 bloqueante sobre
 * nghttp2 1.71.0.
 *
 * Una llamada usa exactamente un stream sobre una conexión ya abierta por los
 * shims TCP o TLS. La multiplexación entre peticiones concurrentes queda para
 * B.4b; aquí no se finge. El shim recibe el identificador opaco del transporte
 * (TCP en claro o TLS con ALPN `h2` ya negociado) y no abre conexiones.
 *
 * La respuesta se guarda en un handle opaco validado contra una tabla con
 * generación. Cabeceras y trailers se entregan como texto `name: value\n` en
 * hexadecimal; el cuerpo se entrega como bytes en hexadecimal. Nunca se
 * expone un puntero nativo, `raw<T>` ni `unsafe`.
 */

#define TINTA_H2_TRANSPORT_TCP 0
#define TINTA_H2_TRANSPORT_TLS 1

typedef struct tinta_h2_result {
  int ok;
  int kind;
  /* Handle opaco de la respuesta; 0 si falló. */
  int64_t handle;
  /* Estado HTTP final de la respuesta. */
  int status;
  /* Bytes necesarios para el hexadecimal de cada salida, incluido el NUL. */
  size_t headers_needed;
  size_t trailers_needed;
  size_t body_needed;
  /* Stream asignado por nghttp2 y último stream del GOAWAY si lo hubo. */
  int32_t stream_id;
  int32_t goaway_last_stream_id;
  int goaway;
  int reset;
} tinta_h2_result;

typedef struct tinta_h2_status {
  int ok;
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL. */
  size_t needed;
} tinta_h2_status;

enum {
  TINTA_H2_OK = 0,
  TINTA_H2_INVALID_ARGUMENT = 1,
  TINTA_H2_TIMEOUT = 2,
  TINTA_H2_CLOSED = 3,
  TINTA_H2_IO_FAILURE = 4,
  TINTA_H2_PROTOCOL = 5,
  TINTA_H2_GOAWAY = 6,
  TINTA_H2_STREAM_RESET = 7,
  TINTA_H2_REFUSED_STREAM = 8,
  TINTA_H2_BODY_TOO_LARGE = 9,
  TINTA_H2_HEADER_TOO_LARGE = 10,
  TINTA_H2_INVALID_HEADER = 11,
  TINTA_H2_BACKEND_FAILURE = 12,
  TINTA_H2_UNSUPPORTED = 13
};

/*
 * Ejecuta una petición HTTP/2 en un stream nuevo sobre `stream_handle`.
 *
 * `headers` es un bloque de líneas `name: value\n` ya validadas por el
 * llamador; los pseudo-campos se construyen aquí y los nombres se normalizan a
 * minúsculas. Las cabeceras prohibidas por HTTP/2 se rechazan. `max_header`
 * limita el bloque de respuesta (suma de nombres, valores y 32 bytes por
 * entrada); `max_body` limita el cuerpo recibido. `max_concurrent_streams` e
 * `initial_window_bytes` se anuncian en el SETTINGS local.
 */
tinta_h2_result tinta_h2_request(
    int transport, int64_t stream_handle, const char *method, size_t method_len,
    const char *scheme, size_t scheme_len, const char *authority,
    size_t authority_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, size_t max_header,
    size_t max_body, int timeout_ms, int max_concurrent_streams,
    int initial_window_bytes);

/* Copia las cabeceras de respuesta como hexadecimal terminado en NUL. */
tinta_h2_status tinta_h2_headers(int64_t handle, char *out, size_t cap);

/* Copia los trailers de respuesta como hexadecimal terminado en NUL. */
tinta_h2_status tinta_h2_trailers(int64_t handle, char *out, size_t cap);

/* Copia el cuerpo de respuesta como hexadecimal terminado en NUL. */
tinta_h2_status tinta_h2_body(int64_t handle, char *out, size_t cap);

/* Libera la respuesta. Un handle ya cerrado o inventado devuelve `closed`. */
tinta_h2_status tinta_h2_close(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif
