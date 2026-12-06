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

/* F11.B.4d: sesión de cliente persistente con multiplexación. */
#define TINTA_H2_CLIENT_SESSION_ENABLED 1

/* F11.B.5d2: respuesta de servidor por bloques sobre HTTP/2. */
#define TINTA_H2_SERVER_STREAMING_ENABLED 1

/* F11.B.5d4: petición de cliente por bloques sobre HTTP/2. */
#define TINTA_H2_CLIENT_REQUEST_STREAMING_ENABLED 1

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
  /* 1 si el stream fue rechazado con REFUSED_STREAM (no procesado). */
  int refused;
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
  TINTA_H2_UNSUPPORTED = 13,
  TINTA_H2_NOT_READY = 14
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
/* Cliente HTTP/2 persistente y multiplexado (F11.B.4d)               */
/* ------------------------------------------------------------------ */

typedef struct tinta_h2_client_session_result {
  int ok;
  int kind;
  /* Handle opaco de la sesión; 0 si falló. */
  int64_t handle;
  /* Streams concurrentes máximos anunciados por el par (0 si aún no hay). */
  int32_t remote_max_concurrent_streams;
} tinta_h2_client_session_result;

typedef struct tinta_h2_client_submit_result {
  int ok;
  int kind;
  /* Handle opaco de respuesta; se lee con tinta_h2_client_response. */
  int64_t handle;
  int32_t stream_id;
} tinta_h2_client_submit_result;

typedef struct tinta_h2_client_wait_result {
  int ok;
  int kind;
  /* Streams todavía pendientes al volver. */
  int pending;
  /* 1 si el stream objetivo (o todos, con handle 0) terminó. */
  int done;
  /* 1 si las cabeceras del stream objetivo ya están disponibles. */
  int headers_ready;
  int goaway;
  int reset;
  int32_t stream_id;
  int32_t goaway_last_stream_id;
} tinta_h2_client_wait_result;

typedef struct tinta_h2_client_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* 1 si el stream terminó y no quedan bytes por entregar. */
  int eof;
} tinta_h2_client_read_result;

/*
 * Crea una sesión de cliente HTTP/2 persistente sobre un transporte ya
 * conectado. La sesión **adopta** el handle del transporte: al cerrar la
 * sesión también se cierra el socket/TLS. `max_header` acota las cabeceras de
 * cada respuesta y se anuncia como `MAX_HEADER_LIST_SIZE`; `max_body` se pasa
 * por petición. `max_concurrent_streams` e `initial_window` son los SETTINGS
 * locales. El flow control es explícito (sin actualización automática): cada
 * stream consume sus bytes al entregarlos, de modo que un `open_stream` lento
 * frena al servidor con la ventana.
 */
tinta_h2_client_session_result tinta_h2_client_new(
    int transport, int64_t transport_handle, size_t max_header,
    int max_concurrent_streams, int initial_window, int idle_timeout_ms);

/*
 * Envía una petición en un stream nuevo. `streaming` distinto de cero deja el
 * cuerpo en el stream para leerlo con `tinta_h2_client_read`; con cero se
 * acumula en la respuesta. `max_header` y `max_body` se aplican a esta
 * petición. No se admiten streams nuevos después de GOAWAY.
 */
tinta_h2_client_submit_result tinta_h2_client_submit(
    int64_t session, const char *method, size_t method_len,
    const char *scheme, size_t scheme_len, const char *authority,
    size_t authority_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, size_t max_header,
    size_t max_body, int streaming);

/*
 * F11.B.5d4: abre un stream de petición con cuerpo incremental.
 *
 * Envía HEADERS sin END_STREAM y deja un único proveedor DATA diferido en el
 * stream. `declared_length` es el Content-Length ya validado por el llamador;
 * -1 significa longitud desconocida y no se envía la cabecera. El cuerpo se
 * entrega con `tinta_h2_client_write_stream` y se cierra con
 * `tinta_h2_client_end_stream`. `max_header` y `max_body` se aplican a la
 * respuesta de este stream. El stream se lee con `tinta_h2_client_wait`,
 * `tinta_h2_client_read` y `tinta_h2_client_response`, igual que uno abierto
 * con `streaming != 0`.
 */
tinta_h2_client_submit_result tinta_h2_client_submit_stream(
    int64_t session, const char *method, size_t method_len,
    const char *scheme, size_t scheme_len, const char *authority,
    size_t authority_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, int64_t declared_length, size_t max_header,
    size_t max_body);

/*
 * Escribe un bloque del cuerpo de un stream abierto con
 * `tinta_h2_client_submit_stream`. Bloquea hasta que todo el bloque se ha
 * entregado al transporte o vence `timeout_ms`, respetando la ventana remota
 * y `SETTINGS_MAX_FRAME_SIZE` (nghttp2 trocea los DATA). No hay cola de
 * aplicación: el proveedor solo apunta al bloque del llamador durante esta
 * llamada. Un RST_STREAM/GOAWAY devuelve el error del stream; un plazo
 * vencido, `TINTA_H2_TIMEOUT`. Tras un error el llamador debe reiniciar y
 * cerrar la sesión.
 */
