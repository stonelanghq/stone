/* Collections, sorting, callbacks, and structs and unions passed around by ordinary code. */
#include "workloads.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

NOINLINE static uint64_t push_many_bytes(size_t n)
{
	struct bytes b = {};
	uint64_t answer;

	for (size_t i = 0; i < n; i++)
		push_byte(&b, i & 127);
	answer = b.len + (uint64_t)b.data[n / 2];
	free(b.data);
	return answer;
}

/* libc has no map, so C programs bring their own: open addressing, at most half full, where key 0 is empty. */
struct map {
	struct slot {
		uint64_t key, value;
	} *slots;
	size_t len, cap;
};

static struct slot *map_slot(const struct map *map, uint64_t key)
{
	size_t i = wrapping_mul(key, 11400714819323198485u) >> 32 & (map->cap - 1);

	while (map->slots[i].key && map->slots[i].key != key)
		i = (i + 1) & (map->cap - 1);
	return &map->slots[i];
}

static void map_resize(struct map *map, size_t cap)
{
	struct map old = *map;

	map->cap = cap;
	map->slots = calloc(cap, sizeof(*map->slots));
	for (size_t i = 0; i < old.cap; i++)
		if (old.slots[i].key)
			*map_slot(map, old.slots[i].key) = old.slots[i];
	free(old.slots);
}

static void map_insert(struct map *map, uint64_t key, uint64_t value)
{
	struct slot *slot;

	if (map->len * 2 >= map->cap)
		map_resize(map, map->cap ? map->cap * 2 : 16);
	slot = map_slot(map, key);
	map->len += !slot->key;
	*slot = (struct slot){ key, value };
}

NOINLINE static struct map map_fill(const uint64_t *keys, size_t n)
{
	struct map map = {};

	for (size_t i = 0; i < n; i++)
		map_insert(&map, keys[i], keys[i]);
	return map;
}

NOINLINE static uint64_t map_read(const struct map *map, const uint64_t *keys, size_t n)
{
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++)
		total ^= map_slot(map, keys[i])->value;
	return total;
}

struct wide {
	uint64_t id, xs[15];
};

struct shape {
	enum { EMPTY, BOX16, DOT } kind;
	union {
		struct wide w;
		struct {
			uint64_t x, y;
		};
	};
};

struct account {
	char *name;
	uint64_t hits, last;
};

struct body {
	double p[3], v[3], m;
};

NOINLINE static uint64_t match_payload(const struct shape *shapes, size_t n)
{
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++) {
		switch (shapes[i].kind) {
		case EMPTY:
			break;
		case BOX16:
			total += shapes[i].w.id;
			break;
		case DOT:
			total += shapes[i].x + shapes[i].y;
			break;
		}
	}
	return total;
}

NOINLINE static uint64_t sum_wide(const struct wide *wides, size_t n)
{
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++)
		total += wides[i].id + wides[i].xs[3];
	return total;
}

NOINLINE static bool find_wide(const struct wide *wides, size_t n, uint64_t id, struct wide *found)
{
	for (size_t i = 0; i < n; i++) {
		if (wides[i].id == id) {
			*found = wides[i];
			return true;
		}
	}
	return false;
}

NOINLINE static void touch(struct account *accounts, const uint64_t *ids, size_t n)
{
	for (size_t i = 0; i < n; i++) {
		accounts[ids[i]].hits++;
		accounts[ids[i]].last = ids[i];
	}
}

NOINLINE static uint64_t histogram(const uint8_t *bytes, size_t n)
{
	uint64_t counts[256] = {}, total = 0;

	for (size_t i = 0; i < n; i++)
		counts[bytes[i]]++;
	for (uint64_t i = 0; i < 256; i++)
		total ^= counts[i] * i;
	return total;
}

