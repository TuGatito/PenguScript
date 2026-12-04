/*
 * bruma_yaml.c — shim de libyaml para PenguScript.
 *
 * Traduce los eventos de libyaml a un documento JSON canónico y aplica los
 * límites de seguridad antes de que PenguScript construya un `bruma::Value`:
 * profundidad, nodos, anclas, alias, tamaño y claves duplicadas. El shim es
 * código nativo: no promete memoria segura ni sustituye a las garantías de
 * PenguScript; solo acota la superficie que cruza la frontera.
 */

#include "bruma_yaml.h"

#include <yaml.h>

#include <limits.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
  char *data;
  size_t len;
  size_t cap;
  size_t limit;
  int overflow;
} out_buffer;

typedef struct {
  char *name;
  char *json;
  size_t len;
  int nodes;
} anchor_entry;

typedef struct {
  out_buffer out;
  int max_depth;
  int max_nodes;
  int max_aliases;
  int max_anchors;
  int reject_duplicate_keys;
  int nodes;
  int aliases;
  int anchors;
  int documents;
  int failed;
  int fail_kind;
  int fail_line;
  int fail_column;
  int line;
  int column;
  anchor_entry *anchors_data;
  size_t anchors_len;
  size_t anchors_cap;
} parse_context;

typedef struct key_slot {
  char *text;
  size_t len;
  size_t hash;
  int used;
} key_slot;

typedef struct {
  key_slot *slots;
  size_t cap;
  size_t len;
} key_table;

static bruma_yaml_status make_error(int kind, int line, int column, int documents) {
  bruma_yaml_status status;
  status.ok = 0;
  status.kind = kind;
  status.line = line < 1 ? 1 : line;
  status.column = column < 1 ? 1 : column;
  status.needed = 0;
  status.documents = documents;
  return status;
}

static void *xmalloc(size_t size) {
  if (size == 0) size = 1;
  return malloc(size);
}

static char *xstrndup(const char *text, size_t len) {
  char *copy = (char *)xmalloc(len + 1);
  if (copy == NULL) return NULL;
  if (len > 0) memcpy(copy, text, len);
  copy[len] = '\0';
  return copy;
}

static int buffer_reserve(out_buffer *buffer, size_t extra) {
  size_t need;
  size_t capacity;
  char *next;

  if (buffer->overflow) return 0;
  if (extra > SIZE_MAX - buffer->len - 1) {
    buffer->overflow = 1;
    return 0;
  }
  need = buffer->len + extra + 1;
  if (buffer->limit > 0 && need > buffer->limit) {
    buffer->overflow = 1;
    return 0;
  }
  if (need <= buffer->cap) return 1;

  capacity = buffer->cap == 0 ? 256 : buffer->cap;
  while (capacity < need) {
    if (capacity > SIZE_MAX / 2) {
      buffer->overflow = 1;
      return 0;
    }
    capacity *= 2;
  }
  next = (char *)realloc(buffer->data, capacity);
  if (next == NULL) {
    buffer->overflow = 1;
    return 0;
  }
  buffer->data = next;
  buffer->cap = capacity;
  return 1;
}

static int buffer_putc(out_buffer *buffer, char value) {
  if (!buffer_reserve(buffer, 1)) return 0;
  buffer->data[buffer->len++] = value;
  buffer->data[buffer->len] = '\0';
  return 1;
}

static int buffer_write(out_buffer *buffer, const char *text, size_t len) {
  if (len == 0) return 1;
  if (!buffer_reserve(buffer, len)) return 0;
  memcpy(buffer->data + buffer->len, text, len);
  buffer->len += len;
  buffer->data[buffer->len] = '\0';
  return 1;
}

static int buffer_puts(out_buffer *buffer, const char *text) {
  return buffer_write(buffer, text, strlen(text));
}

static int fail(parse_context *context, int kind, int line, int column) {
  if (!context->failed) {
    context->failed = 1;
    context->fail_kind = kind;
    context->fail_line = line < 1 ? 1 : line;
    context->fail_column = column < 1 ? 1 : column;
  }
  return 0;
}

static int fail_size(parse_context *context) {
  return fail(context, BRUMA_YAML_SIZE_LIMIT, context->line, context->column);
}

static int out_putc(parse_context *context, char value) {
  if (!buffer_putc(&context->out, value)) return fail_size(context);
  return 1;
}

static int out_write(parse_context *context, const char *text, size_t len) {
  if (!buffer_write(&context->out, text, len)) return fail_size(context);
  return 1;
}

