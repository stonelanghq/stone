/* Searching, splitting, building, parsing and formatting text. */
#define _GNU_SOURCE
#include "workloads.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* A piece of someone else's text. */
struct view {
	const char *data;
	size_t len;
};

struct views {
	struct view *data;
	size_t len, cap;
};

static void push_view(struct views *views, const char *data, size_t len)
{
	if (views->len == views->cap)
		views->data = must_grow(views->data, &views->cap, sizeof(*views->data));
	views->data[views->len++] = (struct view){ data, len };
}

/* Joined first, so it also shows a text cut in the wrong place. */
static uint64_t pieces_digest(const struct views *views)
{
	struct bytes joined = {};
	uint64_t digest;

	for (size_t i = 0; i < views->len; i++) {
		if (i)
			push_byte(&joined, '|');
		push_bytes(&joined, views->data[i].data, views->data[i].len);
	}
	digest = text_digest(joined.data, joined.len);
	free(joined.data);
	return digest;
}

static uint64_t strings_digest(char **strings, size_t n)
{
	struct views views = {};
	uint64_t digest;

	for (size_t i = 0; i < n; i++)
		push_view(&views, strings[i], strlen(strings[i]));
	digest = pieces_digest(&views);
	free(views.data);
	return digest;
}

static bool is_space(char c) { return c == ' ' || c == '\n'; }

NOINLINE static uint64_t count_words(const struct bytes *text)
{
	uint64_t n = 0;
	bool inside = false;

	for (size_t i = 0; i < text->len; i++) {
		bool space = is_space(text->data[i]);

		if (!space && !inside)
			n++;
		inside = !space;
	}
	return n;
}

NOINLINE static uint64_t parse_sum(const struct bytes *text)
{
	uint64_t total = 0, current = 0;

	for (size_t i = 0; i < text->len; i++) {
		if (text->data[i] == '\n') {
			total += current;
			current = 0;
		} else {
			current = current * 10 + (uint64_t)(text->data[i] - '0');
		}
	}
	return total;
}

NOINLINE static uint64_t find_byte(const struct bytes *text)
{
	const char *found = memchr(text->data, '#', text->len);

	return found ? (uint64_t)(found - text->data) : text->len;
}

NOINLINE static uint64_t walk_lines(const struct bytes *text)
{
	const char *at = text->data, *end = at + text->len;
	uint64_t n = 0;

	while (at < end) {
		at = (const char *)memchr(at, '\n', end - at) + 1;
		n++;
	}
	return n;
}

NOINLINE static uint64_t count_byte(const struct bytes *text, char byte)
{
	uint64_t n = 0;

	for (size_t i = 0; i < text->len; i++)
		n += text->data[i] == byte;
	return n;
}

NOINLINE static struct views split_lines(const struct bytes *text)
{
	const char *at = text->data, *end = at + text->len;
	struct views lines = {};

	while (at < end) {
		const char *stop = memchr(at, '\n', end - at);

		push_view(&lines, at, stop - at);
		at = stop + 1;
	}
	return lines;
}

NOINLINE static struct views split_words(const struct bytes *text)
{
	const char *at = text->data, *end = at + text->len;
	struct views words = {};

	for (;;) {
		const char *start;

		while (at < end && is_space(*at))
			at++;
		if (at == end)
			return words;
		start = at;
		while (at < end && !is_space(*at))
			at++;
		push_view(&words, start, at - start);
	}
}

/* The bytes in the character at `s`, whose lead byte isn't ASCII, or 0 when it isn't UTF-8. */
static size_t character_len(const uint8_t *s, size_t left)
{
	uint8_t low = 0x80, high = 0xBF;
	size_t len;

	if (s[0] >= 0xC2 && s[0] <= 0xDF)
		len = 2;
	else if ((s[0] & 0xF0) == 0xE0)
		len = 3;
	else if (s[0] >= 0xF0 && s[0] <= 0xF4)
		len = 4;
	else
		return 0;
	if (len > left)
		return 0;
	/* Overlong spellings, surrogates and anything past U+10FFFF show in the second byte. */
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
	for (size_t i = 2; i < len; i++)
		if ((s[i] & 0xC0) != 0x80)
			return 0;
	return len;
}

