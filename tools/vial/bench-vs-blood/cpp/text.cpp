// Searching, splitting, building, parsing and formatting text.
#include "workloads.hpp"

#include <algorithm>
#include <charconv>
#include <cstring>
#include <format>
#include <iterator>
#include <unordered_map>

// Joined first, so it also shows a text cut in the wrong place.
template <typename Text>
static uint64_t pieces_digest(const std::vector<Text>& pieces)
{
    std::string joined;
    for (const Text& piece : pieces) {
        if (&piece != &pieces.front())
            joined += '|';
        joined += piece;
    }
    return text_digest(joined);
}

static bool is_space(char c) { return c == ' ' || c == '\n'; }

[[gnu::noinline]] static uint64_t count_words(std::string_view text)
{
    uint64_t n = 0;
    bool inside = false;
    for (const char c : text) {
        const bool space = is_space(c);
        if (!space && !inside)
            n++;
        inside = !space;
    }
    return n;
}

[[gnu::noinline]] static uint64_t parse_sum(std::string_view text)
{
    uint64_t total = 0;
    uint64_t current = 0;
    for (const char c : text) {
        if (c == '\n') {
            total += current;
            current = 0;
        } else {
            current = current * 10 + static_cast<uint64_t>(c - '0');
        }
    }
    return total;
}

[[gnu::noinline]] static uint64_t find_byte(std::string_view text) { return std::min(text.find('#'), text.size()); }

[[gnu::noinline]] static uint64_t walk_lines(std::string_view text)
{
    uint64_t n = 0;
    for (size_t at = 0; (at = text.find('\n', at)) != text.npos; at++)
        n++;
    return n;
}

[[gnu::noinline]] static uint64_t count_byte(std::string_view text, char byte) { return std::ranges::count(text, byte); }

[[gnu::noinline]] static std::vector<std::string_view> split_lines(std::string_view text)
{
    std::vector<std::string_view> lines;
    while (!text.empty()) {
        const size_t end = text.find('\n');
        lines.push_back(text.substr(0, end));
        text.remove_prefix(end + 1);
    }
    return lines;
}

[[gnu::noinline]] static std::vector<std::string_view> split_words(std::string_view text)
{
    std::vector<std::string_view> words;
    for (auto at = text.begin();;) {
        const auto start = std::find_if_not(at, text.end(), is_space);
        if (start == text.end())
            return words;
        at = std::find_if(start, text.end(), is_space);
        words.emplace_back(start, at);
    }
}

// The bytes in the character `s` starts with, whose lead byte isn't ASCII, or 0 when it isn't UTF-8.
static size_t character_len(std::u8string_view s)
{
    char8_t low = 0x80;
    char8_t high = 0xBF;
    size_t len;
    if (s[0] >= 0xC2 && s[0] <= 0xDF)
        len = 2;
    else if ((s[0] & 0xF0) == 0xE0)
        len = 3;
    else if (s[0] >= 0xF0 && s[0] <= 0xF4)
        len = 4;
    else
        return 0;
    if (len > s.size())
        return 0;
    // Overlong spellings, surrogates and anything past U+10FFFF show in the second byte.
    if (s[0] == 0xE0)
        low = 0xA0;
    else if (s[0] == 0xED)
        high = 0x9F;
    else if (s[0] == 0xF0)
        low = 0x90;
    else if (s[0] == 0xF4)
        high = 0x8F;
    if (s[1] < low || s[1] > high)
        return 0;
    for (const char8_t c : s.substr(2, len - 2))
        if ((c & 0xC0) != 0x80)
            return 0;
    return len;
}

static std::u8string_view utf8_bytes(std::string_view text) { return {reinterpret_cast<const char8_t*>(text.data()), text.size()}; }

[[gnu::noinline]] static bool is_utf8(std::string_view text)
{
    auto left = utf8_bytes(text);
    while (!left.empty()) {
        if (left.size() >= 8) {
            uint64_t eight;
            std::memcpy(&eight, left.data(), 8);
            if (!(eight & 0x8080808080808080)) {
                left.remove_prefix(8);
                continue;
            }
        }
        const size_t len = left[0] < 0x80 ? 1 : character_len(left);
        if (len == 0)
            return false;
        left.remove_prefix(len);
    }
    return true;
}

