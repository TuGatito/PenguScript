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
 * El cliente usa exactamente un stream por llamada sobre una conexión ya
 * abierta por los shims TCP o TLS. F11.B.4c añade además una sesión servidor
 * por conexión (`tinta_h2_server_*`): acepta varios streams, pero los entrega
 * y responde en secuencia; el shim no finge handlers concurrentes. El
 * identificador de transporte es opaco (TCP en claro o TLS con ALPN `h2` ya
 * negociado) y este módulo no abre conexiones.
 *
 * La respuesta se guarda en un handle opaco validado contra una tabla con
 * generación. Cabeceras y trailers se entregan como texto `name: value\n` en
 * hexadecimal; el cuerpo se entrega como bytes en hexadecimal. Nunca se
 * expone un puntero nativo, `raw<T>` ni `unsafe`.
 */

#define TINTA_H2_TRANSPORT_TCP 0
#define TINTA_H2_TRANSPORT_TLS 1

/* F11.B.4c: el servidor HTTP/2 está compilado y enlazado en este shim. */
#define TINTA_H2_SERVER_ENABLED 1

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

/* ------------------------------------------------------------------ */
/* Servidor HTTP/2 (F11.B.4c)                                         */
/* ------------------------------------------------------------------ */

typedef struct tinta_h2_server_session_result {
  int ok;
  int kind;
  /* Handle opaco de la sesión de servidor asociada al transporte. */
  int64_t handle;
} tinta_h2_server_session_result;

typedef struct tinta_h2_server_request_result {
  int ok;
  int kind;
  int32_t stream_id;
  /* Bytes necesarios para cada campo en hexadecimal, incluido el NUL. */
  size_t method_needed;
  size_t scheme_needed;
  size_t authority_needed;
  size_t path_needed;
  size_t headers_needed;
  size_t body_needed;
  size_t trailers_needed;
  /* 1 si el plazo venció sin una petición completa. */
  int timed_out;
  /* 1 si el par cerró la conexión o la sesión ya no admite lecturas. */
  int closed;
  /* 1 si el cliente envió GOAWAY. */
  int goaway;
} tinta_h2_server_request_result;

enum {
  TINTA_H2_FIELD_METHOD = 0,
  TINTA_H2_FIELD_SCHEME = 1,
  TINTA_H2_FIELD_AUTHORITY = 2,
  TINTA_H2_FIELD_PATH = 3,
  TINTA_H2_FIELD_HEADERS = 4,
  TINTA_H2_FIELD_BODY = 5,
  TINTA_H2_FIELD_TRAILERS = 6
};

/*
 * Crea (o recupera) la sesión nghttp2 servidor de una conexión ya aceptada.
 *
 * `transport_handle` es el handle opaco de `tinta_server` (TCP en claro para
 * h2c de conocimiento previo o TLS con ALPN ya negociado). `max_header` y
 * `max_body` acotan el bloque de cabeceras y el cuerpo de cada stream;
 * `max_concurrent_streams` e `initial_window` se anuncian en SETTINGS. La
 * llamada es idempotente por conexión y no hace E/S.
 */
tinta_h2_server_session_result tinta_h2_server_attach(
    int64_t transport_handle, size_t max_header, size_t max_body,
    int max_concurrent_streams, int initial_window, int max_requests);

/*
 * Espera una petición completa. Devuelve `timed_out == 1` si vence el plazo y
 * `closed == 1` si la conexión terminó. Sólo puede haber una petición entregada
 * y sin responder por sesión; el servidor responde antes de volver a llamar.
 */
tinta_h2_server_request_result tinta_h2_server_next(int64_t session,
                                                    int timeout_ms);

/*
 * Copia un campo de la petición entregada como hexadecimal terminado en NUL.
 * `field` usa TINTA_H2_FIELD_*; body y trailers se entregan como bytes crudos
 * codificados en hexadecimal.
 */
tinta_h2_status tinta_h2_server_field(int64_t session, int32_t stream_id,
                                      int field, char *out, size_t cap);

/*
 * Envía una respuesta para el stream entregado. `headers` y `trailers` son
 * bloques `name: value\r\n`; los pseudo-campos de respuesta los construye este
 * shim. `send_body == 0` se usa para HEAD, 204 y 304. Si `goaway` es 1, tras la
 * respuesta se envía GOAWAY y la sesión deja de aceptar streams.
 */
tinta_h2_status tinta_h2_server_respond(
    int64_t session, int32_t stream_id, int status, const char *headers,
    size_t headers_len, const char *body, size_t body_len, int send_body,
    const char *trailers, size_t trailers_len, int goaway, int timeout_ms);

/* Envía GOAWAY de parada ordenada y vacía la salida pendiente. */
tinta_h2_status tinta_h2_server_goaway(int64_t session, int timeout_ms);

/*
 * Marca la sesión de una conexión como cerrada por el shim de transporte.
 * Libera nghttp2 y los buffers cuando no queda ninguna llamada en curso.
 */
void tinta_h2_server_transport_closing(int64_t transport_handle);

#ifdef __cplusplus
}
#endif

#endif