static int out_puts(parse_context *context, const char *text) {
  if (!buffer_puts(&context->out, text)) return fail_size(context);
  return 1;
}

static int out_json_string(parse_context *context, const char *text, size_t len) {
  size_t index;
  if (!out_putc(context, '"')) return 0;
  for (index = 0; index < len; index += 1) {
    unsigned char value = (unsigned char)text[index];
    switch (value) {
      case '"':
        if (!out_puts(context, "\\\"")) return 0;
        break;
      case '\\':
        if (!out_puts(context, "\\\\")) return 0;
        break;
      case '\b':
        if (!out_puts(context, "\\b")) return 0;
        break;
      case '\f':
        if (!out_puts(context, "\\f")) return 0;
        break;
      case '\n':
        if (!out_puts(context, "\\n")) return 0;
        break;
      case '\r':
        if (!out_puts(context, "\\r")) return 0;
        break;
      case '\t':
        if (!out_puts(context, "\\t")) return 0;
        break;
      default:
        if (value < 0x20) {
          char escaped[8];
          (void)snprintf(escaped, sizeof(escaped), "\\u%04x", (unsigned)value);
          if (!out_puts(context, escaped)) return 0;
        } else if (!out_putc(context, (char)value)) {
          return 0;
        }
        break;
    }
  }
  return out_putc(context, '"');
}

static void free_anchors(parse_context *context) {
  size_t index;
  for (index = 0; index < context->anchors_len; index += 1) {
    free(context->anchors_data[index].name);
    free(context->anchors_data[index].json);
  }
  free(context->anchors_data);
  context->anchors_data = NULL;
  context->anchors_len = 0;
  context->anchors_cap = 0;
}

static anchor_entry *find_anchor(parse_context *context, const char *name) {
  size_t index;
  for (index = 0; index < context->anchors_len; index += 1) {
    if (strcmp(context->anchors_data[index].name, name) == 0) return &context->anchors_data[index];
  }
  return NULL;
}

static int store_anchor(parse_context *context, const char *name, size_t start, int nodes) {
  size_t len = context->out.len - start;
  char *json = xstrndup(context->out.data + start, len);
  anchor_entry *existing;
  if (json == NULL) return fail_size(context);

  context->anchors += 1;
  if (context->max_anchors >= 0 && context->anchors > context->max_anchors) {
    free(json);
    return fail(context, BRUMA_YAML_SIZE_LIMIT, context->line, context->column);
  }

  existing = find_anchor(context, name);
  if (existing != NULL) {
    free(existing->json);
    existing->json = json;
    existing->len = len;
    existing->nodes = nodes;
    return 1;
  }

  if (context->anchors_len == context->anchors_cap) {
    size_t next_cap = context->anchors_cap == 0 ? 8 : context->anchors_cap * 2;
    anchor_entry *next = (anchor_entry *)realloc(context->anchors_data, next_cap * sizeof(anchor_entry));
    if (next == NULL) {
      free(json);
      return fail_size(context);
    }
    context->anchors_data = next;
    context->anchors_cap = next_cap;
  }
  context->anchors_data[context->anchors_len].name = xstrndup(name, strlen(name));
  if (context->anchors_data[context->anchors_len].name == NULL) {
    free(json);
    return fail_size(context);
  }
  context->anchors_data[context->anchors_len].json = json;
  context->anchors_data[context->anchors_len].len = len;
  context->anchors_data[context->anchors_len].nodes = nodes;
  context->anchors_len += 1;
  return 1;
}

static int count_node(parse_context *context) {
  context->nodes += 1;
  if (context->max_nodes >= 0 && context->nodes > context->max_nodes) {
    return fail(context, BRUMA_YAML_SIZE_LIMIT, context->line, context->column);
  }
  return 1;
}

static void set_parser_error(yaml_parser_t *parser, parse_context *context) {
  int kind = BRUMA_YAML_SYNTAX;
  const char *problem = parser->problem == NULL ? "error de libyaml" : parser->problem;
  if (parser->error == YAML_READER_ERROR && strstr(problem, "UTF-8") != NULL) {
    kind = BRUMA_YAML_INVALID_UTF8;
  }
  fail(context, kind, (int)parser->problem_mark.line + 1, (int)parser->problem_mark.column + 1);
}

