// Collections, sorting, closures, and structs and variants passed around by ordinary code.
#include "workloads.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <deque>
#include <expected>
#include <unordered_map>
#include <variant>

[[gnu::noinline]] static uint64_t push_bytes(size_t n)
{
    std::vector<uint8_t> bytes;
    for (size_t i = 0; i < n; i++)
        bytes.push_back(static_cast<uint8_t>(i & 127));
    return bytes.size() + bytes[n / 2];
}

using Map = std::unordered_map<uint64_t, uint64_t>;

[[gnu::noinline]] static Map map_fill(const std::vector<uint64_t>& keys)
{
    Map map;
    for (const uint64_t key : keys)
        map[key] = key;
    return map;
}

[[gnu::noinline]] static uint64_t map_read(const Map& map, const std::vector<uint64_t>& keys)
{
    uint64_t total = 0;
    for (const uint64_t key : keys)
        if (const auto found = map.find(key); found != map.end())
            total ^= found->second;
    return total;
}

struct Wide {
    uint64_t id;
    std::array<uint64_t, 15> xs;
};

struct Empty {};

struct Dot {
    uint64_t x, y;
};

using Shape = std::variant<Empty, Wide, Dot>;

struct Account {
    std::string name;
    uint64_t hits, last;
};

struct Body {
    std::array<double, 3> p, v;
    double m;
};

template <typename... Ts>
struct overloaded : Ts... {
    using Ts::operator()...;
};

[[gnu::noinline]] static uint64_t match_payload(const std::vector<Shape>& shapes)
{
    uint64_t total = 0;
    for (const Shape& shape : shapes) {
        total += std::visit(overloaded{
                                [](const Empty&) { return uint64_t{0}; },
                                [](const Wide& w) { return w.id; },
                                [](const Dot& dot) { return dot.x + dot.y; },
                            },
                            shape);
    }
    return total;
}

[[gnu::noinline]] static uint64_t sum_wide(const std::vector<Wide>& wides)
{
    uint64_t total = 0;
    for (const Wide& wide : wides)
        total += wide.id + wide.xs[3];
    return total;
}

[[gnu::noinline]] static std::optional<Wide> find_wide(const std::vector<Wide>& wides, uint64_t id)
{
    for (const Wide& wide : wides)
        if (wide.id == id)
            return wide;
    return std::nullopt;
}

[[gnu::noinline]] static void touch(std::vector<Account>& accounts, const std::vector<uint64_t>& ids)
{
    for (const uint64_t i : ids) {
        accounts[i].hits++;
        accounts[i].last = i;
    }
}

[[gnu::noinline]] static uint64_t histogram(const std::vector<uint8_t>& bytes)
{
    std::array<uint64_t, 256> counts{};
    for (const uint8_t b : bytes)
        counts[b]++;
    uint64_t total = 0;
    for (size_t i = 0; i < counts.size(); i++)
        total ^= counts[i] * i;
    return total;
}

[[gnu::noinline]] static void step(std::vector<Body>& bodies, double dt)
{
    for (size_t i = 0; i < bodies.size(); i++) {
        Body& a = bodies[i];
        for (size_t j = i + 1; j < bodies.size(); j++) {
            Body& b = bodies[j];
            const std::array d{a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]};
            const double r = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            const double mag = dt / (r * std::sqrt(r));
            for (size_t k = 0; k < 3; k++) {
                a.v[k] -= d[k] * b.m * mag;
                b.v[k] += d[k] * a.m * mag;
            }
        }
    }
    for (Body& body : bodies)
        for (size_t k = 0; k < 3; k++)
            body.p[k] += dt * body.v[k];
}

// Where the first byte that isn't a digit was.
struct Bad {
    size_t at;
};

[[gnu::noinline]] static std::expected<uint64_t, Bad> digit(char c, size_t at)
{
    if (c < '0' || c > '9')
        return std::unexpected(Bad{at});
    return c - '0';
}

[[gnu::noinline]] static std::expected<uint64_t, Bad> failing_calls(std::string_view digits)
{
    uint64_t total = 0;
    for (size_t i = 0; i < digits.size(); i++) {
        const auto value = digit(digits[i], i);
        if (!value)
            return std::unexpected(value.error());
        total += *value;
    }
    return total;
}