NOINLINE static void step(struct body *bodies, size_t n, double dt)
{
	for (size_t i = 0; i < n; i++) {
		struct body *a = &bodies[i];

		for (size_t j = i + 1; j < n; j++) {
			struct body *b = &bodies[j];
			double d[3] = { a->p[0] - b->p[0], a->p[1] - b->p[1], a->p[2] - b->p[2] };
			double r = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
			double mag = dt / (r * sqrt(r));

			for (int k = 0; k < 3; k++) {
				a->v[k] -= d[k] * b->m * mag;
				b->v[k] += d[k] * a->m * mag;
			}
		}
	}
	for (size_t i = 0; i < n; i++)
		for (int k = 0; k < 3; k++)
			bodies[i].p[k] += dt * bodies[i].v[k];
}

/* Where the first byte that isn't a digit was. */
struct bad {
	size_t at;
};

NOINLINE static bool digit(uint8_t b, size_t at, uint64_t *value, struct bad *bad)
{
	if (b < '0' || b > '9') {
		bad->at = at;
		return false;
	}
	*value = b - '0';
	return true;
}

NOINLINE static bool failing_calls(const char *digits, size_t n, uint64_t *total, struct bad *bad)
{
	uint64_t value;

	*total = 0;
	for (size_t i = 0; i < n; i++) {
		if (!digit(digits[i], i, &value, bad))
			return false;
		*total += value;
	}
	return true;
}

NOINLINE static uint64_t *triples(const uint64_t *xs, size_t n)
{
	uint64_t *made = must_alloc(n * sizeof(*made));

	for (size_t i = 0; i < n; i++)
		made[i] = xs[i] * 3;
	return made;
}

NOINLINE static uint64_t apply(const uint64_t *xs, size_t n, uint64_t (*f)(uint64_t x, const void *context), const void *context)
{
	uint64_t total = 0;

	for (size_t i = 0; i < n; i++)
		total ^= f(xs[i], context);
	return total;
}

static uint64_t scramble(uint64_t x, const void *reps) { return wrapping_mul(x, *(const uint64_t *)reps) ^ 5; }

NOINLINE static uint64_t stack_ops(uint64_t n)
{
	struct words stack = {};
	uint64_t total = 0;

	for (uint64_t i = 0; i < n; i++) {
		push_word(&stack, i);
		push_word(&stack, i + 1);
		opaque(&stack);
		total += stack.data[--stack.len];
		total += stack.data[--stack.len];
	}
	free(stack.data);
	return total;
}

/* A ring whose capacity is a power of two. */
struct queue {
	uint64_t *data;
	size_t head, len, cap;
};

static void queue_push(struct queue *q, uint64_t x)
{
	if (q->len == q->cap) {
		size_t cap = q->cap ? q->cap * 2 : 8;
		uint64_t *data = must_alloc(cap * sizeof(*data));

		for (size_t i = 0; i < q->len; i++)
			data[i] = q->data[(q->head + i) & (q->cap - 1)];
		free(q->data);
		*q = (struct queue){ data, 0, q->len, cap };
	}
	q->data[(q->head + q->len++) & (q->cap - 1)] = x;
}

static bool queue_pop(struct queue *q, uint64_t *x)
{
	if (!q->len)
		return false;
	*x = q->data[q->head];
	q->head = (q->head + 1) & (q->cap - 1);
	q->len--;
	return true;
}

NOINLINE static uint64_t queue_ops(uint64_t n)
{
	struct queue q = {};
	uint64_t total = 0, x;

	for (uint64_t i = 0; i < 64; i++)
		queue_push(&q, i);
	for (uint64_t i = 0; i < n; i++) {
		if (queue_pop(&q, &x))
			total += x;
		queue_push(&q, i);
	}
	free(q.data);
	return total;
}

struct row {
	uint64_t key, a, b;
};

static struct row *rows(size_t n)
{
	uint64_t *words = random_words(n, 1);
	struct row *rows = must_alloc(n * sizeof(*rows));

	for (size_t i = 0; i < n; i++)
		rows[i] = (struct row){ words[i], words[i], 1 };
	free(words);
	return rows;
}

/* What `qsort` needs to order each kind of item. */
#define COMPARE(name, type, field)                         \
	static int name(const void *a, const void *b)      \
	{                                                  \
		type x = *(const type *)a, y = *(const type *)b; \
		return (x field > y field) - (x field < y field); \
	}