static int tag_is(const yaml_char_t *tag, const char *suffix) {
  static const char prefix[] = "tag:yaml.org,2002:";
  size_t prefix_len = sizeof(prefix) - 1;
  if (tag == NULL) return 0;
  if (strncmp((const char *)tag, prefix, prefix_len) != 0) return 0;
  return strcmp((const char *)tag + prefix_len, suffix) == 0;
}

static int check_container_tag(parse_context *context, const yaml_char_t *tag, const char *expected) {
  if (tag == NULL) return 1;
  if (tag_is(tag, expected)) return 1;
  return fail(context, BRUMA_YAML_UNSUPPORTED_FEATURE, context->line, context->column);
}

typedef enum {
  SCALAR_AUTO = 0,
  SCALAR_STRING,
  SCALAR_INT,
  SCALAR_FLOAT,
  SCALAR_BOOL,
  SCALAR_NULL,
  SCALAR_TIMESTAMP
} scalar_kind;

static int resolve_null(const char *text, size_t len) {
  if (len == 0) return 1;
  if (len == 1 && text[0] == '~') return 1;
  if (len == 4 && (strncmp(text, "null", 4) == 0 || strncmp(text, "Null", 4) == 0 || strncmp(text, "NULL", 4) == 0)) return 1;
  return 0;
}

static int equal_ignore_case(const char *text, size_t len, const char *word) {
  size_t index;
  size_t word_len = strlen(word);
  if (len != word_len) return 0;
  for (index = 0; index < len; index += 1) {
    char a = text[index];
    char b = word[index];
    if (a >= 'A' && a <= 'Z') a = (char)(a - 'A' + 'a');
    if (b >= 'A' && b <= 'Z') b = (char)(b - 'A' + 'a');
    if (a != b) return 0;
  }
  return 1;
}

static int resolve_bool(const char *text, size_t len, int *value) {
  if (equal_ignore_case(text, len, "true") || equal_ignore_case(text, len, "yes") ||
      equal_ignore_case(text, len, "on") || equal_ignore_case(text, len, "y")) {
    *value = 1;
    return 1;
  }
  if (equal_ignore_case(text, len, "false") || equal_ignore_case(text, len, "no") ||
      equal_ignore_case(text, len, "off") || equal_ignore_case(text, len, "n")) {
    *value = 0;
    return 1;
  }
  return 0;
}

static int digit_value(char value) {
  if (value >= '0' && value <= '9') return value - '0';
  if (value >= 'a' && value <= 'f') return value - 'a' + 10;
  if (value >= 'A' && value <= 'F') return value - 'A' + 10;
  return -1;
}

static int resolve_int(const char *text, size_t len, long long *value) {
  char stack[128];
  char *buffer = stack;
  size_t index;
  size_t written = 0;
  const char *cursor;
  int negative = 0;
  int base = 10;
  int any = 0;
  unsigned long long accumulator = 0;

  if (len == 0 || len >= sizeof(stack)) return 0;
  for (index = 0; index < len; index += 1) {
    if (text[index] != '_') buffer[written++] = text[index];
  }
  buffer[written] = '\0';
  cursor = buffer;
  if (*cursor == '+' || *cursor == '-') {
    negative = *cursor == '-';
    cursor += 1;
  }
  if (*cursor == '\0') return 0;

  if (cursor[0] == '0' && (cursor[1] == 'x' || cursor[1] == 'X')) {
    base = 16;
    cursor += 2;
  } else if (cursor[0] == '0' && (cursor[1] == 'b' || cursor[1] == 'B')) {
    base = 2;
    cursor += 2;
  } else if (cursor[0] == '0' && (cursor[1] == 'o' || cursor[1] == 'O')) {
    base = 8;
    cursor += 2;
  } else if (cursor[0] == '0' && cursor[1] != '\0') {
    base = 8;
    cursor += 1;
  }
  if (*cursor == '\0') return 0;

  for (; *cursor != '\0'; cursor += 1) {
    int digit = digit_value(*cursor);
    if (digit < 0 || digit >= base) return 0;
    if (accumulator > (ULLONG_MAX - (unsigned long long)digit) / (unsigned long long)base) return -1;
    accumulator = accumulator * (unsigned long long)base + (unsigned long long)digit;
    any = 1;
  }
  if (!any) return 0;
  if (negative) {
    if (accumulator > (unsigned long long)LLONG_MAX + 1ULL) return -1;
    *value = (long long)(-accumulator);
  } else {
    if (accumulator > (unsigned long long)LLONG_MAX) return -1;
    *value = (long long)accumulator;
  }
  return 1;
}

