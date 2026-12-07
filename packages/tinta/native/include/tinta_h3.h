/* SPDX-License-Identifier: MIT */

#ifndef TINTA_H3_H
#define TINTA_H3_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` F11.B.6b/F11.B.6c: servidor y cliente HTTP/3
 * sobre QUIC.
 *
 * El shim posee el socket UDP, las conexiones QUIC (ngtcp2 1.26.0) y las
 * sesiones HTTP/3/QPACK (nghttp3 1.19.0). La API de PenguScript solo ve
 * identificadores opacos y buffers hexadecimales: no se exponen punteros,
 * `raw<T>` ni `unsafe`.
 *
 * El servidor exige TLS 1.3 y ALPN `h3`; no hay modo inseguro ni fallback a
 * HTTP/1.1/HTTP/2 en el mismo socket UDP. Las respuestas se bufferizan antes
 * de enviarse; no se finge DATA incremental.
 *
 * El cliente F11.B.6c es explícito y directo: una conexión QUIC nueva por
 * petición, TLS 1.3 con verificación de certificado y nombre siempre activa,
 * SNI, ALPN `h3` obligatorio y cuerpos bufferizados. No hay modo inseguro,
 * proxy HTTP/3, redirects, reintentos de peticiones no idempotentes ni
 * migración de conexión.
 */

typedef struct tinta_h3_bind_result {
  int ok;
  int kind;
  /* Identificador opaco del servidor; 0 si falló. */
  int64_t handle;
  /* Puerto UDP local real; con `port == 0` es el efímero elegido por el SO. */
  int port;
} tinta_h3_bind_result;

typedef struct tinta_h3_event {
  int ok;
  int kind;
  /* 1 si venció el plazo sin una petición completa. */
  int timed_out;
  /* 1 si el servidor fue parado y no quedan peticiones pendientes. */
  int closed;
  /* Identificador opaco de la conexión QUIC. */
  int64_t connection;
  /* Identificador del stream bidireccional HTTP/3. */
  int64_t stream_id;
  /* Longitudes hexadecimales (incluido el NUL) de cada campo. */
  size_t method_needed;
  size_t scheme_needed;
  size_t authority_needed;
  size_t path_needed;
  size_t headers_needed;
  size_t body_needed;
} tinta_h3_event;

typedef struct tinta_h3_status {
  int ok;
  int kind;
} tinta_h3_status;

enum {
  TINTA_H3_OK = 0,
  TINTA_H3_INVALID_ARGUMENT = 1,
  TINTA_H3_BIND_FAILED = 2,
  TINTA_H3_ADDRESS_IN_USE = 3,
  TINTA_H3_TLS_CERTIFICATE = 4,
  TINTA_H3_TLS_HANDSHAKE_FAILED = 5,
  TINTA_H3_IO_FAILURE = 6,
  TINTA_H3_TIMEOUT = 7,
  TINTA_H3_CLOSED = 8,
  TINTA_H3_PROTOCOL = 9,
  TINTA_H3_BODY_TOO_LARGE = 10,
  TINTA_H3_HEADER_TOO_LARGE = 11,
  TINTA_H3_INVALID_REQUEST = 12,
  TINTA_H3_UNSUPPORTED = 13,
  TINTA_H3_LIMIT = 14,
  TINTA_H3_ALPN_MISMATCH = 15,
  TINTA_H3_HOSTNAME_MISMATCH = 16,
  TINTA_H3_GOAWAY = 17,
  TINTA_H3_STREAM_RESET = 18,
  TINTA_H3_CONNECT_FAILED = 19,
  TINTA_H3_DNS_FAILURE = 20,
  TINTA_H3_INVALID_CA = 21
};

enum {
  TINTA_H3_FIELD_METHOD = 0,
  TINTA_H3_FIELD_SCHEME = 1,
  TINTA_H3_FIELD_AUTHORITY = 2,
  TINTA_H3_FIELD_PATH = 3,
  TINTA_H3_FIELD_HEADERS = 4,
  TINTA_H3_FIELD_BODY = 5
};

