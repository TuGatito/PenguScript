## Standard Library
---

La **referencia exacta** (módulo → runes, métodos y firmas) se genera desde el
código en [`stdlib_api.md`](stdlib_api.md) con `bun run scripts/gen_stdlib_docs.ts`;
las tablas de este documento resumen qué ofrece cada capa. El catálogo del
navegador (`std/js/`, solo con `--target js`) tiene su propia referencia en
[`stdlib_js.md`](stdlib_js.md), generada con `bun run gen:std-js-docs`.

Every stdlib module must be imported with `invoke`. There are no builtins. Each module is one or two files:

- **`<module>.d.pengu`** — declaration file. Signatures without bodies. The implementation is a C++ primitive (FFI/intrinsic).
- **`<module>.pengu`** — implementation file. Pure PenguScript, con sus propias primitivas declaradas con `declare`.

Un módulo se resuelve a **un solo archivo**: `<module>.pengu` si existe, si no `<module>.d.pengu`. Si necesitas primitivas y API segura en el mismo módulo, declara las primitivas con `declare` dentro del `.pengu` (es lo que hacen `std/math`, `std/io` o `std/char`).

Las primitivas declaradas con `declare` están centralizadas: el generador C++ solo emite la llamada al helper de `src/codegen/runtime_source.ts` o a la función de la librería estándar de C++ mapeada en `BUILTIN_FUNCTIONS`.

### Estado en 0.1.0

Ya implementado y cubierto por pruebas:

| Archivo | Contenido |
|---------|-----------|
| `std/math.pengu` | Constantes `pi`, `e`, `tau`, `phi`, `sqrt2`, `ln2`, `ln10`; trigonometría completa, `exp*`, `ln`, `log2`, `log10`, `cbrt`, `hypot`, `fmod`, `trunc`, `nearbyint`, `fdim`, `fmax`, `fmin`, `copysign`, `fma`, `signbit`, `is_finite`, `is_infinite`, `is_nan`, `infinite`, `not_a_number`, `gcd`, `lcm`; utilidades `lerp`, `inverse_lerp`, `remap`, `clamp01`, `smoothstep`, `smootherstep`, `deg_to_rad`, `rad_to_deg`, `wrap`, `wrap_angle`, `lerp_angle`, `move_towards`, `damp`, `approx_eq`, `sign`, `min3`, `max3`, `average`, `ipow`, `is_power_of_two`, `next_power_of_two`, `align_up`. |
| `std/char.pengu` | `char`: `is_digit`, `is_alpha`, `is_alphanumeric`, `is_space`, `is_upper`, `is_lower`, `is_ascii`, `is_hex_digit`, `is_control`, `is_punctuation`, `code`, `digit_value`, `hex_value`, `to_upper`, `to_lower`. |
| `std/integers.pengu` | `int8_t`…`uint64_t`: límites `max_value`/`min_value`, `abs`, `sign`, `min`, `max`, `clamp`, `is_even`, `is_odd`, `is_positive`, `is_negative`, `is_zero`, `to_int`, `to_int64`, `to_uint64`, `to_double`, `to_size` (archivo generado por `scripts/gen_integers.ts`). |
| `std/fs.pengu` | `read_to_string`, `read_bytes`, `write_string`, `write_bytes`, `append_string`, `append_line`, `read_lines`, `write_lines`, `exists`, `is_file`, `is_dir`, `remove`, `remove_if_exists`, `create_dir`, `ensure_dir`, `list_dir`, `file_size`, `rename`, `copy`, `canonicalize`, `read_or`, `write_new`. |
| `std/path.pengu` | `separator`, `is_absolute`, `join`, `join_all`, `file_name`, `extension`, `stem`, `parent_dir`, `with_extension`, `normalize`, `components`. |
| `std/time.pengu` | Runes `Duration`, `Instant`, `DateTime`; `now_millis`, `now_nanos`, `now_seconds`, `monotonic_*`, `sleep_millis`, `parts`, `format_datetime`; `duration_from_millis/seconds/double_seconds/minutes/hours/days`, `duration_zero`, `instant_now`, `instant_from_millis`, `datetime_now`, `datetime_from_millis`. |
| `std/random.pengu` | `int`, `float`, `bool`, `seed`, `float_range`, `chance`, `int_range`, `seed_from_time`; miembros `shuffle()` y `choose()` en secuencias. |
| `std/os.pengu` | `args`, `get_env`, `set_env`, `exit`, `pid`, `home_dir`, `temp_dir`, `current_dir`, `platform`, `arch`, `cpu_count`, `env_or`, `has_env`. |
| `std/assert.d.pengu` | `that`, `fail`. |
| `std/io.pengu` | `println`, `print`, `eprintln`, `eprint` (variádicas `...partes: any`) sobre `write_values` / `eprint_values` / `read_line`; `read_line_trimmed`, `read_all`, `flush`, `is_terminal`, `read_char`. |
| `std/format.pengu` | `format(...partes: any) -> string` sobre `format_values`; `fixed(valor, decimales)`, `scientific(valor, decimales)`, `radix(valor, base)`, `hex`/`bin`/`oct`, `pad_left`/`pad_right`/`center` (y sus variantes `_with`), `join(partes, separador)`, `separated(valor, separador)` y `template(texto, ...partes)`. |
| `std/log.pengu` | Omen `Level` (`Debug`, `Info`, `Warn`, `Error`) con `name()` y `to_int()`; `debug`, `info`, `warn`, `error`; `set_level(nivel)`, `level()`, `enabled(nivel)` y `timestamped(activo)`. Filtra por nivel (`info` por defecto) y antepone `[nivel] [HH:MM:SS]` si la marca de tiempo está activa. |

