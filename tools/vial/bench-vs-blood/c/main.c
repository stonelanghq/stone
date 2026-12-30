/*
 * The scoreboard's programs in C, with nothing but libc. Each is the design the Vial program beside it
 * uses, written the way C is usually written, and must print the same number.
 */
#include "workloads.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

void *must_alloc(size_t size)
{
	void *p = malloc(size);

	if (!p) {
		perror("malloc");
		exit(1);
	}
	return p;
}

void *must_grow(void *old, size_t *cap, size_t item_size)
{
	size_t wanted = *cap ? *cap * 2 : 8;
	void *p = realloc(old, wanted * item_size);

	if (!p) {
		perror("realloc");
		exit(1);
	}
	*cap = wanted;
	return p;
}

void reserve(struct bytes *b, size_t extra)
{
	while (b->cap - b->len < extra)
		b->data = must_grow(b->data, &b->cap, 1);
}

void push_bytes(struct bytes *b, const char *data, size_t len)
{
	reserve(b, len);
	memcpy(b->data + b->len, data, len);
	b->len += len;
}

/* xorshift64*, so every language sees the same data. */
static uint64_t next(uint64_t *state)
{
	*state ^= *state >> 12;
	*state ^= *state << 25;
	*state ^= *state >> 27;
	return wrapping_mul(*state, 2685821657736338717u);
}

static const uint64_t SEED = 88172645463325252;

uint64_t *random_words(size_t n, unsigned shift)
{
	uint64_t state = SEED;
	uint64_t *words = must_alloc(n * sizeof(*words));

	for (size_t i = 0; i < n; i++)
		words[i] = next(&state) >> shift;
	return words;
}

/* `n` lines of up to `max` letters, with a space every eighth byte. */
struct bytes lines_text(size_t n, uint64_t max)
{
	uint64_t state = SEED;
	struct bytes text = {};

	for (size_t line = 0; line < n; line++) {
		uint64_t len = next(&state) % (max + 1);

		for (uint64_t i = 0; i < len; i++)
			push_byte(&text, (i & 7) == 6 ? ' ' : (char)('a' + i * 7 % 26));
		push_byte(&text, '\n');
	}
	return text;
}

/* The text's CRC-32. It runs once, on the last result, and a table keeps it a small part of the row. */
uint64_t text_digest(const char *data, size_t len)
{
	static uint32_t table[256];
	uint32_t crc = ~0u;

	if (!table[1]) {
		for (uint32_t byte = 0; byte < 256; byte++) {
			uint32_t entry = byte;

			for (int bit = 0; bit < 8; bit++)
				entry = entry & 1 ? entry >> 1 ^ 0xEDB88320 : entry >> 1;
			table[byte] = entry;
		}
	}
	for (size_t i = 0; i < len; i++)
		crc = crc >> 8 ^ table[(uint8_t)crc ^ (uint8_t)data[i]];
	return ~crc;
}

char **copy_lines(const struct bytes *text, size_t *n)
{
	char **lines = NULL;
	size_t len = 0, cap = 0;
	const char *at = text->data, *end = at + text->len;

	while (at < end) {
		const char *stop = memchr(at, '\n', end - at);

		if (len == cap)
			lines = must_grow(lines, &cap, sizeof(*lines));
		lines[len++] = strndup(at, stop - at);
		at = stop + 1;
	}
	*n = len;
	return lines;
}

void free_strings(char **strings, size_t n)
{
	for (size_t i = 0; i < n; i++)
		free(strings[i]);
	free(strings);
}

static void write_small_pieces(uint64_t n)
{
	for (uint64_t i = 0; i < n; i++) {
		fputs("hello, ", stdout);
		fputs("world\n", stdout);
	}
}

static bool read_file_lines(const char *path, uint64_t *bytes)
{
	FILE *file = fopen(path, "r");
	char *line = NULL;
	size_t cap = 0;
	ssize_t len;

	if (!file)
		return false;
	*bytes = 0;
	while ((len = getline(&line, &cap, file)) > 0)
		*bytes += len;
	free(line);
	fclose(file);
	return true;
}

/* Usage: workloads NAME REPS, or workloads read_lines FILE. */
int main(int argc, char **argv)
{
	uint64_t answer;

	if (argc != 3) {
		fputs("usage: workloads NAME REPS\n", stderr);
		return 2;
	}
	if (!strcmp(argv[1], "read_lines")) {
		if (!read_file_lines(argv[2], &answer)) {
			perror(argv[2]);
			return 1;
		}
	} else {
		uint64_t reps = strtoull(argv[2], NULL, 10);

		if (!strcmp(argv[1], "write_small_pieces")) {
			write_small_pieces(reps);
			return fflush(stdout) ? 1 : 0;
		}
		if (!run_numbers(argv[1], reps, &answer) && !run_text(argv[1], reps, &answer) &&
		    !run_lists(argv[1], reps, &answer)) {
			fprintf(stderr, "workloads: no workload called %s\n", argv[1]);
			return 2;
		}
	}
	printf("%" PRIu64 "\n", answer);
	return 0;
}