NOINLINE static bool is_utf8(const struct bytes *text)
{
	const uint8_t *s = (const uint8_t *)text->data;
	size_t at = 0;

	while (at < text->len) {
		uint64_t eight;
		size_t len;

		if (text->len - at >= 8) {
			memcpy(&eight, s + at, 8);
			if (!(eight & 0x8080808080808080)) {
				at += 8;
				continue;
			}
		}
		if (s[at] < 0x80) {
			at++;
			continue;
		}
		len = character_len(s + at, text->len - at);
		if (!len)
			return false;
		at += len;
	}
	return true;
}

/* Reads the character at `*at` of valid UTF-8 and moves past it. */
static uint32_t next_character(const uint8_t *s, size_t *at)
{
	const uint8_t *c = s + *at;

	if (c[0] < 0x80) {
		*at += 1;
		return c[0];
	}
	if (c[0] < 0xE0) {
		*at += 2;
		return (c[0] & 0x1Fu) << 6 | (c[1] & 0x3Fu);
	}
	if (c[0] < 0xF0) {
		*at += 3;
		return (c[0] & 0x0Fu) << 12 | (c[1] & 0x3Fu) << 6 | (c[2] & 0x3Fu);
	}
	*at += 4;
	return (c[0] & 0x07u) << 18 | (c[1] & 0x3Fu) << 12 | (c[2] & 0x3Fu) << 6 | (c[3] & 0x3Fu);
}

NOINLINE static uint64_t sum_characters(const struct bytes *text)
{
	uint64_t total = 0;

	for (size_t at = 0; at < text->len;)
		total += next_character((const uint8_t *)text->data, &at);
	return total;
}

NOINLINE static struct bytes replace(const struct bytes *text, const char *from, const char *to)
{
	const char *at = text->data, *end = at + text->len, *found;
	size_t from_len = strlen(from), to_len = strlen(to);
	struct bytes made = {};

	while ((found = memmem(at, end - at, from, from_len))) {
		push_bytes(&made, at, found - at);
		push_bytes(&made, to, to_len);
		at = found + from_len;
	}
	push_bytes(&made, at, end - at);
	return made;
}

NOINLINE static uint64_t count_text(const struct bytes *text, const char *wanted)
{
	const char *at = text->data, *end = at + text->len;
	size_t len = strlen(wanted);
	uint64_t n = 0;

	while ((at = memmem(at, end - at, wanted, len))) {
		at += len;
		n++;
	}
	return n;
}

/* The longest line any of the formatting workloads print. */
enum { LINE_MAX_LEN = 64 };

NOINLINE static void put_numbers(const uint64_t *numbers, size_t n, struct bytes *out)
{
	out->len = 0;
	for (size_t i = 0; i < n; i++) {
		reserve(out, LINE_MAX_LEN);
		out->len += sprintf(out->data + out->len, "%" PRIu64 "\n", numbers[i]);
	}
}

/* Expects a NUL after the last line. */
NOINLINE static uint64_t read_numbers(const struct bytes *text)
{
	const char *at = text->data, *end = at + text->len;
	uint64_t total = 0;

	while (at < end) {
		char *stop;

		total ^= strtoull(at, &stop, 10);
		at = stop + 1;
	}
	return total;
}

/* The shortest spelling that reads back as `value`, with the .0 of a whole number. */
static int print_float(char *out, double value)
{
	int len = 0;

	for (int digits = 15; digits <= 17; digits++) {
		len = sprintf(out, "%.*g", digits, value);
		if (strtod(out, NULL) == value)
			break;
	}
	if (!strchr(out, '.'))
		len = stpcpy(out + len, ".0") - out;
	return len;
}

NOINLINE static struct bytes show_floats(const uint64_t *numbers, size_t n)
{
	struct bytes out = {};

	for (size_t i = 0; i < n; i++) {
		reserve(&out, LINE_MAX_LEN);
		out.len += print_float(out.data + out.len, (double)numbers[i] / 1021.0);
		push_byte(&out, '\n');
	}
	return out;
}