static int looks_float(const char *text, size_t len) {
  size_t index;
  int has_digit = 0;
  int has_marker = 0;
  for (index = 0; index < len; index += 1) {
    char value = text[index];
    if (value >= '0' && value <= '9') has_digit = 1;
    if (value == '.' || value == 'e' || value == 'E') has_marker = 1;
  }
  return has_digit && has_marker;
}

static int looks_special_float(const char *text, size_t len) {
  const char *body = text;
  size_t body_len = len;
  if (body_len > 0 && (body[0] == '+' || body[0] == '-')) {
    body += 1;
    body_len -= 1;
  }
  return equal_ignore_case(body, body_len, ".inf") || equal_ignore_case(body, body_len, ".nan");
}

static int resolve_float(const char *text, size_t len, double *value) {
  char stack[256];
  char *buffer = stack;
  size_t index;
  size_t written = 0;
  size_t position = 0;
  int negative = 0;
  int mantissa_digits = 0;
  int fraction_digits = 0;
  int extra_digits = 0;
  int exponent = 0;
  int exponent_negative = 0;
  int exponent_digits = 0;
  double mantissa = 0.0;

  if (len == 0 || len >= sizeof(stack)) return 0;
  for (index = 0; index < len; index += 1) {
    if (text[index] != '_') buffer[written++] = text[index];
  }
  buffer[written] = '\0';

  if (buffer[position] == '+' || buffer[position] == '-') {
    negative = buffer[position] == '-';
    position += 1;
  }
  while (buffer[position] >= '0' && buffer[position] <= '9') {
    int digit = buffer[position] - '0';
    if (mantissa_digits < 17) mantissa = mantissa * 10.0 + (double)digit;
    else extra_digits += 1;
    mantissa_digits += 1;
    position += 1;
  }
  if (buffer[position] == '.') {
    position += 1;
    while (buffer[position] >= '0' && buffer[position] <= '9') {
      int digit = buffer[position] - '0';
      if (mantissa_digits < 17) mantissa = mantissa * 10.0 + (double)digit;
      else extra_digits += 1;
      mantissa_digits += 1;
      fraction_digits += 1;
      position += 1;
    }
  }
  if (mantissa_digits == 0) return 0;

  if (buffer[position] == 'e' || buffer[position] == 'E') {
    position += 1;
    if (buffer[position] == '+' || buffer[position] == '-') {
      exponent_negative = buffer[position] == '-';
      position += 1;
    }
    while (buffer[position] >= '0' && buffer[position] <= '9') {
      if (exponent < 100000) exponent = exponent * 10 + (buffer[position] - '0');
      exponent_digits += 1;
      position += 1;
    }
    if (exponent_digits == 0) return 0;
  }
  if (buffer[position] != '\0') return 0;

  {
    long scale = (long)exponent * (exponent_negative ? -1 : 1) - (long)fraction_digits + (long)extra_digits;
    double result = mantissa * pow(10.0, (double)scale);
    if (!isfinite(result)) return 0;
    *value = negative ? -result : result;
  }
  return 1;
}

static int emit_int(parse_context *context, long long value) {
  char rendered[32];
  if (value >= INT_MIN && value <= INT_MAX) {
    (void)snprintf(rendered, sizeof(rendered), "%d", (int)value);
    return out_puts(context, rendered);
  }
  return 0;
}

static int emit_double(parse_context *context, double value) {
  char rendered[64];
  size_t len;
  if (!isfinite(value)) return fail(context, BRUMA_YAML_INVALID_NUMBER, context->line, context->column);
  (void)snprintf(rendered, sizeof(rendered), "%.17g", value);
  len = strlen(rendered);
  if (strchr(rendered, '.') == NULL && strchr(rendered, 'e') == NULL && strchr(rendered, 'E') == NULL) {
    if (len + 2 >= sizeof(rendered)) return fail_size(context);
    rendered[len++] = '.';
    rendered[len++] = '0';
    rendered[len] = '\0';
  }
  return out_puts(context, rendered);
}

static int emit_large_int(parse_context *context, long long value) {
  return emit_double(context, (double)value);
}

