// What the scoreboard's C++ files share: the data every language starts from, and the loops that repeat a kernel.
#pragma once

#include <cstdint>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

using std::size_t;
using std::uint64_t;

// Unsigned arithmetic that wraps on purpose, so a build that traps on overflow lets it through.
#define WRAPS [[clang::no_sanitize("unsigned-integer-overflow")]]

WRAPS inline uint64_t wrapping_mul(uint64_t a, uint64_t b) { return a * b; }
WRAPS inline uint64_t wrapping_add(uint64_t a, uint64_t b) { return a + b; }

// Hides where `x` came from, so the compiler can't reuse an answer it computed from it before.
template <typename T>
const T& opaque(const T& x)
{
    const T* p = &x;
    asm volatile("" : "+r"(p) : : "memory");
    return *p;
}

std::vector<uint64_t> random_words(size_t n, unsigned shift);
std::string lines_text(size_t n, uint64_t max);
std::vector<std::string> copy_lines(std::string_view text);
uint64_t text_digest(std::string_view text);

// Runs `kernel` `reps` times and folds its answers together.
template <typename Kernel>
uint64_t times(uint64_t reps, Kernel kernel)
{
    uint64_t total = 0;
    for (uint64_t i = 0; i < reps; i++)
        total = wrapping_add(total, kernel());
    return total;
}

// Runs `make` `reps` times and folds the size of each result together. The last result goes through
// `digest` instead, so a wrong byte or item in it changes the answer.
template <typename Make, typename Digest>
uint64_t times_made(uint64_t reps, Make make, Digest digest)
{
    uint64_t total = 0;
    for (uint64_t round = 1; round <= reps; round++) {
        auto made = make();
        total += round == reps ? digest(made) : made.size();
    }
    return total;
}

// Each runs one of its file's workloads, or answers nothing for a name that isn't one.
std::optional<uint64_t> run_numbers(std::string_view name, uint64_t reps);
std::optional<uint64_t> run_lists(std::string_view name, uint64_t reps);
std::optional<uint64_t> run_text(std::string_view name, uint64_t reps);