NOINLINE static uint64_t push_formatted(uint64_t n)
{
	struct bytes s = {};
	uint64_t digest;

	for (uint64_t i = 0; i < n; i++) {
		reserve(&s, LINE_MAX_LEN);
		s.len += sprintf(s.data + s.len, "key %" PRIu64, i);
		if (s.len > 60000)
			s.len = 0;
	}
	digest = text_digest(s.data, s.len);
	free(s.data);
	return digest;
}

NOINLINE static uint64_t push_formatted_two(uint64_t n)
{
	struct bytes s = {};
	uint64_t digest;

	for (uint64_t i = 0; i < n; i++) {
		reserve(&s, LINE_MAX_LEN);
		s.len += sprintf(s.data + s.len, "key %" PRIu64 ", value %" PRIu64 "; ", i, i + 1);
		if (s.len > 60000)
			s.len = 0;
	}
	digest = text_digest(s.data, s.len);
	free(s.data);
	return digest;
}

NOINLINE static uint64_t short_strs_by_byte(uint64_t n)
{
	uint64_t total = 0;

	for (uint64_t round = 0; round < n; round++) {
		struct bytes s = {};

		for (int i = 0; i < 16; i++)
			push_byte(&s, 'a' + i);
		opaque(s.data);
		total += (uint64_t)s.data[round % 16];
		free(s.data);
	}
	return total;
}

NOINLINE static struct bytes long_str_by_byte(size_t n)
{
	struct bytes s = {};

	for (size_t i = 0; i < n; i++)
		push_byte(&s, 'a' + i % 26);
	return s;
}

NOINLINE static uint64_t count_equal(char *const *a, char *const *b, size_t n)
{
	uint64_t equal = 0;

	for (size_t i = 0; i < n; i++)
		equal += !strcmp(a[i], b[i]);
	return equal;
}

NOINLINE static uint64_t count_less(char *const *a, char *const *b, size_t n)
{
	uint64_t less = 0;

	for (size_t i = 0; i < n; i++)
		less += strcmp(a[i], b[i]) < 0;
	return less;
}

NOINLINE static char **clone_strings(char *const *strings, size_t n)
{
	char **copy = must_alloc(n * sizeof(*copy));

	for (size_t i = 0; i < n; i++)
		copy[i] = strdup(strings[i]);
	return copy;
}

/* libc has no map, so C programs bring their own: open addressing, at most half full. */
struct tally {
	struct count {
		const char *word;
		uint64_t n;
	} *slots;
	size_t len, cap;
};

/* FNV-1a. */
WRAPS static uint64_t hash_word(const char *word)
{
	uint64_t hash = 14695981039346656037u;

	for (; *word; word++)
		hash = (hash ^ (uint8_t)*word) * 1099511628211u;
	return hash;
}

static struct count *tally_slot(const struct tally *tally, const char *word)
{
	size_t i = hash_word(word) & (tally->cap - 1);

	while (tally->slots[i].word && strcmp(tally->slots[i].word, word))
		i = (i + 1) & (tally->cap - 1);
	return &tally->slots[i];
}

static void tally_grow(struct tally *tally)
{
	struct tally old = *tally;

	tally->cap = old.cap ? old.cap * 2 : 16;
	tally->slots = calloc(tally->cap, sizeof(*tally->slots));
	for (size_t i = 0; i < old.cap; i++)
		if (old.slots[i].word)
			*tally_slot(tally, old.slots[i].word) = old.slots[i];
	free(old.slots);
}

NOINLINE static uint64_t tally_words(char *const *words, size_t n)
{
	struct tally tally = {};
	uint64_t distinct;

	for (size_t i = 0; i < n; i++) {
		struct count *slot;

		if (tally.len * 2 >= tally.cap)
			tally_grow(&tally);
		slot = tally_slot(&tally, words[i]);
		if (!slot->word) {
			slot->word = words[i];
			tally.len++;
		}
		slot->n++;
	}
	distinct = tally.len;
	free(opaque(tally.slots) ? tally.slots : NULL);
	return distinct;
}