static int scalar_kind_for(parse_context *context, yaml_event_t *event, scalar_kind *kind) {
  const char *text = (const char *)event->data.scalar.value;
  size_t len = event->data.scalar.length;

  *kind = SCALAR_STRING;
  if (event->data.scalar.tag != NULL) {
    if (tag_is(event->data.scalar.tag, "str")) *kind = SCALAR_STRING;
    else if (tag_is(event->data.scalar.tag, "int")) *kind = SCALAR_INT;
    else if (tag_is(event->data.scalar.tag, "float")) *kind = SCALAR_FLOAT;
    else if (tag_is(event->data.scalar.tag, "bool")) *kind = SCALAR_BOOL;
    else if (tag_is(event->data.scalar.tag, "null")) *kind = SCALAR_NULL;
    else if (tag_is(event->data.scalar.tag, "timestamp")) *kind = SCALAR_TIMESTAMP;
    else return fail(context, BRUMA_YAML_UNSUPPORTED_FEATURE, context->line, context->column);
    return 1;
  }
  if (event->data.scalar.style != YAML_PLAIN_SCALAR_STYLE) {
    *kind = SCALAR_STRING;
    return 1;
  }
  if (resolve_null(text, len)) {
    *kind = SCALAR_NULL;
    return 1;
  }
  {
    int boolean = 0;
    if (resolve_bool(text, len, &boolean)) {
      *kind = SCALAR_BOOL;
      return 1;
    }
  }
  if (looks_special_float(text, len)) {
    *kind = SCALAR_FLOAT;
    return 1;
  }
  {
    long long integer = 0;
    int status = resolve_int(text, len, &integer);
    if (status == 1) {
      *kind = SCALAR_INT;
      return 1;
    }
    if (status == -1 && looks_float(text, len)) {
      *kind = SCALAR_FLOAT;
      return 1;
    }
  }
  if (looks_float(text, len)) {
    *kind = SCALAR_FLOAT;
    return 1;
  }
  *kind = SCALAR_STRING;
  return 1;
}

static int emit_scalar(parse_context *context, yaml_event_t *event) {
  scalar_kind kind;
  const char *text = (const char *)event->data.scalar.value;
  size_t len = event->data.scalar.length;

  if (!scalar_kind_for(context, event, &kind)) return 0;
  switch (kind) {
    case SCALAR_NULL:
      return out_puts(context, "null");
    case SCALAR_BOOL: {
      int boolean = 0;
      if (!resolve_bool(text, len, &boolean)) {
        return fail(context, BRUMA_YAML_INVALID_NUMBER, context->line, context->column);
      }
      return out_puts(context, boolean ? "true" : "false");
    }
    case SCALAR_INT: {
      long long integer = 0;
      int status = resolve_int(text, len, &integer);
      if (status == 1) {
        if (integer >= INT_MIN && integer <= INT_MAX) return emit_int(context, integer);
        return emit_large_int(context, integer);
      }
      if (status == -1) {
        double number = 0;
        if (resolve_float(text, len, &number)) return emit_double(context, number);
      }
      return fail(context, BRUMA_YAML_INVALID_NUMBER, context->line, context->column);
    }
    case SCALAR_FLOAT: {
      double number = 0;
      if (!resolve_float(text, len, &number)) {
        return fail(context, BRUMA_YAML_INVALID_NUMBER, context->line, context->column);
      }
      return emit_double(context, number);
    }
    case SCALAR_TIMESTAMP:
      return out_json_string(context, text, len);
    default:
      return out_json_string(context, text, len);
  }
}

static int parse_node(yaml_parser_t *parser, parse_context *context, int depth);
static int parse_node_event(yaml_parser_t *parser, parse_context *context, yaml_event_t *event, int depth);

static int parse_sequence(yaml_parser_t *parser, parse_context *context, yaml_event_t *event, int depth) {
  size_t start = context->out.len;
  int before = context->nodes;
  int first = 1;

  if (!count_node(context)) return 0;
  if (depth > context->max_depth) {
    return fail(context, BRUMA_YAML_DEPTH_LIMIT, context->line, context->column);
  }
  if (!check_container_tag(context, event->data.sequence_start.tag, "seq")) return 0;
  if (!out_putc(context, '[')) return 0;

  for (;;) {
    yaml_event_t child;
    if (!yaml_parser_parse(parser, &child)) {
      set_parser_error(parser, context);
      return 0;
    }
    if (child.type == YAML_SEQUENCE_END_EVENT) {
      yaml_event_delete(&child);
      break;
    }
    if (!first && !out_putc(context, ',')) {
      yaml_event_delete(&child);
      return 0;
    }
    first = 0;
    {
      int ok = parse_node_event(parser, context, &child, depth);
      yaml_event_delete(&child);
      if (!ok) return 0;
    }
  }
  if (!out_putc(context, ']')) return 0;
  if (event->data.sequence_start.anchor != NULL) {
    if (!store_anchor(context, (const char *)event->data.sequence_start.anchor, start, context->nodes - before)) return 0;
  }
  return 1;
}