COMPARE(compare_u64, uint64_t, )
COMPARE(compare_u32, uint32_t, )
COMPARE(compare_f64, double, )
COMPARE(compare_rows, struct row, .key)

static int compare_strings(const void *a, const void *b) { return strcmp(*(char *const *)a, *(char *const *)b); }

static uint64_t bits_u64(const void *x) { return *(const uint64_t *)x; }
static uint64_t bits_u32(const void *x) { return *(const uint32_t *)x; }
static uint64_t bits_f64(const void *x) { return (uint64_t)*(const double *)x; }
static uint64_t bits_row(const void *x) { return ((const struct row *)x)->a; }
static uint64_t bits_string(const void *x) { return text_digest(*(char *const *)x, strlen(*(char *const *)x)); }

typedef int compare_fn(const void *a, const void *b);
typedef uint64_t bits_fn(const void *x);

/* Adds the middle item, and in the last round every item, so one out of place changes the answer. */
static uint64_t fold_sorted(uint64_t total, const char *items, size_t n, size_t size, bool last, bits_fn *bits)
{
	total = wrapping_add(total, bits(items + n / 2 * size));
	for (size_t i = 0; last && i < n; i++)
		total = wrapping_add(wrapping_mul(total, 31), bits(items + i * size));
	return total;
}

/* Sorts a fresh copy of `items` `reps` times, and frees `items`. */
static uint64_t sort_copies(void *items, size_t n, size_t size, uint64_t reps, compare_fn *compare, bits_fn *bits)
{
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		char *copy = must_alloc(n * size);

		memcpy(copy, items, n * size);
		qsort(copy, n, size, compare);
		total = fold_sorted(total, copy, n, size, round == reps, bits);
		free(copy);
	}
	free(items);
	return total;
}

static uint64_t sort_words(uint64_t *words, size_t n, uint64_t reps)
{
	return sort_copies(words, n, sizeof(*words), reps, compare_u64, bits_u64);
}

static uint64_t sort_floats(uint64_t *words, size_t n, uint64_t reps)
{
	double *floats = must_alloc(n * sizeof(*floats));

	for (size_t i = 0; i < n; i++)
		floats[i] = (double)words[i];
	free(words);
	return sort_copies(floats, n, sizeof(*floats), reps, compare_f64, bits_f64);
}

static uint64_t sort_small_words(uint64_t *words, size_t n, uint64_t reps)
{
	uint32_t *small = must_alloc(n * sizeof(*small));

	for (size_t i = 0; i < n; i++)
		small[i] = (uint32_t)words[i];
	free(words);
	return sort_copies(small, n, sizeof(*small), reps, compare_u32, bits_u32);
}

static uint64_t sort_strings(uint64_t reps)
{
	struct bytes text = lines_text(50000, 40);
	uint64_t total = 0;
	size_t n;
	char **lines = copy_lines(&text, &n);

	for (uint64_t round = 1; round <= reps; round++) {
		char **copy = must_alloc(n * sizeof(*copy));

		for (size_t i = 0; i < n; i++)
			copy[i] = strdup(lines[i]);
		qsort(copy, n, sizeof(*copy), compare_strings);
		total = fold_sorted(total, (char *)copy, n, sizeof(*copy), round == reps, bits_string);
		free_strings(copy, n);
	}
	free_strings(lines, n);
	free(text.data);
	return total;
}

static uint64_t *sorted(size_t n)
{
	uint64_t *xs = random_words(n, 1);

	qsort(xs, n, sizeof(*xs), compare_u64);
	return xs;
}

static void swap(uint64_t *a, uint64_t *b)
{
	uint64_t was = *a;

	*a = *b;
	*b = was;
}

static uint64_t *reversed(size_t n)
{
	uint64_t *xs = sorted(n);

	for (size_t i = 0; i < n / 2; i++)
		swap(&xs[i], &xs[n - 1 - i]);
	return xs;
}

/* In order but for one in a hundred. */
static uint64_t *nearly_sorted(size_t n)
{
	uint64_t *xs = sorted(n);

	for (size_t i = 0; i < n / 100; i++)
		swap(&xs[i * 100], &xs[(xs[i * 100] >> 3) % n]);
	return xs;
}

