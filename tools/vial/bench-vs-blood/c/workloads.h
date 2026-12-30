/* What the scoreboard's C files share: the data every language starts from, and growable buffers. */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define NOINLINE __attribute__((noinline))

/* Unsigned arithmetic that wraps on purpose, so a build that traps on overflow lets it through. */
#define WRAPS __attribute__((no_sanitize("unsigned-integer-overflow")))

/* Hides where `p` came from, so the compiler can't reuse an answer it computed from it before. */
static inline const void *opaque(const void *p)
{
	__asm__ volatile("" : "+r"(p) : : "memory");
	return p;
}

WRAPS static inline uint64_t wrapping_mul(uint64_t a, uint64_t b) { return a * b; }
WRAPS static inline uint64_t wrapping_add(uint64_t a, uint64_t b) { return a + b; }

struct bytes {
	char *data;
	size_t len, cap;
};

struct words {
	uint64_t *data;
	size_t len, cap;
};

/* Stop the program when memory runs out. */
void *must_alloc(size_t size);
void *must_grow(void *old, size_t *cap, size_t item_size);

static inline void push_byte(struct bytes *b, char byte)
{
	if (b->len == b->cap)
		b->data = must_grow(b->data, &b->cap, 1);
	b->data[b->len++] = byte;
}

static inline void push_word(struct words *w, uint64_t word)
{
	if (w->len == w->cap)
		w->data = must_grow(w->data, &w->cap, sizeof(*w->data));
	w->data[w->len++] = word;
}

void reserve(struct bytes *b, size_t extra);
void push_bytes(struct bytes *b, const char *data, size_t len);

uint64_t *random_words(size_t n, unsigned shift);
struct bytes lines_text(size_t n, uint64_t max);
uint64_t text_digest(const char *data, size_t len);

/* The lines of `text` as strings of their own, `*n` of them. */
char **copy_lines(const struct bytes *text, size_t *n);
void free_strings(char **strings, size_t n);

/* Each runs one of its file's workloads, or answers false for a name that isn't one. */
bool run_numbers(const char *name, uint64_t reps, uint64_t *answer);
bool run_lists(const char *name, uint64_t reps, uint64_t *answer);
bool run_text(const char *name, uint64_t reps, uint64_t *answer);
