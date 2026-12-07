/* SPDX-License-Identifier: MIT */

#ifndef TINTA_SERVER_H
#define TINTA_SERVER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` B.1.2c/B.4b: servidor TCP/HTTP sobre sockets
 * POSIX, en claro o con TLS servidor sobre OpenSSL 3.
 *
 * El shim solo liga, escucha, acepta, hace el handshake TLS y transporta
 * bytes. El parser HTTP/1.1, el framing, los límites y la construcción de
 * respuestas viven en PenguScript. Los handles son opacos y se validan contra
 * una tabla interna con generación: un identificador inventado no se
 * desreferencia.
 *
 * B.4c implementa HTTP/2 servidor sobre el shim nghttp2. La lista ALPN admite
 * `http/1.1` y `h2`; el callback de OpenSSL selecciona solo protocolos que el
 * servidor anuncia. Este shim sigue transportando bytes: la sesión nghttp2 y
 * el framing viven en `tinta_h2.c`.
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

typedef struct tinta_server_loop_status {
  int ok;
  int kind;
  /* 1 si el acceptor recibió una orden de parada o una señal. */
  int stopped;
  /* Conexiones aceptadas y todavía abiertas para este listener. */
  size_t active_connections;
  /* Workers que entraron en la cola y aún no salieron. */
  size_t active_workers;
} tinta_server_loop_status;

typedef struct tinta_server_queue_result {
  int ok;
  int kind;
  /* 1 si venció el plazo sin mensaje. */
  int timed_out;
  /* 1 si la cola está cerrada. */
  int closed;
  /* Conexión o listener asociado al mensaje. */
  int64_t handle;
  /* Código estable de error cuando `kind` es un error. */
  int code;
  /* Flags del mensaje (por ejemplo, conexión keep-alive). */
  int flags;
  /* Bytes necesarios para el payload en hexadecimal, incluido el NUL. */
  size_t needed;
} tinta_server_queue_result;

typedef struct tinta_server_tls_result {
  int ok;
  int kind;
  /* Protocolo ALPN negociado: 0 ninguno, 1 http/1.1, 2 h2, 3 otro. */
  int protocol;
} tinta_server_tls_result;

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
  TINTA_SERVER_BACKEND_FAILURE = 13,
  TINTA_SERVER_QUEUE_FULL = 14,
  TINTA_SERVER_QUEUE_CLOSED = 15,
  TINTA_SERVER_LIMIT = 16,
  TINTA_SERVER_STOPPED = 17,
  TINTA_SERVER_TLS_HANDSHAKE_FAILED = 18,
  TINTA_SERVER_TLS_CERTIFICATE = 19,
  TINTA_SERVER_TLS_CLIENT_AUTH = 20,
  TINTA_SERVER_INVALID_ALPN = 21,
  TINTA_SERVER_TLS_UNAVAILABLE = 22
};

/* Versiones TLS admitidas por el servidor. 0 pide el rango por defecto
 * (TLS 1.2..TLS 1.3). */
enum {
  TINTA_SERVER_TLS_VERSION_DEFAULT = 0,
  TINTA_SERVER_TLS_VERSION_12 = 1,
  TINTA_SERVER_TLS_VERSION_13 = 2
};

enum {
  TINTA_SERVER_TLS_ALPN_NONE = 0,
  TINTA_SERVER_TLS_ALPN_HTTP1 = 1,
  TINTA_SERVER_TLS_ALPN_H2 = 2,
  TINTA_SERVER_TLS_ALPN_OTHER = 3
};

/* Tipos de mensaje de la cola del servidor. */
enum {
  TINTA_SERVER_MESSAGE_CONNECTION = 0,
  TINTA_SERVER_MESSAGE_REQUEST = 1,
  TINTA_SERVER_MESSAGE_ERROR = 2,
  TINTA_SERVER_MESSAGE_TIMEOUT = 3,
  TINTA_SERVER_MESSAGE_DISCONNECTED = 4,
  TINTA_SERVER_MESSAGE_EVENT = 5
};

/* Códigos de evento de la cola de observabilidad (F11.B.6e). */
enum {
  TINTA_SERVER_EVENT_CONNECTION_ACCEPTED = 1,
  TINTA_SERVER_EVENT_CONNECTION_CLOSED = 2
};

/*
 * Cola acotada y thread-safe entre el acceptor/workers y el despachador
 * PenguScript. Cada mensaje lleva un payload binario; `queue_pop` lo entrega
 * en hexadecimal para no exponer punteros. Nunca crece sin límite: un empuje
 * con la cola llena espera hasta su plazo y devuelve `queue_full`.
 */
int64_t tinta_server_queue_new(int capacity);
tinta_server_status tinta_server_queue_close(int64_t queue);
tinta_server_status tinta_server_queue_push(int64_t queue, int kind,
                                            int64_t handle, int code, int flags,
                                            const char *data, size_t data_len,
                                            int timeout_ms);
