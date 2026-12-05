/* SPDX-License-Identifier: MIT */

#ifndef TINTA_HTTP_H
#define TINTA_HTTP_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` F11.B.2h: parser HTTP/1.1 con llhttp 9.5.0.
 *
 * El shim parsea únicamente el bloque de cabeceras (línea inicial + cabeceras
 * + CRLF final). El cuerpo, el chunked y su límites siguen en PenguScript en
 * este corte. llhttp produce los eventos; el shim los serializa en un formato
 * textual estable de sólo hexadecimal para que PenguScript no reciba
 * punteros ni memoria propiedad de llhttp:
 *
 *   <method_hex>\n
 *   <target_hex>\n
 *   <name_hex> <value_hex>\n   (una línea por cabecera, en orden)
 *
 * Las funciones no retienen punteros al buffer de entrada y no exponen
 * `raw<T>` ni `unsafe`. Un resultado `ok == 0` no escribe datos útiles.
 */

typedef struct tinta_http_result {
  /* 1 si el bloque de cabeceras se parseó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL. */
  size_t needed;
  /* 1 petición, 2 respuesta, 0 desconocido. */
  int message_type;
  /* Código de estado de una respuesta; 0 en peticiones. */
  int status;
  /* Método llhttp (enum llhttp_method) o 0 si no aplica. */
  int method;
  /* Versión HTTP declarada en la línea inicial. */
  int version_major;
  int version_minor;
  /* Número de cabeceras entregadas. */
  int header_count;
  /* 1 si llhttp vio Content-Length. */
  int has_content_length;
  /* Valor de Content-Length cuando `has_content_length == 1`. */
  uint64_t content_length;
  /* 1 si llhttp vio Transfer-Encoding: chunked como último coding. */
  int chunked;
  /* 1 si hubo cualquier Transfer-Encoding. */
  int transfer_encoding;
  /* Flags de conexión que llhttp dedujo de las cabeceras. */
  int connection_close;
  int connection_keep_alive;
  /* Errno de llhttp; sólo para diagnóstico interno, no es estable. */
  int parser_error;
} tinta_http_result;

typedef struct tinta_http_backend_info {
  int major;
  int minor;
  int patch;
  /* 1 si la implementación enlazada es la copia vendorizada. */
  int vendored;
} tinta_http_backend_info;

enum {
  TINTA_HTTP_OK = 0,
  TINTA_HTTP_INVALID_REQUEST = 1,
  TINTA_HTTP_INVALID_RESPONSE = 2,
  TINTA_HTTP_HEADER_TOO_LARGE = 3,
  TINTA_HTTP_UNSUPPORTED_METHOD = 4,
  TINTA_HTTP_UNSUPPORTED_VERSION = 5,
  TINTA_HTTP_DUPLICATE_CONTENT_LENGTH = 6,
  TINTA_HTTP_INVALID_ARGUMENT = 7,
  TINTA_HTTP_BUFFER_TOO_SMALL = 8,
  TINTA_HTTP_BACKEND_FAILURE = 9
};

/*
 * Parsea la línea de petición y las cabeceras de `data` (longitud `len`).
 * `max_header` acota el bloque; superarlo devuelve TINTA_HTTP_HEADER_TOO_LARGE.
 * Exige HTTP/1.0 o HTTP/1.1 y no interpreta el cuerpo.
 */
tinta_http_result tinta_http_parse_request_head(const char *data, size_t len,
                                                size_t max_header, char *out,
                                                size_t cap);

/*
 * Parsea la línea de estado y las cabeceras de una respuesta.
 *
 * `allow_http_10` permite HTTP/1.0 (respuesta a CONNECT). `skip_body` marca
 * una respuesta a HEAD para que llhttp no espere cuerpo. `min_status` y
 * `max_status` acotan el código aceptado. No interpreta el cuerpo.
 */
tinta_http_result tinta_http_parse_response_head(const char *data, size_t len,
                                                 size_t max_header,
                                                 int allow_http_10,
                                                 int skip_body, int min_status,
                                                 int max_status, char *out,
                                                 size_t cap);

/* Identidad de la implementación enlazada; sólo para pruebas internas. */
tinta_http_backend_info tinta_http_backend(void);

#ifdef __cplusplus
}
#endif

#endif