El bloque `declare` marca las funciones que implementa el runtime del compilador; el generador C++ no emite cuerpo para ellas, solo la llamada al helper correspondiente.

`std/io`, `std/format` y `std/log` ya son módulos PenguScript: declaran sus primitivas con `declare` (que reciben `vector<any>`) y ofrecen la API variádica en el propio lenguaje. `std/log` mantiene su estado (nivel mínimo y marca de tiempo) en el runtime. Cada argumento `any` se empaqueta como `::pengu::Value`, que guarda su renderizador de `Display`.

### Enchanting de tipos incorporados

Estos módulos no exportan funciones libres: añaden métodos a los tipos
incorporados mediante bloques `enchanting`. Hay que importarlos de forma
explícita para que los métodos existan en el archivo:

| Archivo | Métodos que añade |
|---------|-------------------|
| `std/string.pengu` | `string`: `compare`, `compare_ignore_case`, `is_empty`, `starts_with`, `ends_with`, `contains`, `find`, `rfind`, `find_from`, `count`, `trim`, `trim_start`, `trim_end`, `trim_matches`, `trim_start_matches`, `trim_end_matches`, `to_upper`, `to_lower`, `capitalize`, `decapitalize`, `title_case`, `replace`, `replace_first`, `remove_prefix`, `remove_suffix`, `split`, `split_whitespace`, `split_lines`, `chars`, `bytes`, `char_count`, `get`, `mut pop`, `repeat`, `pad_start`/`pad_end`/`pad_center` (y `_with`), `reverse`, `insert_at`, `remove_range`, `truncate`, `substring`, `is_ascii`/`is_alphabetic`/`is_numeric`/`is_alphanumeric`/`is_whitespace`/`is_upper`/`is_lower`, `to_int`, `to_double`, `to_bool`, `escape`, `unescape`. |
| `std/vector.pengu` | `vector<T>`: `is_empty`, `first`, `last`, `index_of`, `contains`, `join`, `get_or`, `first_or`, `last_or`, `mut remove`, `mut remove_all`, `mut extend`, `mut retain`, `mut fill`, `mut swap`, `mut rotate_left`, `mut rotate_right`, `any`, `all`, `none`, `count_if`, `find_if`, `position_if`, `fold`, `map`, `filter`, `mut transform`, `min`, `max`, `is_sorted`, `mut sort_by`, `sorted`, `sorted_by`, `mut dedup`, `binary_search`, `take`, `skip`, `slice`, `chunks`, `windows`, `enumerate`, `sum`, `product`. |
| `std/array.pengu` | `array<T, N>`: `is_empty`, `first`, `last`, `index_of`, `contains`, `to_vector`, `reversed`, `slice`, `join`, `min`, `max`, `find_if`, `any`, `all`, `none`, `sum`, `product`. |
| `std/map.pengu` | `map<K, V>`: `is_empty`, `contains_key`, `keys_list`, `values_list`, `mut get_or_insert`, `mut update`, `entries`, `first_key`, `last_key`, `mut merge`, `mut retain`; builtins: `get`, `get_or`, `insert`, `insert_or_assign`, `remove`, `contains`, `keys`, `values`, `clear`. |
| `std/set.pengu` | `set<T>`: `is_empty`, `contains`, `to_vector`, `union`, `intersection`, `difference`, `symmetric_difference`, `is_subset`, `is_superset`, `is_disjoint`, `mut insert_all`, `mut remove_all`, `mut extend`, `mut retain`, `first`, `last`, `map`, `filter`, `to_sorted_vector`. |
| `std/optional.pengu` | `T?`: `is_empty`, `or_else`, `filter`, `to_vector`, `map`, `and_then`, `or_else_get`, `zip`, `any`. |
| `std/pair.pengu` | `pair<A, B>`: `swap`, `to_tuple`. |
| `std/tuple.pengu` | `tuple<A, B>` y `tuple<A, B, C>`: `len`, `swap`, `to_pair`, `first`, `second`, `third`. |
| `std/int.pengu` | `int`: `abs`, `min`, `max`, `clamp`, `is_even`, `is_odd`, `is_positive`, `is_negative`, `is_zero`, `sign`, `between`, `div_floor`, `div_ceil`, `mod_floor`, `mod_euclid`, `pow`, `wrap`, `next_multiple_of`, `abs_diff`, `digits`, `is_power_of_two`, `to_double`, `to_float`, `to_int64`, `to_size`, `to_radix`. |
| `std/double.pengu` | `double`: `abs`, `min`, `max`, `clamp`, `between`, `sqrt`, `cbrt`, `pow`, `exp`, `ln`, `log2`, `log10`, `floor`, `ceil`, `round`, `trunc`, `fract`, `round_to`, `hypot`, `is_finite`, `is_infinite`, `is_nan`, `is_sign_negative`, `signum`, `lerp`, `approx_eq`, `to_radians`, `to_degrees`, `to_fixed`, `to_scientific`, `to_int`, `to_float`, `to_long_double`. |
| `std/float.pengu` | `float`: la misma superficie que `double` (con `to_fixed`/`to_scientific` y conversiones propias). |
| `std/long_double.pengu` | `long double`: la misma superficie que `double`. |
| `std/ordering.pengu` | `Ordering`: `then`, `to_int`, `then_with`. |
| `std/deque.pengu` | `deque<T>`: doble extremo: `is_empty`, `first`, `last`, `get_or`, `index_of`, `contains`, `to_vector`, `join`; builtins: `push`, `push_front`, `pop`, `pop_front`, `insert_at`, `remove_at`, `clear`. |
| `std/iter.pengu` | `iter::map`, `filter`, `fold`, `count_if`, `any`, `all`, `none_of`, `find`, `position`, `zip`, `enumerate`, `take`, `skip`, `chain`, `flatten` (genéricos: se llaman con argumentos de tipo explícitos, `iter::map<int, string>(ref(xs), f)`). |
| `std/sort.pengu` | `sort::insertion_sort`, `is_sorted`, `binary_search_sorted`, `sorted_copy` (genéricos; sirven para runes con `operator <=>`). |
| `std/result.pengu` | `Result<T, E>` con `is_ok`, `is_err`, `value`, `value_or`, `error`, `error_or`, `expect`, `to_string`; libres `ok`, `err`, `map`, `map_err`, `and_then`, `from_optional`. |
| `std/test.pengu` | `test::is_true`, `is_false`, `equal`, `not_equal`, `is_some`, `is_none`; panican con un mensaje si fallan. |
| `std/memory.pengu` | `unique<T>`/`shared<T>`: `get`, `mut set`; `weak<T>`: `is_alive`. |
| `std/geometry.pengu` | Runes `Vec2`, `Vec3`, `Rect` y `Transform2D`. `Vec2`/`Vec3`: `length_squared`, `length`, `dot`, `cross`, `normalized`, `distance_to`, `direction_to`, `lerp`, `angle`, `rotated`, `perpendicular`, `abs`, `clamp_length`, `is_zero`, `equals`, `mut add`, `mut scale`, `mut move_towards`; operadores `+`, `-`, `*`, `/`, `==`, `<=>` y `to_string`. `Rect`: `right`, `bottom`, `center`, `area`, `is_empty`, `contains`, `contains_rect`, `intersects`, `intersection`, `union`, `expanded`, `translated`, `overlaps`. `Transform2D`: `apply`, `apply_direction`, `inverse_apply`. Libres: `vec2`, `zero_vec2`, `unit_vec2`, `vec3`, `zero_vec3`, `rect`, `rect_from_center`, `transform_identity`, `transform_at`. |
| `std/easing.pengu` | `linear`, `clamp_unit`, `ping_pong`, `steps`, `smoothstep`, `smootherstep`, `quadratic_*`, `cubic_*`, `quartic_*`, `quintic_in/out`, `sine_*`, `exponential_*`, `circular_*`, `back_*`, `bounce_*`, `elastic_*` (con variantes `in`, `out` e `in_out`). |
| `std/noise.pengu` | `hash`, `suavizar`, `mezclar`, `value_1d`, `value_2d`, `signed_2d`, `fractal_2d(x, y, octavas, semilla = 0, lacunaridad = 2.0, ganancia = 0.5)`, `turbulence_2d`, `ridged_2d`. Determinista: la misma posición y semilla dan el mismo valor. |
| `std/color.pengu` | Rune `Color {r, g, b, a}` con `clamped`, `with_alpha`, `is_opaque`, `is_transparent`, `luminance`, `inverted`, `scale`, `lerp`, `red8`/`green8`/`blue8`/`alpha8`, `to_rgb8`, `to_rgba8`, `to_hex`, `to_hex_rgba`, `to_hsv`. Libres: `rgb`, `rgba`, `byte_a_double`, `from_rgb8`, `from_hex(0xRRGGBB)`, `from_hsv`, `white`, `black`, `transparent`. |
| `std/physics.pengu` | Rune `Body {position, velocity, mass, restitution}` con `speed`, `is_moving`, `momentum`, `kinetic_energy`, `mut apply_force`, `mut apply_impulse`, `mut apply_gravity`, `mut integrate`, `mut damp`, `mut bounce_floor`, `mut bounce_bounds`, `mut stop`. Libres: `body`, `body_at`, `body_moving`, `gravity_force`, `step` (funcional: `cuerpo = physics::step(cuerpo, gravedad, amortiguacion, dt)`). |

