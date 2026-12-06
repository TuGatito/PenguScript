/* SPDX-License-Identifier: MIT */

#ifndef TINTA_WS_H
#define TINTA_WS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` F11.B.5a: códec RFC 6455 de WebSocket.
 *
 * El shim no posee sockets ni hace E/S. Mantiene un parser incremental con
 * estado, límites explícitos de frame y mensaje, valida el enmascarado según
 * el rol local, desenmascara, une fragmentos, valida UTF-8 y clasifica los
 * frames de control. El llamador lee bytes del transporte TCP/TLS/servidor y
 * los entrega con `tinta_ws_feed`; `tinta_ws_next` devuelve un evento cuando
 * el buffer ya contiene un frame completo.
 *
 * Los handles son opacos e indexados en una tabla interna con generación. Un
 * identificador inventado no se desreferencia y devuelve `TINTA_WS_CLOSED`.
 *
 * No hay permessage-deflate, extensiones, subprotocolos, callback C ni
 * punteros expuestos. El buffer de entrada está acotado por `max_message` y
 * `max_frame`; superarlos devuelve `TINTA_WS_LIMIT` y nunca trunca en
 * silencio.
 */

typedef struct tinta_ws_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} tinta_ws_status;

typedef struct tinta_ws_result {
  int ok;
  int kind;
  /* Opcode RFC 6455 del evento: 1 texto, 2 binario, 8 close, 9 ping, 10 pong. */
  int opcode;
  /* 1 si el frame trae FIN; los eventos de mensaje completo siempre lo traen. */
  int fin;
  /* 1 si el parser ya recibió un close y no acepta más frames. */
  int closed;
  /* Código de cierre del par (0 si no hay close). */
  int close_code;
  /* Bytes necesarios para el payload en hexadecimal, incluido el NUL. */
  size_t needed;
  /* Bytes necesarios para la razón de cierre en UTF-8, incluido el NUL. */
  size_t reason_needed;
} tinta_ws_result;

enum {
  TINTA_WS_OK = 0,
  TINTA_WS_INVALID_ARGUMENT = 1,
  TINTA_WS_INVALID_TIMEOUT = 2,
  TINTA_WS_CLOSED = 3,
  TINTA_WS_IO_FAILURE = 4,
  TINTA_WS_BACKEND_FAILURE = 5,
  TINTA_WS_PROTOCOL = 6,
  TINTA_WS_LIMIT = 7,
  TINTA_WS_TRUNCATED = 8,
  TINTA_WS_INVALID_UTF8 = 9,
  TINTA_WS_UNSUPPORTED = 10,
  TINTA_WS_NEED_MORE = 11
};

enum {
  TINTA_WS_OPCODE_CONTINUATION = 0,
  TINTA_WS_OPCODE_TEXT = 1,
  TINTA_WS_OPCODE_BINARY = 2,
  TINTA_WS_OPCODE_CLOSE = 8,
  TINTA_WS_OPCODE_PING = 9,
  TINTA_WS_OPCODE_PONG = 10
};

/*
 * Calcula `Sec-WebSocket-Accept` para `key`: base64(SHA-1(key + GUID)).
 * `out` no se toca si `cap` es menor que `needed`. Un `key` vacío o con NUL
 * devuelve `TINTA_WS_INVALID_ARGUMENT`.
 */
tinta_ws_status tinta_ws_accept_key(const char *key, size_t key_len, char *out,
                                   size_t cap);

/*
 * Genera una clave de cliente: base64 de 16 bytes aleatorios. `out` no se
 * toca si `cap` es menor que `needed`.
 */
tinta_ws_status tinta_ws_random_key(char *out, size_t cap);

/*
 * Crea un parser. `is_client` distingue el rol local para validar el bit de
 * máscara: el servidor exige frames enmascarados y el cliente no los admite.
 * `max_frame` y `max_message` deben ser mayores que cero; el primero acota un
 * frame y el segundo la suma de fragmentos de un mensaje. Devuelve 0 si los
 * límites no son válidos.
 */
int64_t tinta_ws_parser_new(int is_client, size_t max_frame, size_t max_message);

/* Libera el parser. Idempotente sobre handles ya liberados. */
tinta_ws_status tinta_ws_parser_free(int64_t parser);

/*
 * Añade bytes al buffer del parser. No interpreta ni trunca: si el buffer
 * supera el máximo acotado, devuelve `TINTA_WS_LIMIT`.
 */
tinta_ws_status tinta_ws_feed(int64_t parser, const char *data, size_t len);

/*
 * Bytes que faltan para poder entregar el siguiente evento. El llamador no
 * debe leer más de los indicados para mantener acotado el buffer. Si ya hay
 * un evento listo o el parser está cerrado/fallido, devuelve 0.
 */
size_t tinta_ws_wanted(int64_t parser);

/*
 * Extrae el siguiente evento. Si el buffer aún no contiene un frame completo
 * devuelve `ok == 0` con `TINTA_WS_NEED_MORE`.
 *
 * Para texto, binario, ping y pong, `out` recibe el payload en hexadecimal
 * terminado en NUL. Para close, `out` queda vacío y `reason_out` recibe la
 * razón UTF-8; `close_code` lleva el código. Un close se entrega una sola vez;
 * después el parser permanece cerrado.
 */
tinta_ws_result tinta_ws_next(int64_t parser, char *out, size_t cap,
                              char *reason_out, size_t reason_cap);

/*
 * Codifica un frame completo y lo escribe en `out` como hexadecimal terminado
 * en NUL. `fin` debe ser 0 o 1. El rol local decide el enmascarado: el cliente
 * enmascara con una clave aleatoria y el servidor no. Un frame de control debe
 * ser FIN=1 y payload <= 125 bytes. `out` no se toca si `cap` es menor que
 * `needed`.
 */
tinta_ws_status tinta_ws_encode(int64_t parser, int opcode, int fin,
                                const char *payload, size_t payload_len,
                                char *out, size_t cap);

/* 1 si el parser ya recibió un close o fue marcado como cerrado. */
int tinta_ws_is_closed(int64_t parser);

/* 1 si el parser falló de forma irreversible (protocolo, límite o UTF-8). */
int tinta_ws_has_failed(int64_t parser);

#ifdef __cplusplus
}
#endif

#endif