static bool run_sorts(const char *name, uint64_t reps, uint64_t *answer)
{
	if (!strcmp(name, "sort_u64_1000"))
		*answer = sort_words(random_words(1000, 1), 1000, reps);
	else if (!strcmp(name, "sort_u64"))
		*answer = sort_words(random_words(200000, 1), 200000, reps);
	else if (!strcmp(name, "sort_u64_sorted"))
		*answer = sort_words(sorted(200000), 200000, reps);
	else if (!strcmp(name, "sort_u64_reversed"))
		*answer = sort_words(reversed(200000), 200000, reps);
	else if (!strcmp(name, "sort_u32"))
		*answer = sort_small_words(random_words(200000, 33), 200000, reps);
	else if (!strcmp(name, "sort_f64"))
		*answer = sort_floats(random_words(200000, 1), 200000, reps);
	else if (!strcmp(name, "sort_f64_nearly"))
		*answer = sort_floats(nearly_sorted(1000), 1000, reps);
	else if (!strcmp(name, "sort_strs"))
		*answer = sort_strings(reps);
	else if (!strcmp(name, "sort_by_1000") || !strcmp(name, "sort_unstable_by_1000"))
		*answer = sort_copies(rows(1000), 1000, sizeof(struct row), reps, compare_rows, bits_row);
	else if (!strcmp(name, "sort_by") || !strcmp(name, "sort_by_key"))
		*answer = sort_copies(rows(200000), 200000, sizeof(struct row), reps, compare_rows, bits_row);
	else
		return false;
	return true;
}

static uint64_t run_triples(size_t n, size_t read, uint64_t reps)
{
	uint64_t *xs = random_words(n, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++) {
		uint64_t *made = triples(opaque(xs), n);

		total += made[read];
		free((void *)opaque(made));
	}
	free(xs);
	return total;
}

static uint64_t run_closure(uint64_t reps)
{
	uint64_t *xs = random_words(10000, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++)
		total = wrapping_add(total, apply(opaque(xs), 10000, scramble, &reps));
	free(xs);
	return total;
}

static uint64_t run_map_insert(uint64_t reps)
{
	uint64_t *keys = random_words(100000, 20), total = 0;

	for (uint64_t i = 0; i < reps; i++) {
		struct map map = map_fill(opaque(keys), 100000);

		total += map.len;
		free(map.slots);
	}
	free(keys);
	return total;
}

static uint64_t run_map_read(uint64_t reps)
{
	uint64_t *keys = random_words(100000, 20), total = 0;
	struct map map = map_fill(keys, 100000);

	for (uint64_t i = 0; i < reps; i++)
		total = wrapping_add(total, map_read(opaque(&map), keys, 100000));
	free(map.slots);
	free(keys);
	return total;
}

static struct wide wide(uint64_t id)
{
	struct wide w = { .id = id };

	for (int i = 0; i < 15; i++)
		w.xs[i] = id;
	return w;
}

static uint64_t run_match_payload(uint64_t reps)
{
	struct shape *shapes = must_alloc(3000 * sizeof(*shapes));
	uint64_t total = 0;

	for (uint64_t i = 0; i < 1000; i++) {
		shapes[i * 3] = (struct shape){ .kind = EMPTY };
		shapes[i * 3 + 1] = (struct shape){ .kind = BOX16, .w = wide(i) };
		shapes[i * 3 + 2] = (struct shape){ .kind = DOT, .x = i, .y = i };
	}
	for (uint64_t i = 0; i < reps; i++)
		total += match_payload(opaque(shapes), 3000);
	free(shapes);
	return total;
}

static struct wide *wides(size_t n)
{
	struct wide *wides = must_alloc(n * sizeof(*wides));

	for (size_t i = 0; i < n; i++)
		wides[i] = wide(i);
	return wides;
}

static uint64_t run_sum_wide(uint64_t reps)
{
	struct wide *all = wides(500);
	uint64_t total = 0;

	for (uint64_t i = 0; i < reps; i++)
		total += sum_wide(opaque(all), 500);
	free(all);
	return total;
}