Los tipos de un módulo importado se pueden nombrar cualificados: `result::Result<int, string>`, `time::Duration`, `geometry::Vec2`. Si escribes solo el nombre base, el checker sugiere el nombre completo cuando es único.

### Módulos previstos (fases F7–F9)

El plan `scratch/plan_stdlib.md` define el resto de la biblioteca. `std/sys` de la sección siguiente es el diseño objetivo: todavía **no existe** como archivo y se implementará en una fase posterior. `std/ffi` ya existe con los buffers de C (F5 de los bindings).

### Layer 0 — FFI

| Module | Files | Contents |
|--------|-------|----------|
| `std/sys` | `.d.pengu` | OS syscalls: `read`, `write`, `open`, `close`, `stat`, `lseek`, `mmap`, `munmap`, `exit`, `getpid`, `kill`, `signal`, `fork`, `execve`, `getenv`, `setenv`, `socket`, `bind`, `listen`, `accept`, `connect`. All `unsafe`. |
| `std/ffi.pengu` | `.pengu` | Buffers de C: rune `CString { datos: vector<char> }` con `mut ptr` (`raw<char>`), `text`, `len`, `capacity`, `is_empty`, `mut clear`, `mut set` y `to_string`; libres `cstring(texto, capacidad = 0)`, `read(ptr)` y `write(ptr, texto)` para punteros sueltos. Los punteros se usan dentro de `unsafe`. |

