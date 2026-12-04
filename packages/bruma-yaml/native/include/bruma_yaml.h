#ifndef BRUMA_YAML_H
#define BRUMA_YAML_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera nativa de `bruma-yaml`: libyaml (MIT) más un shim que traduce los
 * eventos de YAML a un documento JSON canónico. El shim posee toda la memoria
 * que asigna; PenguScript solo copia el texto y nunca libera punteros nativos.
 */

typedef struct bruma_yaml_status {
  /* 1 si la operación terminó; 0 si falló. */
  int ok;
  /* Código estable de error (ver enum). */
  int kind;
  /* Posición 1-based del error; 0 cuando no aplica. */
  int line;
  int column;
  /* Bytes necesarios para el JSON de salida, incluido el NUL. */
  size_t needed;
  /* Número de documentos encontrados. */
  int documents;
} bruma_yaml_status;

enum {
  BRUMA_YAML_OK = 0,
  BRUMA_YAML_SYNTAX = 1,
  BRUMA_YAML_UNEXPECTED_END = 2,
  BRUMA_YAML_INVALID_UTF8 = 3,
  BRUMA_YAML_DUPLICATE_KEY = 4,
  BRUMA_YAML_DEPTH_LIMIT = 5,
  BRUMA_YAML_SIZE_LIMIT = 6,
  BRUMA_YAML_UNSUPPORTED_FEATURE = 7,
  BRUMA_YAML_INVALID_NUMBER = 8
};

/*
 * Primera pasada: valida el documento, aplica los límites y calcula cuántos
 * bytes necesita el JSON de salida. No escribe en `out`.
 */
bruma_yaml_status bruma_yaml_measure(const char *text, size_t len,
                                     int max_depth, size_t max_bytes,
                                     int max_nodes, int max_aliases,
                                     int max_anchors, int reject_duplicate_keys);

/*
 * Segunda pasada: repite la validación y escribe el JSON en `out`, que debe
 * tener al menos `cap` bytes. Devuelve el mismo estado que `measure`; si el
 * documento cambió entre pasadas, el resultado es un error de tamaño.
 */
bruma_yaml_status bruma_yaml_emit(const char *text, size_t len,
                                  int max_depth, size_t max_bytes,
                                  int max_nodes, int max_aliases,
                                  int max_anchors, int reject_duplicate_keys,
                                  char *out, size_t cap);

#ifdef __cplusplus
}
#endif

#endif