static size_t key_hash(const char *text, size_t len) {
  size_t hash = (size_t)2166136261u;
  size_t index;
  for (index = 0; index < len; index += 1) {
    hash ^= (unsigned char)text[index];
    hash *= (size_t)16777619u;
  }
  return hash;
}

static void key_table_free(key_table *table) {
  size_t index;
  for (index = 0; index < table->cap; index += 1) {
    if (table->slots[index].used) free(table->slots[index].text);
  }
  free(table->slots);
  table->slots = NULL;
  table->cap = 0;
  table->len = 0;
}

static int key_table_grow(key_table *table, size_t minimum) {
  size_t capacity = 16;
  size_t index;
  key_slot *slots;
  while (capacity < minimum) {
    if (capacity > SIZE_MAX / 2) return 0;
    capacity *= 2;
  }
  slots = (key_slot *)calloc(capacity, sizeof(key_slot));
  if (slots == NULL) return 0;
  for (index = 0; index < table->cap; index += 1) {
    if (!table->slots[index].used) continue;
    {
      size_t target = table->slots[index].hash & (capacity - 1);
      while (slots[target].used) target = (target + 1) & (capacity - 1);
      slots[target] = table->slots[index];
    }
  }
  free(table->slots);
  table->slots = slots;
  table->cap = capacity;
  return 1;
}

/* 1 = insertada, 0 = duplicada, -1 = sin memoria. */
static int key_table_insert(key_table *table, const char *text, size_t len) {
  size_t hash;
  size_t index;
  if (table->cap == 0 || (table->len + 1) * 2 >= table->cap) {
    if (!key_table_grow(table, (table->len + 1) * 4)) return -1;
  }
  hash = key_hash(text, len);
  index = hash & (table->cap - 1);
  for (;;) {
    key_slot *slot = &table->slots[index];
    if (!slot->used) {
      char *copy = xstrndup(text, len);
      if (copy == NULL) return -1;
      slot->text = copy;
      slot->len = len;
      slot->hash = hash;
      slot->used = 1;
      table->len += 1;
      return 1;
    }
    if (slot->hash == hash && slot->len == len && memcmp(slot->text, text, len) == 0) return 0;
    index = (index + 1) & (table->cap - 1);
  }
}

static int parse_mapping(yaml_parser_t *parser, parse_context *context, yaml_event_t *event, int depth) {
  size_t start = context->out.len;
  int before = context->nodes;
  int first = 1;
  key_table keys;
  memset(&keys, 0, sizeof(keys));

  if (!count_node(context)) return 0;
  if (depth > context->max_depth) {
    return fail(context, BRUMA_YAML_DEPTH_LIMIT, context->line, context->column);
  }
  if (!check_container_tag(context, event->data.mapping_start.tag, "map")) return 0;
  if (!out_putc(context, '{')) return 0;

  for (;;) {
    yaml_event_t key;
    size_t key_start;
    size_t key_value_len;
    const char *key_value;

    if (!yaml_parser_parse(parser, &key)) {
      set_parser_error(parser, context);
      key_table_free(&keys);
      return 0;
    }
    if (key.type == YAML_MAPPING_END_EVENT) {
      yaml_event_delete(&key);
      break;
    }
    if (key.type != YAML_SCALAR_EVENT) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return fail(context, BRUMA_YAML_UNSUPPORTED_FEATURE, context->line, context->column);
    }

    context->line = (int)key.start_mark.line + 1;
    context->column = (int)key.start_mark.column + 1;
    if (!count_node(context)) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return 0;
    }
    if (key.data.scalar.tag != NULL && !tag_is(key.data.scalar.tag, "str") &&
        !tag_is(key.data.scalar.tag, "int") && !tag_is(key.data.scalar.tag, "float") &&
        !tag_is(key.data.scalar.tag, "bool") && !tag_is(key.data.scalar.tag, "null") &&
        !tag_is(key.data.scalar.tag, "timestamp")) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return fail(context, BRUMA_YAML_UNSUPPORTED_FEATURE, context->line, context->column);
    }

    key_value = (const char *)key.data.scalar.value;
    key_value_len = key.data.scalar.length;
    if (key_value_len == 2 && key_value[0] == '<' && key_value[1] == '<') {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return fail(context, BRUMA_YAML_UNSUPPORTED_FEATURE, context->line, context->column);
    }
    if (context->reject_duplicate_keys) {
      int inserted = key_table_insert(&keys, key_value, key_value_len);
      if (inserted == 0) {
        yaml_event_delete(&key);
        key_table_free(&keys);
        return fail(context, BRUMA_YAML_DUPLICATE_KEY, context->line, context->column);
      }
      if (inserted < 0) {
        yaml_event_delete(&key);
        key_table_free(&keys);
        return fail_size(context);
      }
    }

    if (!first && !out_putc(context, ',')) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return 0;
    }
    first = 0;
    key_start = context->out.len;
    if (!out_json_string(context, key_value, key_value_len)) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return 0;
    }
    if (!out_putc(context, ':')) {
      yaml_event_delete(&key);
      key_table_free(&keys);
      return 0;
    }
    if (key.data.scalar.anchor != NULL) {
      if (!store_anchor(context, (const char *)key.data.scalar.anchor, key_start, 1)) {
        yaml_event_delete(&key);
        key_table_free(&keys);
        return 0;
      }
    }
    yaml_event_delete(&key);

    if (!parse_node(parser, context, depth)) {
      key_table_free(&keys);
      return 0;
    }
  }

  key_table_free(&keys);
  if (!out_putc(context, '}')) return 0;
  if (event->data.mapping_start.anchor != NULL) {
    if (!store_anchor(context, (const char *)event->data.mapping_start.anchor, start, context->nodes - before)) return 0;
  }
  return 1;
}

