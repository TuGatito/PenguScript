/* SPDX-License-Identifier: MIT */

#ifndef TINTA_ZLIB_H
#define TINTA_ZLIB_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `tinta` B.2b/B.6a: decodificación de contenido.
 *
 * gzip y deflate usan zlib; Brotli y Zstandard usan las fuentes vendorizadas
 * de `third_party/brotli` y `third_party/zstd`. No se usa memoria compartida
 * entre ellos: cada decodificador posee su estado y su salida.
 *
 * El shim posee el búfer descomprimido. PenguScript recibe un identificador
 * opaco (`int64_t`) validado contra una tabla interna con generación: un
 * identificador inventado no se desreferencia y devuelve `closed`. La salida
 * se copia en hexadecimal a un búfer del llamador; nunca se expone un puntero
 * nativo en la API pública.
 *
 * `max_out` es una cota dura del tamaño descomprimido. La decodificación se
 * detiene en cuanto el flujo supera esa cota, así que una bomba de compresión
 * no puede reservar ni producir más bytes que el límite. Brotli limita además
 * su ventana al máximo RFC 7932 (16 MiB) y Zstandard rechaza ventanas mayores
 * que el límite de salida solicitado (con un mínimo de 1 MiB y un techo de
 * 128 MiB).
 *
 * gzip usa el envoltorio RFC 1952: zlib verifica el CRC-32 y el tamaño ISIZE
 * del trailer. `deflate` acepta el formato zlib (RFC 1950) o el deflate crudo
 * (RFC 1951); el formato se elige por la cabecera zlib, sin reintentar ni
 * descomprimir dos veces. Brotli es RFC 7932; su formato no incluye checksum,
 * así que la verificación es estructural. Zstandard es RFC 8878 y verifica el
 * checksum cuando el frame lo declara. En las cuatro codificaciones un flujo
 * truncado, con basura al final, con un frame concatenado o con una
 * codificación desconocida devuelve un error estable.
 */

typedef struct tinta_zlib_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Bytes necesarios para la salida, incluido el NUL; 0 si no aplica. */
  size_t needed;
} tinta_zlib_status;

typedef struct tinta_zlib_decode_result {
  int ok;
  int kind;
  /* Identificador opaco del búfer descomprimido; 0 si falló. */
  int64_t handle;
  /* Bytes descomprimidos disponibles en el handle. */
  size_t out_len;
} tinta_zlib_decode_result;

typedef struct tinta_zlib_read_result {
  int ok;
  int kind;
  /* Bytes necesarios para el hexadecimal de salida, incluido el NUL. */
  size_t needed;
  /* Bytes descomprimidos leídos (no bytes hexadecimales). */
  size_t written;
} tinta_zlib_read_result;

typedef struct tinta_zlib_compress_result {
  int ok;
  int kind;
  /* Identificador opaco del búfer comprimido; 0 si falló. */
  int64_t handle;
  /* Bytes comprimidos disponibles en el handle. */
  size_t out_len;
} tinta_zlib_compress_result;

enum {
  TINTA_ZLIB_OK = 0,
  TINTA_ZLIB_INVALID_ARGUMENT = 1,
  TINTA_ZLIB_UNSUPPORTED_ENCODING = 2,
  TINTA_ZLIB_TRUNCATED = 3,
  TINTA_ZLIB_INVALID_DATA = 4,
  TINTA_ZLIB_CHECKSUM_MISMATCH = 5,
  TINTA_ZLIB_OUTPUT_TOO_LARGE = 6,
  TINTA_ZLIB_CLOSED = 7,
  TINTA_ZLIB_BACKEND_FAILURE = 8
};

/* Codificaciones admitidas por `tinta_zlib_decode`. */
enum {
  TINTA_ZLIB_GZIP = 1,
  TINTA_ZLIB_DEFLATE = 2,
  TINTA_ZLIB_BROTLI = 3,
  TINTA_ZLIB_ZSTD = 4
};

/*
 * Descomprime `data` con la codificación indicada y guarda el resultado en un
 * handle opaco. `max_out` acota los bytes descomprimidos; superarlo devuelve
 * `output_too_large`. La entrada es binaria y su longitud es explícita.
 *
 * El llamador debe cerrar el handle con `tinta_zlib_output_close` incluso si
 * no lee la salida.
 */
tinta_zlib_decode_result tinta_zlib_decode(int encoding, const char *data,
                                           size_t data_len, size_t max_out);

/*
 * Comprime `data` con la codificación indicada y guarda el resultado en un
 * handle opaco. `level` se acota por backend: zlib 0..9, Brotli 0..11 y
 * Zstandard 1..22 (0 usa el nivel por defecto). `max_out` es una cota dura del
 * tamaño comprimido; superarla devuelve `output_too_large` sin reservar más
 * memoria que el límite. gzip usa RFC 1952, deflate RFC 1950, Brotli RFC 7932
 * y Zstandard RFC 8878.
 *
 * El llamador debe cerrar el handle con `tinta_zlib_output_close` incluso si
 * no lee la salida. Un fallo del codificador se devuelve como error estable;
 * nunca se entrega un búfer parcial.
 */
tinta_zlib_compress_result tinta_zlib_compress(int encoding, const char *data,
                                               size_t data_len, int level,
                                               size_t max_out);

/* Bytes que necesita `tinta_zlib_output_read` para `max_bytes` en hexadecimal. */
tinta_zlib_status tinta_zlib_output_measure(int64_t handle, size_t offset,
                                            size_t max_bytes);

/*
 * Escribe en hexadecimal terminado en NUL hasta `max_bytes` bytes del handle,
 * empezando en `offset`. `out` debe tener al menos `cap` bytes; el llamador
 * obtiene `cap` de `tinta_zlib_output_measure`. No se escribe más allá de
 * `cap` y un handle inventado devuelve `closed`.
 */
tinta_zlib_read_result tinta_zlib_output_read(int64_t handle, size_t offset,
                                              size_t max_bytes, char *out,
                                              size_t cap);

/* Libera el búfer descomprimido. Un handle ya cerrado o inventado devuelve
 * `closed`. */
tinta_zlib_status tinta_zlib_output_close(int64_t handle);

#ifdef __cplusplus
}
#endif

#endif