tinta_h2_status tinta_h2_client_write_stream(int64_t session, int64_t handle,
                                             const char *body,
                                             size_t body_len,
                                             int timeout_ms);

/*
 * Cierra el cuerpo de un stream abierto con
 * `tinta_h2_client_submit_stream`: envía END_STREAM y vacía la salida hasta
 * que nghttp2 lo ha entregado o vence `timeout_ms`. Un segundo cierre no
 * reenvía nada.
 */
tinta_h2_status tinta_h2_client_end_stream(int64_t session, int64_t handle,
                                           int timeout_ms);

/*
 * Avanza la sesión hasta que el stream `handle` tenga cabeceras o termine, o
 * hasta que terminen todos si `handle` es 0 (modo lote). `timeout_ms` es el
 * plazo de esta llamada, no el de una petición individual.
 */
tinta_h2_client_wait_result tinta_h2_client_wait(int64_t session,
                                                 int64_t handle,
                                                 int timeout_ms);

/*
 * Estado completo de una respuesta ya terminada o con cabeceras disponibles.
 * `ok == 0` solo si el stream falló; `kind` identifica el fallo.
 */
tinta_h2_result tinta_h2_client_response(int64_t handle);

/*
 * Entrega hasta `max_bytes` bytes del cuerpo de un stream abierto con
 * `streaming != 0`, avanzando la sesión y el flow control. En EOF devuelve
 * `ok == 1` con `needed == 1` (cadena vacía) y `eof == 1`.
 */
tinta_h2_client_read_result tinta_h2_client_read(int64_t session,
                                                 int64_t handle,
                                                 size_t max_bytes,
                                                 int timeout_ms, char *out,
                                                 size_t cap);

/* Envía RST_STREAM y descarta el cuerpo pendiente del stream. */
tinta_h2_status tinta_h2_client_reset(int64_t session, int64_t handle,
                                      uint32_t error_code);

/* Libera el estado nativo del stream; el handle de respuesta debe cerrarse. */
tinta_h2_status tinta_h2_client_release(int64_t session, int64_t handle);

/* 1 si la sesión puede aceptar streams nuevos (sin GOAWAY ni cierre). */
int tinta_h2_client_usable(int64_t session);

/* Streams concurrentes máximos negociados con el par; 0 si no se conoce. */
int32_t tinta_h2_client_remote_max_streams(int64_t session);

/*
 * Cierra la sesión, envía GOAWAY best-effort, libera nghttp2 y cierra el
 * transporte adoptado. Es idempotente a nivel de handle.
 */
tinta_h2_status tinta_h2_client_close(int64_t session);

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
 * F11.B.5d2: responde por bloques.
 *
 * `tinta_h2_server_begin` envía HEADERS y, si `send_body` es distinto de cero
 * y la longitud no es cero, deja abierto un DATA provider que no produce nada
 * hasta que el llamador escriba. `declared_length` es el Content-Length ya
 * validado por el llamador; -1 significa longitud desconocida. Con `send_body`
 * en cero (HEAD, 204, 304) se envía END_STREAM en HEADERS y no se admite
 * escritura. El proveedor se marca diferido cuando no hay datos, así que no se
 * acumula nada en nghttp2 ni en una cola de aplicación.
 *
 * `tinta_h2_server_write` bloquea hasta entregar todos los bytes al transporte
 * o agotar `timeout_ms`. Respeta la ventana remota: si el par no lee, lee
 * WINDOW_UPDATE/otros frames hasta que avance o venza el plazo. Un
 * RST_STREAM del par devuelve `TINTA_H2_STREAM_RESET`; una desconexión,
 * `TINTA_H2_CLOSED`; un plazo vencido, `TINTA_H2_TIMEOUT`.
 *
 * `tinta_h2_server_end` marca el final del cuerpo, envía los trailers
 * opcionales y vacía la salida hasta el cierre del stream o el plazo. Es
 * idempotente solo en el sentido de que un segundo `end` devuelve error; el
 * llamador no debe repetirlo.
 */
tinta_h2_status tinta_h2_server_begin(
    int64_t session, int32_t stream_id, int status, const char *headers,
    size_t headers_len, int64_t declared_length, int send_body,
    int timeout_ms);

tinta_h2_status tinta_h2_server_write(int64_t session, int32_t stream_id,
                                      const char *body, size_t body_len,
                                      int timeout_ms);

tinta_h2_status tinta_h2_server_end(int64_t session, int32_t stream_id,
                                    const char *trailers, size_t trailers_len,
                                    int timeout_ms);

/*
 * Marca la sesión de una conexión como cerrada por el shim de transporte.
 * Libera nghttp2 y los buffers cuando no queda ninguna llamada en curso.
 */
void tinta_h2_server_transport_closing(int64_t transport_handle);

#ifdef __cplusplus
}
#endif

#endif