static int parse_alias(parse_context *context, yaml_event_t *event) {
  const char *name = (const char *)event->data.alias.anchor;
  anchor_entry *entry;
  if (context->max_aliases >= 0 && context->aliases >= context->max_aliases) {
    return fail(context, BRUMA_YAML_SIZE_LIMIT, context->line, context->column);
  }
  context->aliases += 1;
  if (!count_node(context)) return 0;
  entry = find_anchor(context, name);
  if (entry == NULL) {
    return fail(context, BRUMA_YAML_SYNTAX, context->line, context->column);
  }
  if (context->max_nodes >= 0 && entry->nodes > context->max_nodes - context->nodes) {
    return fail(context, BRUMA_YAML_SIZE_LIMIT, context->line, context->column);
  }
  context->nodes += entry->nodes;
  return out_write(context, entry->json, entry->len);
}

static int parse_node_event(yaml_parser_t *parser, parse_context *context, yaml_event_t *event, int depth) {
  size_t start;
  int before;

  context->line = (int)event->start_mark.line + 1;
  context->column = (int)event->start_mark.column + 1;

  switch (event->type) {
    case YAML_SCALAR_EVENT:
      start = context->out.len;
      before = context->nodes;
      if (!count_node(context)) return 0;
      if (!emit_scalar(context, event)) return 0;
      if (event->data.scalar.anchor != NULL) {
        if (!store_anchor(context, (const char *)event->data.scalar.anchor, start, context->nodes - before)) return 0;
      }
      return 1;
    case YAML_SEQUENCE_START_EVENT:
      return parse_sequence(parser, context, event, depth + 1);
    case YAML_MAPPING_START_EVENT:
      return parse_mapping(parser, context, event, depth + 1);
    case YAML_ALIAS_EVENT:
      return parse_alias(context, event);
    default:
      return fail(context, BRUMA_YAML_SYNTAX, context->line, context->column);
  }
}

static int parse_node(yaml_parser_t *parser, parse_context *context, int depth) {
  yaml_event_t event;
  int ok;
  if (!yaml_parser_parse(parser, &event)) {
    set_parser_error(parser, context);
    return 0;
  }
  ok = parse_node_event(parser, context, &event, depth);
  yaml_event_delete(&event);
  return ok;
}

static size_t output_limit_for(size_t max_bytes) {
  if (max_bytes == 0) return 0;
  if (max_bytes > (SIZE_MAX - 4096) / 8) return SIZE_MAX;
  return max_bytes * 8 + 4096;
}