[[gnu::noinline]] static std::vector<uint64_t> triples(const std::vector<uint64_t>& xs)
{
    std::vector<uint64_t> made(xs.size());
    std::ranges::transform(xs, made.begin(), [](uint64_t x) { return x * 3; });
    return made;
}

template <typename F>
[[gnu::noinline]] static uint64_t apply(const std::vector<uint64_t>& xs, F f)
{
    uint64_t total = 0;
    for (const uint64_t x : xs)
        total ^= f(x);
    return total;
}

[[gnu::noinline]] static uint64_t stack_ops(uint64_t n)
{
    std::vector<uint64_t> stack;
    uint64_t total = 0;
    for (uint64_t i = 0; i < n; i++) {
        stack.push_back(i);
        stack.push_back(i + 1);
        opaque(stack);
        for (int pop = 0; pop < 2; pop++) {
            total += stack.back();
            stack.pop_back();
        }
    }
    return total;
}

[[gnu::noinline]] static uint64_t deque_ops(uint64_t n)
{
    std::deque<uint64_t> queue;
    uint64_t total = 0;
    for (uint64_t i = 0; i < 64; i++)
        queue.push_back(i);
    for (uint64_t i = 0; i < n; i++) {
        if (!queue.empty()) {
            total += queue.front();
            queue.pop_front();
        }
        queue.push_back(i);
    }
    return total;
}

struct Row {
    uint64_t key, a, b;
};

static std::vector<Row> rows(size_t n)
{
    std::vector<Row> rows;
    for (const uint64_t word : random_words(n, 1))
        rows.push_back({word, word, 1});
    return rows;
}

static std::vector<uint64_t> sorted(size_t n)
{
    auto xs = random_words(n, 1);
    std::ranges::sort(xs);
    return xs;
}

// `n` words in order but for one in a hundred.
static std::vector<uint64_t> nearly_sorted(size_t n)
{
    auto xs = sorted(n);
    for (size_t i = 0; i < n / 100; i++)
        std::swap(xs[i * 100], xs[(xs[i * 100] >> 3) % n]);
    return xs;
}

// Sorts a fresh copy of `xs` `reps` times. Reads the middle item of each result and all of the last,
// so an item out of place changes the answer.
template <typename T, typename Sort, typename Bits>
static uint64_t sort_copies(const std::vector<T>& xs, uint64_t reps, Sort sort, Bits bits)
{
    uint64_t total = 0;
    for (uint64_t round = 1; round <= reps; round++) {
        auto copy = xs;
        sort(copy);
        total = wrapping_add(total, bits(copy[copy.size() / 2]));
        if (round == reps)
            for (const T& item : copy)
                total = wrapping_add(wrapping_mul(total, 31), bits(item));
    }
    return total;
}

template <typename T>
static uint64_t sort_numbers(const std::vector<T>& xs, uint64_t reps)
{
    return sort_copies(xs, reps, [](auto& copy) { std::ranges::sort(copy); }, [](T x) { return static_cast<uint64_t>(x); });
}

static uint64_t sort_rows(size_t n, uint64_t reps, bool stable)
{
    const auto sort = [stable](auto& copy) {
        if (stable)
            std::ranges::stable_sort(copy, {}, &Row::key);
        else
            std::ranges::sort(copy, {}, &Row::key);
    };
    return sort_copies(rows(n), reps, sort, [](const Row& row) { return row.a; });
}

template <typename T>
static std::vector<T> converted(const std::vector<uint64_t>& words)
{
    return std::vector<T>(words.begin(), words.end());
}