### Layer 1 — Intrinsics on built-in types

These modules declare the methods the compiler already knows how to emit for primitive and container types. They are **documented intrinsics**: the compiler knows the C++ translation, and the `.d.pengu` is the visible signature.

| Module | Files | Contents |
|--------|-------|----------|
| `std/core` | `.d.pengu` | Methods on `int`, `intN`, `uintN`, `float`, `double`, `bool`, `char`: `try_from`, `from`, `abs`, `min`, `max`, `is_nan`, `is_infinite`, `to_string`, `clamp`, `sign`. |
| `std/string` | `.d.pengu` + `.pengu` | `.d`: `find`, `rfind`, `split`, `replace`, `substr`, `trim`, `starts_with`, `ends_with`, `chars`, `bytes`, `to_lowercase`, `to_uppercase`. `.p`: `join`, `format`, `escape`, `align`. |
| `std/string_view` | `.d.pengu` | Methods on `string_view`: `substr`, `starts_with`, `ends_with`, `find`, `compare`, `to_string`. |
| `std/vector` | `.d.pengu` | `push`, `pop`, `pop_opt`, `insert`, `remove_at`, `clear`, `sort`, `reverse`, `contains`, `index_of`, `resize`, `reserve`, `capacity`, `shrink_to_fit`. |
| `std/array` | `.d.pengu` | `contains`, `index_of`, `reverse`, `sort`, `iter`. |
| `std/map` | `.d.pengu` | `get`, `get_or`, `get_all`, `insert`, `insert_all`, `remove`, `remove_all`, `key_count`, `keys`, `values`. |
| `std/set` | `.d.pengu` | `contains`, `insert`, `remove`, `union`, `intersection`, `difference`, `is_subset`, `is_superset`. |
| `std/optional` | `.d.pengu` + `.pengu` | `.d`: `has_value`, `value`, `value_or`, `reset`. `.p`: `map`, `and_then`, `or_else`, `ok_or`. |
| `std/memory` | `.d.pengu` | Methods on `unique<T>`, `shared<T>`, `weak<T>`: `get`, `release`, `reset`, `use_count`, `lock`, `expired`. |
| `std/ordering` | `.d.pengu` | Methods on `Ordering`: `is_lt`, `is_eq`, `is_gt`, `reverse`, `then`, `then_with`. |