static struct bytes number_text(unsigned shift)
{
	uint64_t *numbers = random_words(100000, shift);
	struct bytes out = {};

	put_numbers(numbers, 100000, &out);
	free(numbers);
	return out;
}

/* Runs `answer`, which reads `text`, `reps` times and adds up what it says; frees `text`. */
#define TIMES(reps, text, answer)                       \
	({                                              \
		uint64_t total_ = 0;                    \
		for (uint64_t i_ = 0; i_ < (reps); i_++) { \
			opaque((text)->data);           \
			total_ = wrapping_add(total_, answer); \
		}                                       \
		free((text)->data);                     \
		total_;                                 \
	})

static uint64_t run_views(struct bytes text, uint64_t reps, struct views (*split)(const struct bytes *text))
{
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		struct views views = split(&text);

		total += round == reps ? pieces_digest(&views) : views.len;
		free(views.data);
	}
	free(text.data);
	return total;
}

static uint64_t run_replace(struct bytes text, uint64_t reps, const char *from, const char *to)
{
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		struct bytes made = replace(&text, from, to);

		total += round == reps ? text_digest(made.data, made.len) : made.len;
		free(made.data);
	}
	free(text.data);
	return total;
}

static uint64_t run_copy_lines(struct bytes text, uint64_t reps)
{
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		size_t n;
		char **lines = copy_lines(&text, &n);

		total += round == reps ? strings_digest(lines, n) : n;
		free_strings(lines, n);
	}
	free(text.data);
	return total;
}

static uint64_t run_format_ints(unsigned shift, uint64_t reps)
{
	uint64_t *numbers = random_words(100000, shift), digest;
	struct bytes out = {};

	for (uint64_t i = 0; i < reps; i++)
		put_numbers(numbers, 100000, &out);
	digest = text_digest(out.data, out.len);
	free(out.data);
	free(numbers);
	return digest;
}

static uint64_t run_parse_ints(unsigned shift, uint64_t reps)
{
	struct bytes text = number_text(shift);
	uint64_t total = 0;

	push_byte(&text, '\0');
	text.len--;
	for (uint64_t i = 0; i < reps; i++) {
		opaque(text.data);
		total ^= read_numbers(&text);
	}
	free(text.data);
	return total;
}

static uint64_t run_format_floats(uint64_t reps)
{
	uint64_t *numbers = random_words(100000, 30), total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		struct bytes made = show_floats(numbers, 100000);

		total += round == reps ? text_digest(made.data, made.len) : made.len;
		free(made.data);
	}
	free(numbers);
	return total;
}

static uint64_t run_str_byte_loop(struct bytes text, uint64_t reps)
{
	uint64_t total = 0;

	for (uint64_t round = 0; round < reps; round++)
		total += count_byte(&text, 'a' + round % 26);
	free(text.data);
	return total;
}

static uint64_t run_long_str(uint64_t reps)
{
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		size_t n = 100000;
		struct bytes made;

		__asm__ volatile("" : "+r"(n));
		made = long_str_by_byte(n);
		total += round == reps ? text_digest(made.data, made.len) : made.len;
		free(made.data);
	}
	return total;
}

static uint64_t run_compare(uint64_t reps, bool order)
{
	struct bytes text = lines_text(20000, 40);
	size_t n;
	char **a = copy_lines(&text, &n), **b = clone_strings(a, n);
	uint64_t total = 0;

	for (size_t i = 0; order && i < n / 2; i++) {
		char *was = b[i];

		b[i] = b[n - 1 - i];
		b[n - 1 - i] = was;
	}
	for (uint64_t i = 0; i < reps; i++)
		total += order ? count_less(opaque(a), b, n) : count_equal(opaque(a), b, n);
	free_strings(a, n);
	free_strings(b, n);
	free(text.data);
	return total;
}

static uint64_t run_clone(uint64_t reps)
{
	struct bytes text = lines_text(20000, 40);
	size_t n;
	char **strings = copy_lines(&text, &n);
	uint64_t total = 0;

	for (uint64_t round = 1; round <= reps; round++) {
		char **copy = clone_strings(strings, n);

		total += round == reps ? strings_digest(copy, n) : n;
		free_strings(copy, n);
	}
	free_strings(strings, n);
	free(text.data);
	return total;
}