static std::optional<uint64_t> run_sorts(std::string_view name, uint64_t reps)
{
    if (name == "sort_u64_1000")
        return sort_numbers(random_words(1000, 1), reps);
    if (name == "sort_u64")
        return sort_numbers(random_words(200'000, 1), reps);
    if (name == "sort_u64_sorted")
        return sort_numbers(sorted(200'000), reps);
    if (name == "sort_u64_reversed") {
        auto xs = sorted(200'000);
        std::ranges::reverse(xs);
        return sort_numbers(xs, reps);
    }
    if (name == "sort_u32")
        return sort_numbers(converted<uint32_t>(random_words(200'000, 33)), reps);
    if (name == "sort_f64")
        return sort_numbers(converted<double>(random_words(200'000, 1)), reps);
    if (name == "sort_f64_nearly")
        return sort_numbers(converted<double>(nearly_sorted(1000)), reps);
    if (name == "sort_strs")
        return sort_copies(copy_lines(lines_text(50'000, 40)), reps, [](auto& copy) { std::ranges::sort(copy); }, text_digest);
    if (name == "sort_by_1000")
        return sort_rows(1000, reps, true);
    if (name == "sort_by" || name == "sort_by_key")
        return sort_rows(200'000, reps, true);
    if (name == "sort_unstable_by_1000")
        return sort_rows(1000, reps, false);
    return std::nullopt;
}

static Wide wide(uint64_t id)
{
    Wide w{id, {}};
    w.xs.fill(id);
    return w;
}

static std::vector<Wide> wides(uint64_t n)
{
    std::vector<Wide> all;
    for (uint64_t i = 0; i < n; i++)
        all.push_back(wide(i));
    return all;
}

std::optional<uint64_t> run_lists(std::string_view name, uint64_t reps)
{
    if (name == "push_bytes" || name == "push_byte_buffer") {
        const size_t n = 1'000'000;
        return times(reps, [&] { return push_bytes(opaque(n)); });
    }
    if (name == "comprehension_16") {
        const auto xs = random_words(16, 20);
        return times(reps, [&] { return triples(opaque(xs))[7]; });
    }
    if (name == "comprehension_10000") {
        const auto xs = random_words(10'000, 20);
        return times(reps, [&] { return triples(opaque(xs))[77]; });
    }
    if (name == "closure") {
        const auto xs = random_words(10'000, 20);
        return times(reps, [&] { return apply(opaque(xs), [&](uint64_t x) { return wrapping_mul(x, reps) ^ 5; }); });
    }
    if (name == "stack")
        return stack_ops(reps);
    if (name == "deque")
        return deque_ops(reps);
    if (name == "map_insert") {
        const auto keys = random_words(100'000, 20);
        return times(reps, [&] { return map_fill(opaque(keys)).size(); });
    }
    if (name == "map_read") {
        const auto keys = random_words(100'000, 20);
        const auto map = map_fill(keys);
        return times(reps, [&] { return map_read(opaque(map), keys); });
    }
    if (name == "match_payload") {
        std::vector<Shape> shapes;
        for (uint64_t i = 0; i < 1000; i++) {
            shapes.emplace_back(Empty{});
            shapes.emplace_back(wide(i));
            shapes.emplace_back(Dot{i, i});
        }
        return times(reps, [&] { return match_payload(opaque(shapes)); });
    }
    if (name == "loop_wide_structs") {
        const auto all = wides(500);
        return times(reps, [&] { return sum_wide(opaque(all)); });
    }
    if (name == "return_wide_option") {
        const auto all = wides(8);
        uint64_t total = 0;
        for (uint64_t i = 0; i < reps; i++)
            if (const auto found = find_wide(opaque(all), i & 7))
                total += found->xs[2];
        return total;
    }
    if (name == "update_fields") {
        std::vector<Account> accounts;
        for (uint64_t i = 0; i < 4096; i++)
            accounts.push_back({"someone", 0, i});
        const auto ids = random_words(10'000, 52);
        for (uint64_t i = 0; i < reps; i++)
            touch(accounts, opaque(ids));
        return accounts[7].hits;
    }
    if (name == "histogram") {
        const auto bytes = converted<uint8_t>(random_words(100'000, 56));
        return times(reps, [&] { return histogram(opaque(bytes)); });
    }
    if (name == "nbody") {
        std::vector<Body> bodies;
        for (int i = 0; i < 5; i++)
            bodies.push_back({{static_cast<double>(i), 1.5 * i, 0.5}, {0.0, 0.1, 0.2}, 1.0});
        for (uint64_t i = 0; i < reps; i++)
            step(bodies, 0.001);
        return static_cast<uint64_t>(std::abs(bodies[0].p[0]) * 1000.0);
    }
    if (name == "failing_calls") {
        std::string digits;
        for (int i = 0; i < 100'000; i++)
            digits.push_back(static_cast<char>('0' + i % 10));
        return times(reps, [&] {
            const auto total = failing_calls(opaque(digits));
            return total ? *total : total.error().at;
        });
    }
    return run_sorts(name, reps);
}