static bruma_yaml_status run_parse(const char *text, size_t len, int max_depth, size_t max_bytes,
                                   int max_nodes, int max_aliases, int max_anchors,
                                   int reject_duplicate_keys, char *dest, size_t cap) {
  parse_context context;
  yaml_parser_t parser;
  yaml_event_t event;
  int event_live = 0;
  bruma_yaml_status status;
  int first_document = 1;

  memset(&status, 0, sizeof(status));
  memset(&context, 0, sizeof(context));
  context.max_depth = max_depth;
  context.max_nodes = max_nodes;
  context.max_aliases = max_aliases;
  context.max_anchors = max_anchors;
  context.reject_duplicate_keys = reject_duplicate_keys;
  context.line = 1;
  context.column = 1;
  context.out.limit = output_limit_for(max_bytes);

  if (max_bytes > 0 && len > max_bytes) {
    return make_error(BRUMA_YAML_SIZE_LIMIT, 1, 1, 0);
  }
  if (!yaml_parser_initialize(&parser)) {
    return make_error(BRUMA_YAML_SYNTAX, 1, 1, 0);
  }
  yaml_parser_set_input_string(&parser, (const unsigned char *)text, len);

  if (!yaml_parser_parse(&parser, &event)) {
    set_parser_error(&parser, &context);
    goto done;
  }
  event_live = 1;
  if (event.type != YAML_STREAM_START_EVENT) {
    fail(&context, BRUMA_YAML_SYNTAX, 1, 1);
    goto done;
  }
  yaml_event_delete(&event);
  event_live = 0;

  if (!buffer_putc(&context.out, '[')) {
    fail_size(&context);
    goto done;
  }

  for (;;) {
    if (!yaml_parser_parse(&parser, &event)) {
      set_parser_error(&parser, &context);
      goto done;
    }
    event_live = 1;
    if (event.type == YAML_STREAM_END_EVENT) {
      yaml_event_delete(&event);
      event_live = 0;
      break;
    }
    if (event.type != YAML_DOCUMENT_START_EVENT) {
      fail(&context, BRUMA_YAML_SYNTAX, (int)event.start_mark.line + 1, (int)event.start_mark.column + 1);
      goto done;
    }
    context.line = (int)event.start_mark.line + 1;
    context.column = (int)event.start_mark.column + 1;
    yaml_event_delete(&event);
    event_live = 0;

    if (!first_document && !out_putc(&context, ',')) goto done;
    first_document = 0;
    context.documents += 1;

    if (!parse_node(&parser, &context, 0)) goto done;
    if (!yaml_parser_parse(&parser, &event)) {
      set_parser_error(&parser, &context);
      goto done;
    }
    event_live = 1;
    if (event.type != YAML_DOCUMENT_END_EVENT) {
      fail(&context, BRUMA_YAML_SYNTAX, (int)event.start_mark.line + 1, (int)event.start_mark.column + 1);
      goto done;
    }
    yaml_event_delete(&event);
    event_live = 0;
  }

  if (!buffer_putc(&context.out, ']')) {
    fail_size(&context);
    goto done;
  }
  if (context.out.limit > 0 && context.out.len + 1 > context.out.limit) {
    fail_size(&context);
    goto done;
  }

  status.ok = 1;
  status.kind = BRUMA_YAML_OK;
  status.line = 0;
  status.column = 0;
  status.needed = context.out.len + 1;
  status.documents = context.documents;
  if (dest != NULL) {
    if (cap < status.needed) {
      status.ok = 0;
      status.kind = BRUMA_YAML_SIZE_LIMIT;
      status.line = 1;
      status.column = 1;
      status.needed = 0;
    } else {
      memcpy(dest, context.out.data, context.out.len);
      dest[context.out.len] = '\0';
    }
  }

done:
  if (event_live) yaml_event_delete(&event);
  yaml_parser_delete(&parser);
  free(context.out.data);
  free_anchors(&context);
  if (context.failed) {
    return make_error(context.fail_kind, context.fail_line, context.fail_column, context.documents);
  }
  if (!status.ok) return make_error(BRUMA_YAML_SYNTAX, 1, 1, context.documents);
  return status;
}

bruma_yaml_status bruma_yaml_measure(const char *text, size_t len, int max_depth, size_t max_bytes,
                                     int max_nodes, int max_aliases, int max_anchors,
                                     int reject_duplicate_keys) {
  return run_parse(text, len, max_depth, max_bytes, max_nodes, max_aliases, max_anchors,
                   reject_duplicate_keys, NULL, 0);
}

bruma_yaml_status bruma_yaml_emit(const char *text, size_t len, int max_depth, size_t max_bytes,
                                  int max_nodes, int max_aliases, int max_anchors,
                                  int reject_duplicate_keys, char *out, size_t cap) {
  return run_parse(text, len, max_depth, max_bytes, max_nodes, max_aliases, max_anchors,
                   reject_duplicate_keys, out, cap);
}