/*
 * Saca un mensaje. Si `out` es NULL o `cap` es menor que `needed`, no consume
 * el mensaje y devuelve `needed` para que el llamador dimensione el buffer.
 */
tinta_server_queue_result tinta_server_queue_pop(int64_t queue, int timeout_ms,
                                                 char *out, size_t cap);
tinta_server_status tinta_server_queue_worker_enter(int64_t queue);
tinta_server_status tinta_server_queue_worker_exit(int64_t queue);
tinta_server_loop_status tinta_server_queue_state(int64_t queue);

/*
 * Empuje de evento no bloqueante. Si la cola está llena, incrementa el
 * contador de descartes y devuelve `queue_full`; nunca espera. El payload es
 * el nombre del protocolo (puede ser vacío) y no contiene secretos.
 */
tinta_server_status tinta_server_queue_push_event(int64_t queue,
                                                  int64_t handle, int code,
                                                  const char *protocol,
                                                  size_t protocol_len);
/* Descartes acumulados de la cola; el despachador los convierte en un error
 * `event_overflow` explícito. */
size_t tinta_server_queue_dropped(int64_t queue);

/*
 * Fija el protocolo (`http/1.1`, `h2`) de una conexión para que el evento de
 * cierre nativo lo incluya. El worker lo llama tras el handshake/ALPN y antes
 * de publicar el evento de aceptación. No cruza callbacks de C a PenguScript.
 */
tinta_server_status tinta_server_connection_observe(int64_t connection,
                                                    const char *protocol,
                                                    size_t protocol_len);

/*
 * Arranca un acceptor basado en `poll` que alimenta `queue` con conexiones
 * aceptadas y `event_queue` con eventos de conexión. Respeta
 * `max_connections` (0 usa el límite interno). Es un acceptor de un solo
 * hilo; los workers que consumen la cola son explícitos.
 */
tinta_server_status tinta_server_accept_loop_start(int64_t listener,
                                                   int64_t queue,
                                                   int64_t event_queue,
                                                   size_t max_connections);
/* Detiene y une el acceptor. Idempotente. */
tinta_server_status tinta_server_accept_loop_stop(int64_t listener);
/* Pide la parada ordenada sin bloquear; el acceptor se une con `_stop`. */
tinta_server_status tinta_server_loop_stop(int64_t listener);
/* 1 si hay parada pedida o una señal capturada. */
int tinta_server_stop_requested(int64_t listener);
tinta_server_loop_status tinta_server_loop_state(int64_t listener);
/* Cierra todas las conexiones vivas de este listener; devuelve cuántas. */
tinta_server_loop_status tinta_server_close_connections(int64_t listener);
/* 1 si una señal de parada (SIGTERM/SIGINT) fue capturada. */
int tinta_server_stop_signal(void);
/* Instala SIGTERM/SIGINT para parada ordenada (solo el servidor la llama). */
tinta_server_status tinta_server_install_stop_signals(void);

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
 * Liga un listener TCP y lo configura como servidor TLS.
 *
 * `cert_pem` es la cadena de certificados en PEM (hoja primero, luego las
 * intermedias) y `key_pem` la clave privada PEM sin contraseña. `client_ca_pem`
 * vacío desactiva la autenticación de cliente; si no está vacío, el handshake
 * exige un certificado de cliente firmado por esa CA. `min_version` y
 * `max_version` usan los códigos TINTA_SERVER_TLS_VERSION_*; 0 pide el rango
 * por defecto TLS 1.2..TLS 1.3. `alpn` es una lista separada por comas que
 * solo admite `http/1.1` y `h2`; el orden expresa la preferencia del servidor.
 * Sin ALPN del cliente, el worker decide si HTTP/1.1 es aceptable.
 *
 * No hay modo inseguro: sin certificado y clave válidos el bind falla. El
 * handshake se hace por conexión con `tinta_server_tls_handshake` y su fallo
 * cierra el socket y devuelve un código estable.
 */
tinta_server_bind_result tinta_server_bind_tls(
    const char *host, size_t host_len, int port, int backlog,
    const char *cert_pem, size_t cert_len, const char *key_pem,
    size_t key_len, const char *client_ca_pem, size_t client_ca_len,
    int min_version, int max_version, const char *alpn, size_t alpn_len);

/*
 * Hace el handshake TLS de servidor sobre una conexión ya aceptada.
 *
 * Es idempotente: si la conexión ya completó el handshake devuelve `ok` otra
 * vez. Si falla (certificado de cliente ausente o inválido, ALPN sin acuerdo,
 * cliente en claro, plazo vencido o error de OpenSSL), cierra el socket y
 * devuelve `TINTA_SERVER_TLS_HANDSHAKE_FAILED`,
 * `TINTA_SERVER_TLS_CLIENT_AUTH`, `TINTA_SERVER_INVALID_ALPN`,
 * `TINTA_SERVER_TIMEOUT` o el código de E/S correspondiente. El handle deja de
 * ser usable tras un fallo.
 */
tinta_server_tls_result tinta_server_tls_handshake(int64_t handle,
                                                   int timeout_ms);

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
