// Fuente C++ del decoder DEFLATE de Arca.
//
// Se genera en `arca_codec.cpp` solo cuando el proyecto usa recursos con
// `compress = "max"`. El decoder es propio: no enlaza zlib ni añade una
// dependencia nativa al ejecutable.

const LICENSE = `// Generado por PenguScript. No editar.
// Decoder DEFLATE propio, sin dependencias externas.
`;

export const ARCA_DEFLATE_STUB = `// Generado por PenguScript. No editar.
#include "pengu_rt.hpp"

namespace pengu {
std::optional<std::vector<std::uint8_t>> arca_deflate_decode(
    const unsigned char*, std::size_t, std::size_t) {
  return std::nullopt;
}
}  // namespace pengu
`;

export const ARCA_DEFLATE_SOURCE = `${LICENSE}#include "pengu_rt.hpp"

namespace pengu {
namespace arca_deflate_detail {

class BitReader {
 public:
  BitReader(const unsigned char* data, std::size_t size) : data_(data), size_(size) {}

  bool read(std::uint32_t count, std::uint32_t& value) {
    if (!ensure(count)) return false;
    value = static_cast<std::uint32_t>(buffer_ & ((std::uint64_t{1} << count) - 1));
    buffer_ >>= count;
    bits_ -= count;
    return true;
  }

  void peek(std::uint32_t count, std::uint32_t& value, std::uint32_t& available) {
    ensure(count);
    available = bits_;
    value = static_cast<std::uint32_t>(buffer_ & ((std::uint64_t{1} << count) - 1));
  }

  void drop(std::uint32_t count) {
    buffer_ >>= count;
    bits_ -= count;
  }

  void align_byte() { drop(bits_ % 8); }

  bool read_byte(std::uint8_t& value) {
    if (bits_ >= 8) {
      value = static_cast<std::uint8_t>(buffer_ & 0xff);
      buffer_ >>= 8;
      bits_ -= 8;
      return true;
    }
    if (position_ >= size_) return false;
    value = data_[position_++];
    return true;
  }

 private:
  bool ensure(std::uint32_t count) {
    while (bits_ < count && position_ < size_) {
      buffer_ |= static_cast<std::uint64_t>(data_[position_++]) << bits_;
      bits_ += 8;
    }
    return bits_ >= count;
  }

  const unsigned char* data_;
  std::size_t size_;
  std::size_t position_ = 0;
  std::uint64_t buffer_ = 0;
  std::uint32_t bits_ = 0;
};

class Huffman {
 public:
  bool build(const std::uint8_t* lengths, std::size_t count) {
    max_bits = 0;
    for (std::size_t index = 0; index < count; ++index) {
      if (lengths[index] > max_bits) max_bits = lengths[index];
    }
    table.clear();
    if (max_bits == 0) return true;
    if (max_bits > 15) return false;

    std::vector<std::uint32_t> counts(max_bits + 1, 0);
    for (std::size_t index = 0; index < count; ++index) {
      if (lengths[index] != 0) counts[lengths[index]] += 1;
    }
    // Un árbol sobre-suscrito no es un DEFLATE válido. Los árboles
    // incompletos sí se admiten; el símbolo que falte falla al decodificar.
    std::int32_t left = 1;
    for (std::uint32_t bits = 1; bits <= max_bits; ++bits) {
      left = (left << 1) - static_cast<std::int32_t>(counts[bits]);
      if (left < 0) return false;
    }
    std::vector<std::uint32_t> next(max_bits + 1, 0);
    std::uint32_t code = 0;
    for (std::uint32_t bits = 1; bits <= max_bits; ++bits) {
      code = (code + counts[bits - 1]) << 1;
      next[bits] = code;
    }

    const std::uint32_t size = std::uint32_t{1} << max_bits;
    table.assign(size, 0xffffffffu);
    for (std::size_t symbol = 0; symbol < count; ++symbol) {
      const std::uint32_t length = lengths[symbol];
      if (length == 0) continue;
      const std::uint32_t canonical = next[length]++;
      if (canonical >= size) return false;
      std::uint32_t reversed = 0;
      for (std::uint32_t bit = 0; bit < length; ++bit) {
        reversed = (reversed << 1) | ((canonical >> bit) & 1u);
      }
      const std::uint32_t entry = (length << 16) | static_cast<std::uint32_t>(symbol);
      for (std::uint32_t index = reversed; index < size; index += (std::uint32_t{1} << length)) {
        table[index] = entry;
      }
    }
    return true;
  }

  bool decode(BitReader& reader, int& symbol) const {
    if (max_bits == 0) return false;
    std::uint32_t bits = 0;
    std::uint32_t available = 0;
    reader.peek(max_bits, bits, available);
    const std::uint32_t entry = table[bits];
    if (entry == 0xffffffffu) return false;
    const std::uint32_t length = entry >> 16;
    if (length > available) return false;
    reader.drop(length);
    symbol = static_cast<int>(entry & 0xffffu);
    return true;
  }

  std::uint32_t max_bits = 0;

 private:
  std::vector<std::uint32_t> table;
};

const std::uint16_t LENGTH_BASE[29] = {
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27,
    31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
const std::uint8_t LENGTH_EXTRA[29] = {
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2,
    2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
const std::uint16_t DISTANCE_BASE[30] = {
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129,
    193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097,
    6145, 8193, 12289, 16385, 24577};
const std::uint8_t DISTANCE_EXTRA[30] = {
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6,
    6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
const std::uint8_t CODE_LENGTH_ORDER[19] = {
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};

bool fixed_trees(Huffman& literals, Huffman& distances) {
  std::vector<std::uint8_t> lit_lengths(288, 0);
  for (std::size_t index = 0; index <= 143; ++index) lit_lengths[index] = 8;
  for (std::size_t index = 144; index <= 255; ++index) lit_lengths[index] = 9;
  for (std::size_t index = 256; index <= 279; ++index) lit_lengths[index] = 7;
  for (std::size_t index = 280; index <= 287; ++index) lit_lengths[index] = 8;
  std::vector<std::uint8_t> dist_lengths(32, 5);
  return literals.build(lit_lengths.data(), lit_lengths.size()) &&
         distances.build(dist_lengths.data(), dist_lengths.size());
}

bool dynamic_trees(BitReader& reader, Huffman& literals, Huffman& distances) {
  std::uint32_t hlit = 0;
  std::uint32_t hdist = 0;
  std::uint32_t hclen = 0;
  if (!reader.read(5, hlit) || !reader.read(5, hdist) || !reader.read(4, hclen)) return false;
  hlit += 257;
  hdist += 1;
  hclen += 4;
  if (hlit > 288 || hdist > 32 || hclen > 19) return false;

  std::vector<std::uint8_t> code_lengths(19, 0);
  for (std::uint32_t index = 0; index < hclen; ++index) {
    std::uint32_t length = 0;
    if (!reader.read(3, length)) return false;
    code_lengths[CODE_LENGTH_ORDER[index]] = static_cast<std::uint8_t>(length);
  }
  Huffman code_tree;
  if (!code_tree.build(code_lengths.data(), code_lengths.size()) || code_tree.max_bits == 0) {
    return false;
  }

  std::vector<std::uint8_t> lengths(hlit + hdist, 0);
  std::size_t position = 0;
  int previous = -1;
  while (position < lengths.size()) {
    int symbol = 0;
    if (!code_tree.decode(reader, symbol)) return false;
    if (symbol <= 15) {
      lengths[position++] = static_cast<std::uint8_t>(symbol);
      previous = symbol;
      continue;
    }
    if (symbol == 16) {
      std::uint32_t extra = 0;
      if (!reader.read(2, extra) || previous < 0) return false;
      const std::size_t repeat = 3 + extra;
      if (position + repeat > lengths.size()) return false;
      for (std::size_t count = 0; count < repeat; ++count) {
        lengths[position++] = static_cast<std::uint8_t>(previous);
      }
      continue;
    }
    if (symbol == 17) {
      std::uint32_t extra = 0;
      if (!reader.read(3, extra)) return false;
      const std::size_t repeat = 3 + extra;
      if (position + repeat > lengths.size()) return false;
      for (std::size_t count = 0; count < repeat; ++count) lengths[position++] = 0;
      previous = 0;
      continue;
    }
    if (symbol == 18) {
      std::uint32_t extra = 0;
      if (!reader.read(7, extra)) return false;
      const std::size_t repeat = 11 + extra;
      if (position + repeat > lengths.size()) return false;
      for (std::size_t count = 0; count < repeat; ++count) lengths[position++] = 0;
      previous = 0;
      continue;
    }
    return false;
  }

  if (lengths[256] == 0) return false;
  if (!literals.build(lengths.data(), hlit)) return false;
  if (!distances.build(lengths.data() + hlit, hdist)) return false;
  return true;
}

bool inflate_block(BitReader& reader, const Huffman& literals, const Huffman& distances,
                   std::vector<std::uint8_t>& output, std::size_t size) {
  while (true) {
    int symbol = 0;
    if (!literals.decode(reader, symbol)) return false;
    if (symbol < 256) {
      if (output.size() >= size) return false;
      output.push_back(static_cast<std::uint8_t>(symbol));
      continue;
    }
    if (symbol == 256) return true;
    if (symbol < 257 || symbol > 285) return false;
    const std::size_t length_index = static_cast<std::size_t>(symbol - 257);
    std::uint32_t length_extra = 0;
    if (!reader.read(LENGTH_EXTRA[length_index], length_extra)) return false;
    const std::size_t length = static_cast<std::size_t>(LENGTH_BASE[length_index]) + length_extra;

    int distance_symbol = 0;
    if (!distances.decode(reader, distance_symbol)) return false;
    if (distance_symbol < 0 || distance_symbol > 29) return false;
    const std::size_t distance_index = static_cast<std::size_t>(distance_symbol);
    std::uint32_t distance_extra = 0;
    if (!reader.read(DISTANCE_EXTRA[distance_index], distance_extra)) return false;
    const std::size_t distance =
        static_cast<std::size_t>(DISTANCE_BASE[distance_index]) + distance_extra;
    if (distance == 0 || distance > output.size()) return false;
    if (output.size() + length > size) return false;
    for (std::size_t count = 0; count < length; ++count) {
      output.push_back(output[output.size() - distance]);
    }
  }
}

bool stored_block(BitReader& reader, std::vector<std::uint8_t>& output, std::size_t size) {
  reader.align_byte();
  std::uint8_t low = 0;
  std::uint8_t high = 0;
  std::uint8_t nlow = 0;
  std::uint8_t nhigh = 0;
  if (!reader.read_byte(low) || !reader.read_byte(high) ||
      !reader.read_byte(nlow) || !reader.read_byte(nhigh)) {
    return false;
  }
  const std::uint32_t length = static_cast<std::uint32_t>(low) | (static_cast<std::uint32_t>(high) << 8);
  const std::uint32_t complement =
      static_cast<std::uint32_t>(nlow) | (static_cast<std::uint32_t>(nhigh) << 8);
  if ((length ^ 0xffffu) != complement) return false;
  if (output.size() + length > size) return false;
  for (std::uint32_t index = 0; index < length; ++index) {
    std::uint8_t value = 0;
    if (!reader.read_byte(value)) return false;
    output.push_back(value);
  }
  return true;
}

}  // namespace arca_deflate_detail

std::optional<std::vector<std::uint8_t>> arca_deflate_decode(
    const unsigned char* data, std::size_t stored_size, std::size_t size) {
  arca_deflate_detail::BitReader reader(data, stored_size);
  std::vector<std::uint8_t> output;
  output.reserve(size);
  while (true) {
    std::uint32_t final = 0;
    std::uint32_t type = 0;
    if (!reader.read(1, final) || !reader.read(2, type)) return std::nullopt;
    if (type == 0) {
      if (!arca_deflate_detail::stored_block(reader, output, size)) return std::nullopt;
    } else if (type == 1 || type == 2) {
      arca_deflate_detail::Huffman literals;
      arca_deflate_detail::Huffman distances;
      const bool ready = type == 1
          ? arca_deflate_detail::fixed_trees(literals, distances)
          : arca_deflate_detail::dynamic_trees(reader, literals, distances);
      if (!ready) return std::nullopt;
      if (!arca_deflate_detail::inflate_block(reader, literals, distances, output, size)) {
        return std::nullopt;
      }
    } else {
      return std::nullopt;
    }
    if (final == 1) break;
  }
  if (output.size() != size) return std::nullopt;
  return output;
}

}  // namespace pengu
`;