static uint64_t run_tally(uint64_t reps)
{
	struct bytes text = lines_text(50000, 16);
	size_t n;
	char **words = copy_lines(&text, &n);
	uint64_t total = 0;

	for (uint64_t i = 0; i < reps; i++)
		total += tally_words(opaque(words), n);
	free_strings(words, n);
	free(text.data);
	return total;
}

/* The workloads that only read a text. */
static bool run_scans(const char *name, uint64_t reps, uint64_t *answer)
{
	struct bytes text;

	if (!strcmp(name, "parse_digits")) {
		text = number_text(20);
		*answer = TIMES(reps, &text, parse_sum(&text));
		return true;
	}
	if (!strcmp(name, "find_byte")) {
		text = (struct bytes){ must_alloc(1000000), 1000000, 1000000 };
		memset(text.data, 'x', text.len);
		*answer = TIMES(reps, &text, find_byte(&text));
		return true;
	}
	if (!strcmp(name, "walk_short_lines")) {
		text = lines_text(50000, 12);
		*answer = TIMES(reps, &text, walk_lines(&text));
		return true;
	}
	text = lines_text(20000, 80);
	if (!strcmp(name, "count_words"))
		*answer = TIMES(reps, &text, count_words(&text));
	else if (!strcmp(name, "walk_lines"))
		*answer = TIMES(reps, &text, walk_lines(&text));
	else if (!strcmp(name, "count_byte"))
		*answer = TIMES(reps, &text, count_byte(&text, '\n'));
	else if (!strcmp(name, "check_utf8"))
		*answer = TIMES(reps, &text, is_utf8(&text));
	else if (!strcmp(name, "decode_chars"))
		*answer = TIMES(reps, &text, sum_characters(&text));
	else if (!strcmp(name, "find_text"))
		*answer = TIMES(reps, &text, count_text(&text, "fmt h"));
	else if (!strcmp(name, "str_byte_loop"))
		*answer = run_str_byte_loop(text, reps);
	else if (!strcmp(name, "split_lines"))
		*answer = run_views(text, reps, split_lines);
	else if (!strcmp(name, "split_words"))
		*answer = run_views(text, reps, split_words);
	else if (!strcmp(name, "copy_lines"))
		*answer = run_copy_lines(text, reps);
	else if (!strcmp(name, "replace"))
		*answer = run_replace(text, reps, " ", "--");
	else if (!strcmp(name, "replace_text"))
		*answer = run_replace(text, reps, "ho", "HOLD");
	else {
		free(text.data);
		return false;
	}
	return true;
}

bool run_text(const char *name, uint64_t reps, uint64_t *answer)
{
	if (!strcmp(name, "format_small_ints"))
		*answer = run_format_ints(50, reps);
	else if (!strcmp(name, "format_large_ints"))
		*answer = run_format_ints(4, reps);
	else if (!strcmp(name, "parse_small_ints"))
		*answer = run_parse_ints(50, reps);
	else if (!strcmp(name, "parse_large_ints"))
		*answer = run_parse_ints(4, reps);
	else if (!strcmp(name, "format_floats"))
		*answer = run_format_floats(reps);
	else if (!strcmp(name, "push_formatted"))
		*answer = push_formatted(reps);
	else if (!strcmp(name, "push_formatted_two"))
		*answer = push_formatted_two(reps);
	else if (!strcmp(name, "short_strs_by_byte"))
		*answer = short_strs_by_byte(reps);
	else if (!strcmp(name, "long_str_by_byte"))
		*answer = run_long_str(reps);
	else if (!strcmp(name, "compare_eq"))
		*answer = run_compare(reps, false);
	else if (!strcmp(name, "compare_order"))
		*answer = run_compare(reps, true);
	else if (!strcmp(name, "clone_strs"))
		*answer = run_clone(reps);
	else if (!strcmp(name, "tally_words"))
		*answer = run_tally(reps);
	else
		return run_scans(name, reps, answer);
	return true;
}
