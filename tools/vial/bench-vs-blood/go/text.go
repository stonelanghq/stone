package main

import (
	"bytes"
	"fmt"
	"hash/crc32"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Searching, splitting, building, parsing and formatting text, and hashing bytes.

// piecesDigest joins the pieces first, so it also shows a text cut in the wrong place.
func piecesDigest(pieces []string) uint64 { return textDigest(strings.Join(pieces, "|")) }

func pieceCount(pieces []string) int { return len(pieces) }

func textLen(text string) int { return len(text) }

//go:noinline
func countWords(text string) uint64 {
	var n uint64
	inside := false
	for i := range len(text) {
		space := text[i] == ' ' || text[i] == '\n'
		if !space && !inside {
			n++
		}
		inside = !space
	}
	return n
}

//go:noinline
func parseSum(text []byte) uint64 {
	var total, current uint64
	for _, b := range text {
		if b == '\n' {
			total += current
			current = 0
		} else {
			current = current*10 + uint64(b-'0')
		}
	}
	return total
}

//go:noinline
func findByte(text []byte) uint64 {
	if at := bytes.IndexByte(text, '#'); at >= 0 {
		return uint64(at)
	}
	return uint64(len(text))
}

//go:noinline
func walkLines(text string) uint64 {
	var n uint64
	for {
		end := strings.IndexByte(text, '\n')
		if end < 0 {
			return n
		}
		text = text[end+1:]
		n++
	}
}

//go:noinline
func countByte(text string, letter byte) uint64 {
	var n uint64
	for i := range len(text) {
		if text[i] == letter {
			n++
		}
	}
	return n
}

//go:noinline
func splitLines(text string) []string { return strings.Split(strings.TrimSuffix(text, "\n"), "\n") }

//go:noinline
func sumCharacters(text string) uint64 {
	var total uint64
	for _, c := range text {
		total += uint64(c)
	}
	return total
}

//go:noinline
func putNumbers(numbers []uint64, out []byte) []byte {
	out = out[:0]
	for _, n := range numbers {
		out = strconv.AppendUint(out, n, 10)
		out = append(out, '\n')
	}
	return out
}

//go:noinline
func readNumbers(text string) (uint64, error) {
	var total uint64
	for line := range strings.Lines(text) {
		n, err := strconv.ParseUint(line[:len(line)-1], 10, 64)
		if err != nil {
			return 0, err
		}
		total ^= n
	}
	return total, nil
}

//go:noinline
func showFloats(numbers []uint64) string {
	var out []byte
	for _, n := range numbers {
		start := len(out)
		out = strconv.AppendFloat(out, float64(n)/1021, 'f', -1, 64)
		if bytes.IndexByte(out[start:], '.') < 0 {
			out = append(out, ".0"...)
		}
		out = append(out, '\n')
	}
	return string(out)
}

//go:noinline
func pushFormatted(n uint64) uint64 {
	var s []byte
	for i := range n {
		s = fmt.Appendf(s, "key %d", i)
		if len(s) > 60_000 {
			s = s[:0]
		}
	}
	return uint64(crc32.ChecksumIEEE(s))
}

//go:noinline
func pushFormattedTwo(n uint64) uint64 {
	var s []byte
	for i := range n {
		s = fmt.Appendf(s, "key %d, value %d; ", i, i+1)
		if len(s) > 60_000 {
			s = s[:0]
		}
	}
	return uint64(crc32.ChecksumIEEE(s))
}

//go:noinline
func shortStrsByByte(n uint64) uint64 {
	var total uint64
	for round := range n {
		var s strings.Builder
		for i := range 16 {
			s.WriteByte('a' + byte(i))
		}
		total += uint64(s.String()[round%16])
	}
	return total
}

//go:noinline
func longStrByByte(n int) string {
	var s strings.Builder
	for i := range n {
		s.WriteByte('a' + byte(i%26))
	}
	return s.String()
}

//go:noinline
func countEqual(a, b []string) uint64 {
	var n uint64
	for i := range a {
		if a[i] == b[i] {
			n++
		}
	}
	return n
}

//go:noinline
func countLess(a, b []string) uint64 {
	var n uint64
	for i := range a {
		if a[i] < b[i] {
			n++
		}
	}
	return n
}

// cloneStrings copies the letters too: Go's strings share them otherwise.
//
//go:noinline
func cloneStrings(all []string) []string {
	made := make([]string, len(all))
	for i, s := range all {
		made[i] = strings.Clone(s)
	}
	return made
}

//go:noinline
func tallyWords(words []string) uint64 {
	counts := map[string]uint64{}
	for _, word := range words {
		counts[word]++
	}
	return uint64(len(counts))
}

func numberText(shift uint) []byte { return putNumbers(randomWords(100_000, shift), nil) }

// overText is a workload that reads a text of 20,000 lines.
func overText(kernel func(text string) uint64) func(uint64) uint64 {
	return func(reps uint64) uint64 {
		text := linesText(20_000, 80)
		return times(reps, func() uint64 { return kernel(text) })
	}
}

// piecesOf is a workload that cuts up the same text.
func piecesOf(cut func(text string) []string) func(uint64) uint64 {
	return func(reps uint64) uint64 {
		text := linesText(20_000, 80)
		return timesMade(reps, func() []string { return cut(text) }, pieceCount, piecesDigest)
	}
}

func replaced(from, to string) func(uint64) uint64 {
	return func(reps uint64) uint64 {
		text := linesText(20_000, 80)
		return timesMade(reps, func() string { return strings.ReplaceAll(text, from, to) }, textLen, textDigest)
	}
}

func formatted(shift uint) func(uint64) uint64 {
	return func(reps uint64) uint64 {
		numbers := randomWords(100_000, shift)
		var out []byte
		for range reps {
			out = putNumbers(numbers, out)
		}
		return uint64(crc32.ChecksumIEEE(out))
	}
}

func parsed(shift uint) func(uint64) uint64 {
	return func(reps uint64) uint64 {
		text := string(numberText(shift))
		var total uint64
		for range reps {
			sum, err := readNumbers(text)
			if err != nil {
				fail(1, err)
			}
			total ^= sum
		}
		return total
	}
}

var texts = map[string]func(uint64) uint64{
	"count_words": overText(countWords),
	"parse_digits": func(reps uint64) uint64 {
		text := numberText(20)
		return times(reps, func() uint64 { return parseSum(text) })
	},
	"find_byte": func(reps uint64) uint64 {
		text := bytes.Repeat([]byte{'x'}, 1_000_000)
		return times(reps, func() uint64 { return findByte(text) })
	},
	"walk_lines": overText(walkLines),
	"walk_short_lines": func(reps uint64) uint64 {
		text := linesText(50_000, 12)
		return times(reps, func() uint64 { return walkLines(text) })
	},
	"count_byte":  overText(func(text string) uint64 { return uint64(strings.Count(text, "\n")) }),
	"split_lines": piecesOf(splitLines),
	"split_words": piecesOf(strings.Fields),
	"copy_lines":  piecesOf(copyLines),
	"check_utf8": overText(func(text string) uint64 {
		if utf8.ValidString(text) {
			return 1
		}
		return 0
	}),
	"decode_chars": overText(sumCharacters),
	"str_byte_loop": func(reps uint64) uint64 {
		text := linesText(20_000, 80)
		var total uint64
		for round := range reps {
			total += countByte(text, 'a'+byte(round%26))
		}
		return total
	},
	"replace":           replaced(" ", "--"),
	"find_text":         overText(func(text string) uint64 { return uint64(strings.Count(text, "fmt h")) }),
	"replace_text":      replaced("ho", "HOLD"),
	"format_small_ints": formatted(50),
	"format_large_ints": formatted(4),
	"parse_small_ints":  parsed(50),
	"parse_large_ints":  parsed(4),
	"format_floats": func(reps uint64) uint64 {
		numbers := randomWords(100_000, 30)
		return timesMade(reps, func() string { return showFloats(numbers) }, textLen, textDigest)
	},
	"push_formatted":     pushFormatted,
	"push_formatted_two": pushFormattedTwo,
	"short_strs_by_byte": shortStrsByByte,
	"long_str_by_byte": func(reps uint64) uint64 {
		return timesMade(reps, func() string { return longStrByByte(100_000) }, textLen, textDigest)
	},
	"compare_eq": func(reps uint64) uint64 {
		a := copyLines(linesText(20_000, 40))
		b := cloneStrings(a)
		return times(reps, func() uint64 { return countEqual(a, b) })
	},
	"compare_order": func(reps uint64) uint64 {
		a := copyLines(linesText(20_000, 40))
		b := cloneStrings(a)
		slices.Reverse(b)
		return times(reps, func() uint64 { return countLess(a, b) })
	},
	"clone_strs": func(reps uint64) uint64 {
		all := copyLines(linesText(20_000, 40))
		return timesMade(reps, func() []string { return cloneStrings(all) }, pieceCount, piecesDigest)
	},
	"tally_words": func(reps uint64) uint64 {
		words := copyLines(linesText(50_000, 16))
		return times(reps, func() uint64 { return tallyWords(words) })
	},
	"crc32": func(reps uint64) uint64 {
		text := bytes.Repeat([]byte{'x'}, 1_000_000)
		return times(reps, func() uint64 { return uint64(crc32.ChecksumIEEE(text)) })
	},
}