/* 1 si el binario se compiló contra OpenSSL >= 3.5 con API QUIC TLS. */
int tinta_h3_available(void);

/*
 * Liga un servidor UDP/QUIC en `host:port`. `certificate_pem` y
 * `private_key_pem` son obligatorios y se validan antes de abrir red.
 */
tinta_h3_bind_result tinta_h3_server_bind(
    const char *host, size_t host_len, int port, const char *certificate_pem,
    size_t certificate_len, const char *private_key_pem,
    size_t private_key_len, size_t max_header, size_t max_body,
    int max_streams, int idle_timeout_ms, int handshake_timeout_ms);

/*
 * Avanza el event loop hasta una petición completa o el plazo. Las peticiones
 * inválidas, con cabeceras excesivas o con cuerpo excesivo se responden en el
 * shim (400/431/413) y no se entregan.
 */
tinta_h3_event tinta_h3_server_next(int64_t handle, int timeout_ms);

/* Copia un campo como hexadecimal ASCII (NUL incluido). */
tinta_h3_status tinta_h3_server_field(int64_t handle, int64_t connection,
                                      int64_t stream_id, int field, char *out,
                                      size_t cap);

/*
 * Envía una respuesta bufferizada. `headers` es `name: value\r\n` repetido.
 * `send_body == 0` conserva `content-length` pero no envía DATA (HEAD/204).
 */
tinta_h3_status tinta_h3_server_respond(int64_t handle, int64_t connection,
                                        int64_t stream_id, int status,
                                        const char *headers, size_t headers_len,
                                        const char *body, size_t body_len,
                                        int send_body, int timeout_ms);

/* GOAWAY/cierre ordenado: drena hasta `timeout_ms` y cierra las conexiones. */
tinta_h3_status tinta_h3_server_goaway(int64_t handle, int timeout_ms);

/* Cierre idempotente del servidor y de todas sus conexiones. */
tinta_h3_status tinta_h3_server_close(int64_t handle);

/*
 * Cliente HTTP/3 F11.B.6c. Cada llamada abre una conexión QUIC nueva, hace el
 * handshake TLS 1.3 con verificación de certificado y nombre, envía una única
 * petición HTTP/3 y devuelve la respuesta bufferizada. `headers` usa líneas
 * `name: value\r\n`; `ca_file` vacío usa las CAs del sistema. El resultado
 * queda en un handle opaco hasta `tinta_h3_client_release`.
 */
typedef struct tinta_h3_client_result {
  int ok;
  int kind;
  /* Identificador opaco del resultado; 0 si falló. */
  int64_t handle;
  /* Estado HTTP final (100..599) si `ok`. */
  int status;
  /* Longitudes hexadecimales (incluido el NUL) de cada campo. */
  size_t headers_needed;
  size_t body_needed;
  size_t trailers_needed;
} tinta_h3_client_result;

enum {
  TINTA_H3_CLIENT_FIELD_HEADERS = 0,
  TINTA_H3_CLIENT_FIELD_BODY = 1,
  TINTA_H3_CLIENT_FIELD_TRAILERS = 2
};

/*
 * `host` es el nombre DNS o literal IP para SNI y verificación; `path` incluye
 * query y empieza por `/` (o `*`). `body` puede ser binario. El límite de
 * cuerpo se aplica a la petición y a la respuesta.
 */
tinta_h3_client_result tinta_h3_client_request(
    const char *host, size_t host_len, int port, const char *method,
    size_t method_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, const char *ca_file,
    size_t ca_file_len, int timeout_ms, size_t max_header, size_t max_body,
    int max_streams, int idle_timeout_ms, int handshake_timeout_ms);

/* Copia un campo del resultado como hexadecimal ASCII (NUL incluido). */
tinta_h3_status tinta_h3_client_field(int64_t handle, int field, char *out,
                                      size_t cap);

/* Libera el resultado. Es idempotente; un handle inválido devuelve CLOSED. */
tinta_h3_status tinta_h3_client_release(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif /* TINTA_H3_H */