// Reads the first character of valid UTF-8 and moves past it.
static char32_t next_character(const char8_t*& at)
{
    const auto more = [&] { return static_cast<char32_t>(*at++ & 0x3F); };
    const char32_t first = *at++;
    if (first < 0x80)
        return first;
    const char32_t second = more();
    if (first < 0xE0)
        return (first & 0x1F) << 6 | second;
    const char32_t third = more();
    if (first < 0xF0)
        return (first & 0x0F) << 12 | second << 6 | third;
    return (first & 0x07) << 18 | second << 12 | third << 6 | more();
}

[[gnu::noinline]] static uint64_t sum_characters(std::string_view text)
{
    const auto bytes = utf8_bytes(text);
    uint64_t total = 0;
    for (const char8_t* at = bytes.data(); at != bytes.data() + bytes.size();)
        total += next_character(at);
    return total;
}

[[gnu::noinline]] static std::string replace(std::string_view text, std::string_view from, std::string_view to)
{
    std::string made;
    size_t at = 0;
    for (size_t found; (found = text.find(from, at)) != text.npos; at = found + from.size()) {
        made += text.substr(at, found - at);
        made += to;
    }
    made += text.substr(at);
    return made;
}

[[gnu::noinline]] static uint64_t count_text(std::string_view text, std::string_view wanted)
{
    uint64_t n = 0;
    for (size_t at = 0; (at = text.find(wanted, at)) != text.npos; at += wanted.size())
        n++;
    return n;
}

template <typename Number>
static void push_number(std::string& out, Number number)
{
    char digits[32];
    out.append(digits, std::to_chars(digits, std::end(digits), number).ptr);
}

[[gnu::noinline]] static void put_numbers(const std::vector<uint64_t>& numbers, std::string& out)
{
    out.clear();
    for (const uint64_t n : numbers) {
        push_number(out, n);
        out.push_back('\n');
    }
}

[[gnu::noinline]] static uint64_t read_numbers(std::string_view text)
{
    uint64_t total = 0;
    for (const char *at = text.data(), *end = at + text.size(); at != end; at++) {
        uint64_t number = 0;
        at = std::from_chars(at, end, number).ptr;
        total ^= number;
    }
    return total;
}

[[gnu::noinline]] static std::string show_floats(const std::vector<uint64_t>& numbers)
{
    std::string out;
    for (const uint64_t n : numbers) {
        const size_t start = out.size();
        push_number(out, static_cast<double>(n) / 1021.0);
        if (std::string_view(out).substr(start).find('.') == std::string_view::npos)
            out += ".0";
        out.push_back('\n');
    }
    return out;
}

