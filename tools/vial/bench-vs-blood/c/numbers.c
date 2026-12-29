/* Arithmetic, indexing, calls and memory: the loops every program is made of. */
#include "workloads.h"

#include <stdlib.h>
#include <string.h>

NOINLINE static uint64_t sum(const uint64_t *xs, size_t n)
{
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++)
		total += xs[i];
	return total;
}

NOINLINE static void add_into(uint64_t *restrict a, const uint64_t *restrict b, size_t n)
{
	for (size_t i = 0; i < n; i++)
		a[i] += b[i];
}

NOINLINE static void matmul(const double *restrict a, const double *restrict b, double *restrict c, size_t n)
{
	for (size_t i = 0; i < n; i++) {
		for (size_t k = 0; k < n; k++) {
			double x = a[i * n + k];

			for (size_t j = 0; j < n; j++)
				c[i * n + j] += x * b[k * n + j];
		}
	}
}

NOINLINE static uint64_t sieve(size_t n)
{
	bool *prime = must_alloc(n + 1);
	uint64_t count = 0;

	memset(prime, true, n + 1);
	for (size_t i = 2; i <= n; i++) {
		if (!prime[i])
			continue;
		count++;
		for (size_t j = i * i; j <= n; j += i)
			prime[j] = false;
	}
	free(prime);
	return count;
}

struct record {
	uint64_t a, b, c;
};

NOINLINE static uint64_t push_records(uint64_t n)
{
	struct record *records = NULL;
	size_t len = 0, cap = 0;
	uint64_t total = 0;

	for (uint64_t i = 0; i < n; i++) {
		if (len == cap)
			records = must_grow(records, &cap, sizeof(*records));
		records[len++] = (struct record){ .a = i, .b = i + 1, .c = i + 2 };
	}
	opaque(records);
	for (size_t i = 0; i < len; i++)
		total += records[i].a + records[i].c;
	free(records);
	return total;
}

NOINLINE static uint64_t fib(uint64_t n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

/* A leaf has no children. */
struct tree {
	struct tree *left, *right;
};

static struct tree *grow(unsigned depth)
{
	struct tree *tree = must_alloc(sizeof(*tree));

	tree->left = depth ? grow(depth - 1) : NULL;
	tree->right = depth ? grow(depth - 1) : NULL;
	return tree;
}

static uint64_t count(const struct tree *tree)
{
	return tree->left ? 1 + count(tree->left) + count(tree->right) : 1;
}

static void cut(struct tree *tree)
{
	if (tree->left) {
		cut(tree->left);
		cut(tree->right);
	}
	free(tree);
}

static uint64_t grow_and_count(unsigned depth)
{
	struct tree *tree = grow(depth);
	uint64_t nodes = count(tree);

	cut(tree);
	return nodes;
}

struct op {
	enum { ADD, XOR, SHR, JUMP_NZ, DEC, HALT } kind;
	uint64_t k;
};

NOINLINE static uint64_t run_vm(const struct op *code, uint64_t n)
{
	uint64_t acc = 1, left = n;
	size_t pc = 0;

	for (;;) {
		const struct op *op = &code[pc];

		switch (op->kind) {
		case ADD:
			acc = (acc + op->k) & 1099511627775;
			pc++;
			break;
		case XOR:
			acc ^= op->k;
			pc++;
			break;
		case SHR:
			acc ^= acc >> op->k;
			pc++;
			break;
		case JUMP_NZ:
			pc = left ? op->k : pc + 1;
			break;
		case DEC:
			left--;
			pc++;
			break;
		case HALT:
			return acc;
		}
	}
}

NOINLINE static uint64_t grid(size_t n, uint64_t rounds)
{
	uint64_t **rows = must_alloc(n * sizeof(*rows));
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++) {
		rows[i] = must_alloc(n * sizeof(**rows));
		for (size_t j = 0; j < n; j++)
			rows[i][j] = i;
	}
	for (uint64_t round = 0; round < rounds; round++) {
		uint64_t *const *g = opaque(rows);

		for (size_t i = 1; i < n - 1; i++)
			for (size_t j = 1; j < n - 1; j++)
				total += g[i - 1][j] + g[i + 1][j] + g[i][j - 1] + g[i][j + 1];
	}
	for (size_t i = 0; i < n; i++)
		free(rows[i]);
	free(rows);
	return total;
}

struct big {
	uint64_t a, b, c, d, e, f, g, h;
};

NOINLINE static struct big step_big(struct big x, uint64_t k)
{
	uint64_t a = x.a;

	x.a = x.b + k;
	x.h = a;
	return x;
}

NOINLINE static uint64_t struct_calls(uint64_t n)
{
	struct big x = { 1, 2, 3, 4, 5, 6, 7, 8 };

	for (uint64_t i = 0; i < n; i++)
		x = step_big(x, i & 7);
	opaque(&x);
	return x.a + x.h;
}

