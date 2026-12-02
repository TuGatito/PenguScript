# Releases y CI multiplataforma

Este documento describe el contrato de publicación de PenguScript: qué tag
dispara una release, qué binarios se publican, cómo se construyen y qué no se
puede prometer todavía. El workflow **no crea ni empuja tags**: el tag lo decide
una persona.

## Contrato de versión

`src/version.ts` es la fuente única de `VERSION` y `LANGUAGE_VERSION`. Antes de
publicar, `package.json`, `pengu.toml`, `README.md` y la cabecera de
`docs/cheatsheet.md` deben seguir la versión de `src/version.ts`;
`tests/docs/version.test.ts` y `bun run check:version` fallan si se separan.

Un release se marca con un tag **exactamente** `vX.Y.Z`:

- `vX.Y.Z` debe coincidir con `VERSION` de `src/version.ts`;
- no se aceptan prefijos, sufijos, `vX.Y` ni prereleases como `vX.Y.Z-rc.1`;
- el job `validate` de `.github/workflows/release.yml` ejecuta
  `bun run scripts/release_contract.ts --check-tag "$GITHUB_REF_NAME"` y aborta
  antes de construir cualquier binario si no coincide.

```sh
# Ejemplo del tag que empuja una persona; el workflow no lo crea.
git tag vX.Y.Z
git push origin vX.Y.Z
```

El workflow solo se dispara con `push` de tags `v*`: no corre en pushes a
`main` ni en pull requests. Tampoco comprueba que el tag esté en `main`; esa
decisión sigue siendo del mantenedor.

## Artefactos

Cada release adjunta cinco binarios standalone, construidos con Bun 1.4.5 y la
biblioteca estándar embebida por `scripts/embed_std.ts`:

| Target | Target de Bun | Artefacto |
| --- | --- | --- |
| Linux x86-64 | `bun-linux-x64` | `pengu-<VERSION>-linux-x64` |
| Linux ARM64 | `bun-linux-arm64` | `pengu-<VERSION>-linux-arm64` |
| macOS x86-64 | `bun-darwin-x64` | `pengu-<VERSION>-darwin-x64` |
| macOS ARM64 | `bun-darwin-arm64` | `pengu-<VERSION>-darwin-arm64` |
| Windows x86-64 | `bun-windows-x64` | `pengu-<VERSION>-windows-x64.exe` |

La matriz vive en `scripts/release_contract.ts` y la comprueban los tests. El
job `publish` descarga todos los artefactos, genera `SHA256SUMS` con
`sha256sum` y crea (o actualiza) el GitHub Release del tag con
`gh release create` / `gh release upload --clobber`. Los binarios no llevan
instalador, firma de código ni notarización.

Todos los targets se compilan en un runner Linux con
`bun build --compile --target=bun-...`; solo `linux-x64` se ejecuta en CI como
humo (`--version`). Que un binario cruzado se genere no demuestra que arranque
en su sistema destino.

## Build local

```sh
bun install

# Binario nativo de la máquina (el mismo que usa scripts/install.sh).
bun run build

# Un target de release concreto; --out es opcional y por defecto es dist/.
bun run scripts/build_release.ts --target linux-x64 --out dist
bun run build:release -- --target windows-x64 --out dist
```

`scripts/build_release.ts` reutiliza el generador de `std_bundle.ts` y llama a
`bun build --compile --target=<target>`. Para targets distintos del local, Bun
descarga el runtime de ese sistema; se necesita red la primera vez. El script
rechaza un target desconocido antes de compilar.

## CI por sistema operativo

La paridad no es total y no se presenta como tal:

- **Linux**: typecheck, documentos ejecutables, suite completa en cuatro
  shards y smoke de build/ejecución para C++20 y JavaScript.
- **macOS**: typecheck, `bun run test:docs` (la imagen del runner trae
  `clang++`, así que los snippets `<!-- compile -->` se compilan a C++) y smoke
  de CLI con `--version` y `check`. No ejecuta la suite completa ni los shards.
- **Windows**: typecheck, `bun run test:docs:portable` (versión y documentos de
  paquetes/plantillas) y smoke de CLI con `--version` y `check`. No ejecuta la
  suite completa, ni los snippets que compilan C++, ni el backend nativo: el
  runtime generado usa POSIX (`unistd.h`) y el runner no configura un compilador
  de C++ compatible con las banderas del driver.

## Límites explícitos

- No hay firma Authenticode, notarización de Apple, DMG, MSI, Homebrew,
  Scoop, apt ni actualizador automático.
- Los binarios cruzados no se ejecutan en CI salvo `linux-x64`; su primera
  prueba real ocurre en la máquina del usuario.
- Los binarios Linux se enlazan contra la glibc del runner `ubuntu-latest`; no
  se garantiza compatibilidad con distribuciones antiguas ni un enlace
  totalmente estático.
- La release no valida que el tag esté en `main`, ni que el CHANGELOG tenga una
  entrada; el contrato solo exige que `vX.Y.Z` coincida con `VERSION`.
- `SHA256SUMS` permite comprobar la descarga, pero no sustituye una firma.

## Checklist antes de etiquetar

1. Actualiza `VERSION` en `src/version.ts` y los archivos sincronizados;
   actualiza también `LANGUAGE_VERSION` si cambió la especificación.
2. Ejecuta `bun run typecheck`, `bun run test:docs` y la suite completa.
3. Añade la entrada correspondiente en `CHANGELOG.md` y actualiza la
   documentación afectada.
4. Haz commit y push a `main`; espera CI verde.
5. Crea el tag `vX.Y.Z` y empújalo.
6. Comprueba el GitHub Release, los cinco binarios y `SHA256SUMS`.