[[gnu::noinline]] static uint64_t push_formatted(uint64_t n)
{
    std::string s;
    for (uint64_t i = 0; i < n; i++) {
        std::format_to(std::back_inserter(s), "key {}", i);
        if (s.size() > 60'000)
            s.clear();
    }
    return text_digest(s);
}

[[gnu::noinline]] static uint64_t push_formatted_two(uint64_t n)
{
    std::string s;
    for (uint64_t i = 0; i < n; i++) {
        std::format_to(std::back_inserter(s), "key {}, value {}; ", i, i + 1);
        if (s.size() > 60'000)
            s.clear();
    }
    return text_digest(s);
}

[[gnu::noinline]] static uint64_t short_strs_by_byte(uint64_t n)
{
    uint64_t total = 0;
    for (uint64_t round = 0; round < n; round++) {
        std::string s;
        for (int i = 0; i < 16; i++)
            s.push_back(static_cast<char>('a' + i));
        total += static_cast<uint64_t>(opaque(s)[round % 16]);
    }
    return total;
}

[[gnu::noinline]] static std::string long_str_by_byte(size_t n)
{
    std::string s;
    for (size_t i = 0; i < n; i++)
        s.push_back(static_cast<char>('a' + i % 26));
    return s;
}

using Strings = std::vector<std::string>;

[[gnu::noinline]] static uint64_t count_equal(const Strings& a, const Strings& b)
{
    uint64_t n = 0;
    for (size_t i = 0; i < a.size(); i++)
        n += a[i] == b[i];
    return n;
}

[[gnu::noinline]] static uint64_t count_less(const Strings& a, const Strings& b)
{
    uint64_t n = 0;
    for (size_t i = 0; i < a.size(); i++)
        n += a[i] < b[i];
    return n;
}

[[gnu::noinline]] static uint64_t tally_words(const Strings& words)
{
    std::unordered_map<std::string_view, uint64_t> counts;
    for (const std::string& word : words)
        counts[word]++;
    return counts.size();
}

static std::string number_text(unsigned shift)
{
    std::string out;
    put_numbers(random_words(100'000, shift), out);
    return out;
}

// The workloads that only read `text`.
static std::optional<uint64_t> run_scans(std::string_view name, uint64_t reps)
{
    if (name == "parse_digits") {
        const auto text = number_text(20);
        return times(reps, [&] { return parse_sum(opaque(text)); });
    }
    if (name == "find_byte") {
        const std::string text(1'000'000, 'x');
        return times(reps, [&] { return find_byte(opaque(text)); });
    }
    if (name == "walk_short_lines") {
        const auto text = lines_text(50'000, 12);
        return times(reps, [&] { return walk_lines(opaque(text)); });
    }
    const auto text = lines_text(20'000, 80);
    if (name == "count_words")
        return times(reps, [&] { return count_words(opaque(text)); });
    if (name == "walk_lines")
        return times(reps, [&] { return walk_lines(opaque(text)); });
    if (name == "count_byte")
        return times(reps, [&] { return count_byte(opaque(text), '\n'); });
    if (name == "check_utf8")
        return times(reps, [&] { return is_utf8(opaque(text)); });
    if (name == "decode_chars")
        return times(reps, [&] { return sum_characters(opaque(text)); });
    if (name == "find_text")
        return times(reps, [&] { return count_text(opaque(text), "fmt h"); });
    if (name == "str_byte_loop") {
        uint64_t total = 0;
        for (uint64_t round = 0; round < reps; round++)
            total += count_byte(text, static_cast<char>('a' + round % 26));
        return total;
    }
    if (name == "split_lines")
        return times_made(reps, [&] { return split_lines(opaque(text)); }, pieces_digest<std::string_view>);
    if (name == "split_words")
        return times_made(reps, [&] { return split_words(opaque(text)); }, pieces_digest<std::string_view>);
    if (name == "copy_lines")
        return times_made(reps, [&] { return copy_lines(opaque(text)); }, pieces_digest<std::string>);
    if (name == "replace")
        return times_made(reps, [&] { return replace(opaque(text), " ", "--"); }, text_digest);
    if (name == "replace_text")
        return times_made(reps, [&] { return replace(opaque(text), "ho", "HOLD"); }, text_digest);
    return std::nullopt;
}

std::optional<uint64_t> run_text(std::string_view name, uint64_t reps)
{
    if (name == "format_small_ints" || name == "format_large_ints") {
        const auto numbers = random_words(100'000, name == "format_small_ints" ? 50 : 4);
        std::string out;
        for (uint64_t i = 0; i < reps; i++)
            put_numbers(numbers, out);
        return text_digest(out);
    }
    if (name == "parse_small_ints" || name == "parse_large_ints") {
        const auto text = number_text(name == "parse_small_ints" ? 50 : 4);
        uint64_t total = 0;
        for (uint64_t i = 0; i < reps; i++)
            total ^= read_numbers(opaque(text));
        return total;
    }
    if (name == "format_floats") {
        const auto numbers = random_words(100'000, 30);
        return times_made(reps, [&] { return show_floats(opaque(numbers)); }, text_digest);
    }
    if (name == "push_formatted")
        return push_formatted(reps);
    if (name == "push_formatted_two")
        return push_formatted_two(reps);
    if (name == "short_strs_by_byte")
        return short_strs_by_byte(reps);
    if (name == "long_str_by_byte") {
        const size_t n = 100'000;
        return times_made(reps, [&] { return long_str_by_byte(opaque(n)); }, text_digest);
    }
    if (name == "compare_eq" || name == "compare_order") {
        const auto a = copy_lines(lines_text(20'000, 40));
        auto b = a;
        if (name == "compare_eq")
            return times(reps, [&] { return count_equal(opaque(a), b); });
        std::ranges::reverse(b);
        return times(reps, [&] { return count_less(opaque(a), b); });
    }
    if (name == "clone_strs") {
        const auto strings = copy_lines(lines_text(20'000, 40));
        return times_made(reps, [&] { return Strings(opaque(strings)); }, pieces_digest<std::string>);
    }
    if (name == "tally_words") {
        const auto words = copy_lines(lines_text(50'000, 16));
        return times(reps, [&] { return tally_words(opaque(words)); });
    }
    return run_scans(name, reps);
}