### Layer 2 — Basic services (v0.1.0)

All `.pengu`, built on `std/sys` and `std/ffi`.

| Module | Files | Contents |
|--------|-------|----------|
| `std/io` | `.pengu` | `print`, `println`, `eprint`, `eprintln`, `read_line`, `read`, `write`, `flush`. `File` rune (`open`, `read`, `write`, `seek`, `close`). `BufReader`, `BufWriter`. |
| `std/fs` | `.pengu` | `read_file`, `write_file`, `append_file`, `remove`, `rename`, `copy`, `exists`, `is_file`, `is_dir`, `mkdir`, `rmdir`, `read_dir`, `list_dir`, `symlink`, `read_link`, `canonicalize`, `metadata`. |
| `std/file` | `.pengu` | `File` con `open`, `create`, `append`, `read_line`, `read_all`, `write`, `write_line`, `flush`, `is_eof`, `close`, `sync`, `sync_data`, `size`, `read_at`, `write_at`, `truncate`, `lock_exclusive`, `try_lock_exclusive`, `lock_shared`, `unlock`, `map`; rune `MappedFile` (`len`, `is_writable`, `is_open`, `read_at`, `write_at`, `flush`, `close`); libres `read_text`, `write_text`, `append_text`. |
| `std/process` | `.pengu` | `run` (código de salida), `status`, `output` (captura la salida estándar), `exit` y `run_argv` (programa + `vector<string>` sin shell; devuelve `CommandResult` con `started`, `code`, `stdout`, `stderr`, `error` e `is_ok`). |
| `std/crypto` | `.pengu` | `sha256` y `sha256_hex` (SHA-256 en hexadecimal). |
| `std/path` | `.pengu` | `Path` rune: `join`, `parent`, `file_name`, `stem`, `extension`, `is_absolute`, `components`, `normalize`, `to_string`. |
| `std/math` | `.pengu` | `<cmath>` wrappers: `sqrt`, `pow`, `cbrt`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `log`, `log2`, `log10`, `exp`, `floor`, `ceil`, `round`, `trunc`, `abs`, `min`, `max`, `clamp`. Constants: `pi`, `e`, `inf`, `nan`. Integers: `gcd`, `lcm`, `factorial`. |
| `std/time` | `.pengu` | `Instant`, `Duration`, `SystemTime`. `now`, `elapsed`, `sleep`, `from_secs`, `from_millis`, `from_nanos`, `as_secs`, `as_millis`. |
| `std/os` | `.pengu` | `args`, `getenv`, `setenv`, `home_dir`, `current_dir`, `temp_dir`, `exit`, `pid`, `sleep`. `Platform` and `Arch` omens. |
| `std/random` | `.pengu` | `Rng` rune: `new`, `from_seed`, `next_u32`, `next_u64`, `next_f32`, `next_f64`, `gen_range`, `shuffle`, `choose`. |
| `std/error` | `.pengu` | `Error` rune (`message`, `code`, `source`). `Result<T, E>` omen (`Ok`, `Err`). `?` operator integration. |
| `std/assert` | `.pengu` | `assert`, `assert_eq`, `assert_ne`, `assert_throws`, `debug_assert`. |
| `std/iter` | `.pengu` | Free functions over sequences: `map`, `filter`, `enumerate`, `zip`, `chain`, `take`, `skip`, `chunks`, `windows`, `fold`, `reduce`, `any`, `all`, `count`, `sum`, `product`, `collect`. |
| `std/format` | `.pengu` | `pad_left`, `pad_right`, `pad_center`, `escape`, `align`, `number_with_separator`. |
| `std/mem` | `.pengu` | `size_of`, `align_of`, `swap`, `zeroed`, `uninitialized` (unsafe). |
| `std/log` | `.pengu` | `Level` omen, `Logger`, `log`, `info`, `warn`, `error`, `debug`. |

