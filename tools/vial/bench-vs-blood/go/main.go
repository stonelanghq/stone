// The scoreboard's programs in Go, with nothing but its standard library. Each is the design the Vial
// program beside it uses, written the way Go is usually written, and must print the same number.
package main

import (
	"bufio"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"strconv"
	"strings"
)

const seed = 88172645463325252

// next is xorshift64*, so every language sees the same data.
func next(state *uint64) uint64 {
	*state ^= *state >> 12
	*state ^= *state << 25
	*state ^= *state >> 27
	return *state * 2685821657736338717
}

func randomWords(n int, shift uint) []uint64 {
	state := uint64(seed)
	words := make([]uint64, n)
	for i := range words {
		words[i] = next(&state) >> shift
	}
	return words
}

// linesText is n lines of up to max letters, with a space every eighth byte.
func linesText(n int, max uint64) string {
	state := uint64(seed)
	var text strings.Builder
	for range n {
		for i := range next(&state) % (max + 1) {
			if i&7 == 6 {
				text.WriteByte(' ')
			} else {
				text.WriteByte('a' + byte(i*7%26))
			}
		}
		text.WriteByte('\n')
	}
	return text.String()
}

// copyLines is each line of text as a string of its own.
func copyLines(text string) []string {
	var lines []string
	for line := range strings.Lines(text) {
		lines = append(lines, strings.Clone(line[:len(line)-1]))
	}
	return lines
}

func textDigest(text string) uint64 { return uint64(crc32.ChecksumIEEE([]byte(text))) }

// times runs kernel reps times and folds its answers together.
func times(reps uint64, kernel func() uint64) uint64 {
	var total uint64
	for range reps {
		total += kernel()
	}
	return total
}

// timesMade runs build reps times and folds the size of each result together. The last result goes
// through digest instead, so a wrong byte or item in it changes the answer.
func timesMade[T any](reps uint64, build func() T, size func(T) int, digest func(T) uint64) uint64 {
	var total uint64
	for round := range reps {
		made := build()
		if round+1 == reps {
			total += digest(made)
		} else {
			total += uint64(size(made))
		}
	}
	return total
}

func writeSmallPieces(n uint64) error {
	out := bufio.NewWriter(os.Stdout)
	for range n {
		out.WriteString("hello, ")
		out.WriteString("world\n")
	}
	return out.Flush()
}

func readFileLines(path string) (uint64, error) {
	file, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer file.Close()
	var bytes uint64
	for reader := bufio.NewReader(file); ; {
		line, err := reader.ReadString('\n')
		bytes += uint64(len(line))
		if err == io.EOF {
			return bytes, nil
		}
		if err != nil {
			return 0, err
		}
	}
}

func fail(code int, message any) {
	fmt.Fprintln(os.Stderr, "workloads:", message)
	os.Exit(code)
}

// Usage: workloads NAME REPS, or workloads read_lines FILE.
func main() {
	if len(os.Args) != 3 {
		fail(2, "usage: workloads NAME REPS")
	}
	name, argument := os.Args[1], os.Args[2]
	if name == "read_lines" {
		bytes, err := readFileLines(argument)
		if err != nil {
			fail(1, err)
		}
		fmt.Println(bytes)
		return
	}
	reps, err := strconv.ParseUint(argument, 10, 64)
	if err != nil {
		fail(2, err)
	}
	if name == "write_small_pieces" {
		if err := writeSmallPieces(reps); err != nil {
			fail(1, err)
		}
		return
	}
	for _, workloads := range []map[string]func(uint64) uint64{numbers, texts, lists} {
		if run, ok := workloads[name]; ok {
			fmt.Println(run(reps))
			return
		}
	}
	fail(2, "no workload called "+name)
}