NOINLINE static uint64_t probe_table(const uint64_t *keys, size_t n, unsigned bits)
{
	size_t cap = (size_t)1 << bits;
	uint64_t *slots = calloc(cap, sizeof(*slots));
	uint64_t hits = 0;

	for (size_t at = 0; at < n; at++) {
		uint64_t key = keys[at];
		size_t i = wrapping_mul(key, 11400714819323198485u) >> (64 - bits);

		while (slots[i] && slots[i] != key)
			i = (i + 1) & (cap - 1);
		if (slots[i])
			hits++;
		else
			slots[i] = key;
	}
	free(slots);
	return hits;
}

static void quick(uint64_t *v, size_t n)
{
	uint64_t pivot;
	size_t i = 0, j = n - 1;

	if (n < 2)
		return;
	pivot = v[n / 2];
	for (;;) {
		uint64_t swapped;

		while (v[i] < pivot)
			i++;
		while (v[j] > pivot)
			j--;
		if (i >= j)
			break;
		swapped = v[i];
		v[i++] = v[j];
		v[j--] = swapped;
	}
	quick(v, i);
	quick(v + i, n - i);
}

static double *filled(size_t n, double value)
{
	double *xs = must_alloc(n * sizeof(*xs));

	for (size_t i = 0; i < n; i++)
		xs[i] = value;
	return xs;
}

static uint64_t run_sum(uint64_t reps)
{
	uint64_t *xs = random_words(100000, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++)
		total = wrapping_add(total, sum(opaque(xs), 100000));
	free(xs);
	return total;
}

static uint64_t run_add_into(uint64_t reps)
{
	uint64_t *total = calloc(100000, sizeof(*total)), *xs = random_words(100000, 20), answer;

	for (uint64_t i = 0; i < reps; i++)
		add_into(total, xs, 100000);
	answer = total[77];
	free(xs);
	free(total);
	return answer;
}

static uint64_t run_matmul(uint64_t reps)
{
	double *a = filled(40000, 1.5), *b = filled(40000, 0.5), *c = filled(40000, 0.0);
	uint64_t answer;

	for (uint64_t i = 0; i < reps; i++)
		matmul(a, b, c, 200);
	answer = (uint64_t)c[7];
	free(a);
	free(b);
	free(c);
	return answer;
}

static uint64_t run_hash_probe(uint64_t reps)
{
	uint64_t *keys = random_words(500000, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++)
		total += probe_table(opaque(keys), 500000, 20);
	free(keys);
	return total;
}

static uint64_t run_quicksort(uint64_t reps)
{
	const size_t n = 300000;
	uint64_t *xs = random_words(n, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++) {
		uint64_t *copy = must_alloc(n * sizeof(*copy));

		memcpy(copy, xs, n * sizeof(*copy));
		quick(copy, n);
		total += copy[1000];
		free(copy);
	}
	free(xs);
	return total;
}

/* Runs a kernel that takes one number `reps` times and adds up its answers. */
#define TIMES(reps, kernel, n)                                      \
	({                                                          \
		uint64_t total_ = 0;                                \
		for (uint64_t i_ = 0; i_ < (reps); i_++) {          \
			typeof(n) n_ = (n);                         \
			__asm__ volatile("" : "+r"(n_));            \
			total_ = wrapping_add(total_, kernel(n_));  \
		}                                                   \
		total_;                                             \
	})

bool run_numbers(const char *name, uint64_t reps, uint64_t *answer)
{
	static const struct op code[] = { { ADD, 7 }, { XOR, 12345 }, { SHR, 3 }, { DEC }, { JUMP_NZ, 0 }, { HALT } };

	if (!strcmp(name, "sum"))
		*answer = run_sum(reps);
	else if (!strcmp(name, "add_into"))
		*answer = run_add_into(reps);
	else if (!strcmp(name, "matmul"))
		*answer = run_matmul(reps);
	else if (!strcmp(name, "sieve"))
		*answer = TIMES(reps, sieve, (size_t)1000000);
	else if (!strcmp(name, "push_records"))
		*answer = TIMES(reps, push_records, (uint64_t)300000);
	else if (!strcmp(name, "fib"))
		*answer = TIMES(reps, fib, (uint64_t)30);
	else if (!strcmp(name, "trees"))
		*answer = TIMES(reps, grow_and_count, 16u);
	else if (!strcmp(name, "bytecode"))
		*answer = run_vm(opaque(code), reps);
	else if (!strcmp(name, "nested_lists"))
		*answer = grid(500, reps);
	else if (!strcmp(name, "struct_calls"))
		*answer = struct_calls(reps);
	else if (!strcmp(name, "hash_probe"))
		*answer = run_hash_probe(reps);
	else if (!strcmp(name, "quicksort"))
		*answer = run_quicksort(reps);
	else
		return false;
	return true;
}