### Layer 3 — Advanced modules (v0.1.0)

All `.pengu`.

| Module | Files | Contents |
|--------|-------|----------|
| `std/sort` | `.pengu` | `merge_sort`, `quick_sort`, `radix_sort`, `binary_search`, `lower_bound`, `upper_bound`, `is_sorted`. |
| `std/encoding` | `.pengu` | `base64`, `base64_decode`, `base64_bytes`, `base64_to_bytes`, `hex`, `hex_decode`, `hex_bytes`, `hex_to_bytes`, `url_encode`, `url_decode`, `bytes`, `from_bytes`, `is_utf8`. |
| `std/json` | `.pengu` | `Value` omen (`Null`, `Bool`, `Number`, `Text`, `Array`, `Object`). Constructores `null_value`/`bool_value`/`number_value`/`int_value`/`text_value`/`array_value`/`object_value`; accesos `is_null`, `as_bool`, `as_number`, `as_int`, `as_text`, `as_array`, `length`, `keys`, `has`, `get`, `at`; `stringify`, `pretty`, `parse`, `error` (con `\uXXXX` y pares sustitutos). |
| `std/hash` | `.pengu` | `fnv1a32`, `fnv1a64`, `djb2`, `crc32`, `adler32`, `hex32`, `hex64`, `fnv1a32_hex`, `fnv1a64_hex`, `crc32_hex`. |
| `std/console` | `.pengu` | Estilos `bold`/`dim`/`italic`/`underline`/`blink`/`reverse`/`hidden`, colores `fg`/`bg`, `fg_256`, `bg_256`, `fg_rgb`, `bg_rgb`, `paint`, `paint_256`, `paint_rgb`, `strip`, `clear`, `clear_line`, `move_to`, `move_up/down/right/left`, cursores (`hide`/`show`/`save`/`restore`). |
| `std/debug` | `.pengu` | `stacktrace`, `backtrace`, `inspect` (dump any rune to string), `memory_stats`. |
| `std/test` | `.pengu` | `is_true`, `is_false`, `equal`, `not_equal`, `is_some`, `is_none` (panican con `assert::fail`). |
| `std/cli` | `.pengu` | `Flag`, `Parsed`; `flag`, `option`, `short_flag`, `short_option`, `parse`, `usage`. Soporta `--nombre=valor`, `--nombre valor`, `-n valor`, `-n=valor`, `--` y posicionales. |

