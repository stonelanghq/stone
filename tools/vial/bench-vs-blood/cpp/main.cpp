// The scoreboard's programs in C++, with nothing but its standard library. Each is the design the Vial
// program beside it uses, written the way C++ is usually written, and must print the same number.
#include "workloads.hpp"

#include <array>
#include <fstream>
#include <iostream>

// xorshift64*, so every language sees the same data.
static uint64_t next(uint64_t& state)
{
    state ^= state >> 12;
    state ^= state << 25;
    state ^= state >> 27;
    return wrapping_mul(state, 2685821657736338717u);
}

constexpr uint64_t SEED = 88172645463325252;

std::vector<uint64_t> random_words(size_t n, unsigned shift)
{
    uint64_t state = SEED;
    std::vector<uint64_t> words(n);
    for (uint64_t& word : words)
        word = next(state) >> shift;
    return words;
}

// `n` lines of up to `max` letters, with a space every eighth byte.
std::string lines_text(size_t n, uint64_t max)
{
    uint64_t state = SEED;
    std::string text;
    for (size_t line = 0; line < n; line++) {
        const uint64_t len = next(state) % (max + 1);
        for (uint64_t i = 0; i < len; i++)
            text.push_back((i & 7) == 6 ? ' ' : static_cast<char>('a' + i * 7 % 26));
        text.push_back('\n');
    }
    return text;
}

std::vector<std::string> copy_lines(std::string_view text)
{
    std::vector<std::string> lines;
    while (!text.empty()) {
        const size_t end = text.find('\n');
        lines.emplace_back(text.substr(0, end));
        text.remove_prefix(end + 1);
    }
    return lines;
}

// The CRC-32 of every byte.
constexpr std::array<uint32_t, 256> CRC_TABLE = [] {
    std::array<uint32_t, 256> table{};
    for (uint32_t byte = 0; byte < 256; byte++) {
        uint32_t crc = byte;
        for (int bit = 0; bit < 8; bit++)
            crc = crc & 1 ? crc >> 1 ^ 0xEDB88320 : crc >> 1;
        table[byte] = crc;
    }
    return table;
}();

// The text's CRC-32. It runs once, on the last result, and a table keeps it a small part of the row.
uint64_t text_digest(std::string_view text)
{
    uint32_t crc = ~0u;
    for (const char c : text)
        crc = crc >> 8 ^ CRC_TABLE[static_cast<uint8_t>(crc ^ static_cast<uint8_t>(c))];
    return ~crc;
}

static void write_small_pieces(uint64_t n)
{
    for (uint64_t i = 0; i < n; i++)
        std::cout << "hello, " << "world\n";
    std::cout.flush();
}

static uint64_t read_file_lines(const char* path)
{
    std::ifstream file(path);
    file.exceptions(std::ios::badbit);
    std::string line;
    uint64_t bytes = 0;
    while (std::getline(file, line))
        bytes += line.size() + 1;
    return bytes;
}

// Usage: workloads NAME REPS, or workloads read_lines FILE.
int main(int argc, char** argv)
{
    std::ios::sync_with_stdio(false);
    if (argc != 3) {
        std::cerr << "usage: workloads NAME REPS\n";
        return 2;
    }
    const std::string_view name = argv[1];
    std::optional<uint64_t> answer;
    if (name == "read_lines") {
        answer = read_file_lines(argv[2]);
    } else {
        const uint64_t reps = std::stoull(argv[2]);
        if (name == "write_small_pieces") {
            write_small_pieces(reps);
            return std::cout ? 0 : 1;
        }
        answer = run_numbers(name, reps);
        if (!answer)
            answer = run_text(name, reps);
        if (!answer)
            answer = run_lists(name, reps);
        if (!answer) {
            std::cerr << "workloads: no workload called " << name << "\n";
            return 2;
        }
    }
    std::cout << *answer << "\n";
    return 0;
}
