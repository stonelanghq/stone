// Arithmetic, indexing, calls and memory: the loops every program is made of.
#include "workloads.hpp"

#include <memory>
#include <numeric>
#include <utility>

[[gnu::noinline]] static uint64_t sum(std::span<const uint64_t> xs) { return std::accumulate(xs.begin(), xs.end(), uint64_t{0}); }

[[gnu::noinline]] static void add_into(std::vector<uint64_t>& a, const std::vector<uint64_t>& b)
{
    for (size_t i = 0; i < a.size(); i++)
        a[i] += b[i];
}

[[gnu::noinline]] static void matmul(const std::vector<double>& a, const std::vector<double>& b, std::vector<double>& c, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        for (size_t k = 0; k < n; k++) {
            const double x = a[i * n + k];
            for (size_t j = 0; j < n; j++)
                c[i * n + j] += x * b[k * n + j];
        }
    }
}

[[gnu::noinline]] static uint64_t sieve(size_t n)
{
    // One byte per number like the others: `std::vector<bool>` packs bits.
    std::vector<uint8_t> prime(n + 1, 1);
    uint64_t count = 0;
    for (size_t i = 2; i <= n; i++) {
        if (!prime[i])
            continue;
        count++;
        for (size_t j = i * i; j <= n; j += i)
            prime[j] = 0;
    }
    return count;
}

struct Record {
    uint64_t a, b, c;
};

[[gnu::noinline]] static uint64_t push_records(uint64_t n)
{
    std::vector<Record> records;
    for (uint64_t i = 0; i < n; i++)
        records.push_back({i, i + 1, i + 2});
    uint64_t total = 0;
    for (const Record& r : opaque(records))
        total += r.a + r.c;
    return total;
}

[[gnu::noinline]] static uint64_t fib(uint64_t n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

// A leaf has no children.
struct Tree {
    std::unique_ptr<Tree> left, right;
};

static std::unique_ptr<Tree> grow(unsigned depth)
{
    auto tree = std::make_unique<Tree>();
    if (depth > 0) {
        tree->left = grow(depth - 1);
        tree->right = grow(depth - 1);
    }
    return tree;
}

static uint64_t count(const Tree& tree) { return tree.left ? 1 + count(*tree.left) + count(*tree.right) : 1; }

struct Op {
    enum class Kind { Add, Xor, Shr, JumpNz, Dec, Halt } kind;
    uint64_t k = 0;
};

[[gnu::noinline]] static uint64_t run_vm(const std::vector<Op>& code, uint64_t n)
{
    uint64_t acc = 1;
    uint64_t left = n;
    size_t pc = 0;
    for (;;) {
        const Op& op = code[pc];
        switch (op.kind) {
        case Op::Kind::Add:
            acc = (acc + op.k) & 1099511627775;
            pc++;
            break;
        case Op::Kind::Xor:
            acc ^= op.k;
            pc++;
            break;
        case Op::Kind::Shr:
            acc ^= acc >> op.k;
            pc++;
            break;
        case Op::Kind::JumpNz:
            pc = left != 0 ? op.k : pc + 1;
            break;
        case Op::Kind::Dec:
            left--;
            pc++;
            break;
        case Op::Kind::Halt:
            return acc;
        }
    }
}

[[gnu::noinline]] static uint64_t grid(size_t n, uint64_t rounds)
{
    std::vector<std::vector<uint64_t>> rows;
    for (size_t i = 0; i < n; i++)
        rows.emplace_back(n, i);
    uint64_t total = 0;
    for (uint64_t round = 0; round < rounds; round++) {
        const auto& g = opaque(rows);
        for (size_t i = 1; i < n - 1; i++)
            for (size_t j = 1; j < n - 1; j++)
                total += g[i - 1][j] + g[i + 1][j] + g[i][j - 1] + g[i][j + 1];
    }
    return total;
}

struct Big {
    uint64_t a, b, c, d, e, f, g, h;
};

[[gnu::noinline]] static Big step_big(Big x, uint64_t k)
{
    const uint64_t a = x.a;
    x.a = x.b + k;
    x.h = a;
    return x;
}

[[gnu::noinline]] static uint64_t struct_calls(uint64_t n)
{
    Big x{1, 2, 3, 4, 5, 6, 7, 8};
    for (uint64_t i = 0; i < n; i++)
        x = step_big(x, i & 7);
    opaque(x);
    return x.a + x.h;
}

[[gnu::noinline]] static uint64_t probe_table(const std::vector<uint64_t>& keys, unsigned bits)
{
    const size_t mask = (size_t{1} << bits) - 1;
    std::vector<uint64_t> slots(mask + 1);
    uint64_t hits = 0;
    for (const uint64_t key : keys) {
        size_t i = wrapping_mul(key, 11400714819323198485u) >> (64 - bits);
        while (slots[i] != 0 && slots[i] != key)
            i = (i + 1) & mask;
        if (slots[i] == key)
            hits++;
        else
            slots[i] = key;
    }
    return hits;
}

static void quick(std::span<uint64_t> v)
{
    if (v.size() < 2)
        return;
    const uint64_t pivot = v[v.size() / 2];
    size_t i = 0;
    size_t j = v.size() - 1;
    for (;;) {
        while (v[i] < pivot)
            i++;
        while (v[j] > pivot)
            j--;
        if (i >= j)
            break;
        std::swap(v[i++], v[j--]);
    }
    quick(v.first(i));
    quick(v.subspan(i));
}

std::optional<uint64_t> run_numbers(std::string_view name, uint64_t reps)
{
    if (name == "sum") {
        const auto xs = random_words(100'000, 20);
        return times(reps, [&] { return sum(opaque(xs)); });
    }
    if (name == "add_into") {
        std::vector<uint64_t> total(100'000);
        const auto xs = random_words(100'000, 20);
        for (uint64_t i = 0; i < reps; i++)
            add_into(total, xs);
        return total[77];
    }
    if (name == "matmul") {
        const std::vector<double> a(40'000, 1.5), b(40'000, 0.5);
        std::vector<double> c(40'000, 0.0);
        for (uint64_t i = 0; i < reps; i++)
            matmul(a, b, c, 200);
        return static_cast<uint64_t>(c[7]);
    }
    if (name == "sieve") {
        const size_t n = 1'000'000;
        return times(reps, [&] { return sieve(opaque(n)); });
    }
    if (name == "push_records") {
        const uint64_t n = 300'000;
        return times(reps, [&] { return push_records(opaque(n)); });
    }
    if (name == "fib") {
        const uint64_t n = 30;
        return times(reps, [&] { return fib(opaque(n)); });
    }
    if (name == "trees") {
        const unsigned depth = 16;
        return times(reps, [&] { return count(*grow(opaque(depth))); });
    }
    if (name == "bytecode") {
        using enum Op::Kind;
        return run_vm({{Add, 7}, {Xor, 12345}, {Shr, 3}, {Dec}, {JumpNz, 0}, {Halt}}, reps);
    }
    if (name == "nested_lists")
        return grid(500, reps);
    if (name == "struct_calls")
        return struct_calls(reps);
    if (name == "hash_probe") {
        const auto keys = random_words(500'000, 20);
        return times(reps, [&] { return probe_table(opaque(keys), 20); });
    }
    if (name == "quicksort") {
        const auto xs = random_words(300'000, 20);
        return times(reps, [&] {
            auto copy = xs;
            quick(copy);
            return copy[1000];
        });
    }
    return std::nullopt;
}