### Layer 4 — Concurrency and I/O (previstos para 0.3.0)

All `.pengu`. Not required for the language to be usable, but part of a "complete" stdlib.

| Module | Files | Contents |
|--------|-------|----------|
| `std/atomic` | `.pengu` | `AtomicBool`, `AtomicInt`, `AtomicSize`. `load`, `store`, `swap`, `compare_exchange`, `fetch_add`, `fetch_sub`, `fetch_and`, `fetch_or`. |
| `std/sync` | `.pengu` | `Mutex<T>`, `RwLock<T>`, `Condvar`, `Once`, `Barrier`, `Semaphore`. |
| `std/thread` | `.pengu` | `Thread`, `spawn`, `join`, `sleep`, `current`, `thread_id`, `yield_now`, `available_parallelism`. |
| `std/channel` | `.pengu` | `Channel<T>`, `Sender<T>`, `Receiver<T>`. `send`, `recv`, `try_recv`, `close`, `select` (function taking a list of channels). |
| `std/net` | `.pengu` | `TcpListener`, `TcpStream`, `UdpSocket`, `Address`, `IpAddr` omen, `Port`. Uses `sys::socket`, `sys::bind`, `sys::listen`, `sys::accept`, `sys::connect`. |
| `std/regex` | `.pengu` | `Regex`, `Match`. `find`, `find_all`, `replace`, `split`, `captures`. Thompson NFA implementation in PenguScript. |

### Future modules (post v0.1.0)

| Module | Contents |
|--------|----------|
| `std/bigint` | Arbitrary-precision integers |
| `std/decimal` | Arbitrary-precision decimals |
| `std/complex` | Complex numbers (currently available via `std/ffi::cmath`) |
| `std/matrix` | Linear algebra |
| `std/compress` | gzip, zlib, zstd |
| `std/http` | HTTP client/server |
| `std/sql` | Database abstraction |
| `std/uuid` | UUID generation and parsing |
| `std/toml`, `std/yaml`, `std/csv`, `std/xml` | Format parsers |
| `std/gui` | GUI bindings (out of scope) |