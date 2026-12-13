// Fuente C++ del decoder DEFLATE de Arca.
//
// En la fase LZ4 solo existe el stub. La implementación completa se genera
// únicamente cuando el proyecto usa `compress = "max"`.

export const ARCA_DEFLATE_STUB = `// Generado por PenguScript. No editar.
#include "pengu_rt.hpp"

namespace pengu {
std::optional<std::vector<std::uint8_t>> arca_deflate_decode(
    const unsigned char*, std::size_t, std::size_t) {
  return std::nullopt;
}
}  // namespace pengu
`;

export const ARCA_DEFLATE_SOURCE = ARCA_DEFLATE_STUB;