static uint64_t run_find_wide(uint64_t reps)
{
	struct wide *all = wides(8), found;
	uint64_t total = 0;

	for (uint64_t i = 0; i < reps; i++)
		if (find_wide(opaque(all), 8, i & 7, &found))
			total += found.xs[2];
	free(all);
	return total;
}

static uint64_t run_touch(uint64_t reps)
{
	struct account *accounts = must_alloc(4096 * sizeof(*accounts));
	uint64_t *ids = random_words(10000, 52), answer;

	for (uint64_t i = 0; i < 4096; i++)
		accounts[i] = (struct account){ strdup("someone"), 0, i };
	for (uint64_t i = 0; i < reps; i++)
		touch(accounts, opaque(ids), 10000);
	answer = accounts[7].hits;
	for (size_t i = 0; i < 4096; i++)
		free(accounts[i].name);
	free(accounts);
	free(ids);
	return answer;
}

static uint64_t run_histogram(uint64_t reps)
{
	uint64_t *words = random_words(100000, 56), total = 0;
	uint8_t *bytes = must_alloc(100000);

	for (size_t i = 0; i < 100000; i++)
		bytes[i] = (uint8_t)words[i];
	free(words);
	for (uint64_t i = 0; i < reps; i++)
		total += histogram(opaque(bytes), 100000);
	free(bytes);
	return total;
}

static uint64_t run_nbody(uint64_t reps)
{
	struct body bodies[5];

	for (int i = 0; i < 5; i++)
		bodies[i] = (struct body){ { i, 1.5 * i, 0.5 }, { 0.0, 0.1, 0.2 }, 1.0 };
	for (uint64_t i = 0; i < reps; i++)
		step(bodies, 5, 0.001);
	return (uint64_t)(fabs(bodies[0].p[0]) * 1000.0);
}

static uint64_t run_failing_calls(uint64_t reps)
{
	char *digits = must_alloc(100000);
	uint64_t total = 0, one;
	struct bad bad;

	for (size_t i = 0; i < 100000; i++)
		digits[i] = '0' + i % 10;
	for (uint64_t i = 0; i < reps; i++)
		total += failing_calls(opaque(digits), 100000, &one, &bad) ? one : bad.at;
	free(digits);
	return total;
}

static uint64_t run_push_bytes(uint64_t reps)
{
	uint64_t total = 0;

	for (uint64_t i = 0; i < reps; i++) {
		size_t n = 1000000;

		__asm__ volatile("" : "+r"(n));
		total += push_many_bytes(n);
	}
	return total;
}

bool run_lists(const char *name, uint64_t reps, uint64_t *answer)
{
	if (!strcmp(name, "push_bytes") || !strcmp(name, "push_byte_buffer"))
		*answer = run_push_bytes(reps);
	else if (!strcmp(name, "comprehension_16"))
		*answer = run_triples(16, 7, reps);
	else if (!strcmp(name, "comprehension_10000"))
		*answer = run_triples(10000, 77, reps);
	else if (!strcmp(name, "closure"))
		*answer = run_closure(reps);
	else if (!strcmp(name, "stack"))
		*answer = stack_ops(reps);
	else if (!strcmp(name, "deque"))
		*answer = queue_ops(reps);
	else if (!strcmp(name, "map_insert"))
		*answer = run_map_insert(reps);
	else if (!strcmp(name, "map_read"))
		*answer = run_map_read(reps);
	else if (!strcmp(name, "match_payload"))
		*answer = run_match_payload(reps);
	else if (!strcmp(name, "loop_wide_structs"))
		*answer = run_sum_wide(reps);
	else if (!strcmp(name, "return_wide_option"))
		*answer = run_find_wide(reps);
	else if (!strcmp(name, "update_fields"))
		*answer = run_touch(reps);
	else if (!strcmp(name, "histogram"))
		*answer = run_histogram(reps);
	else if (!strcmp(name, "nbody"))
		*answer = run_nbody(reps);
	else if (!strcmp(name, "failing_calls"))
		*answer = run_failing_calls(reps);
	else
		return run_sorts(name, reps, answer);
	return true;
}
