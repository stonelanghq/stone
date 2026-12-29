package main

import (
	"cmp"
	"math"
	"slices"
)

// Collections, sorting, closures, and structs and interfaces passed around by ordinary code.

//go:noinline
func pushBytes(n int) uint64 {
	var bytes []byte
	for i := range n {
		bytes = append(bytes, byte(i&127))
	}
	return uint64(len(bytes)) + uint64(bytes[n/2])
}

//go:noinline
func mapFill(keys []uint64) map[uint64]uint64 {
	m := map[uint64]uint64{}
	for _, key := range keys {
		m[key] = key
	}
	return m
}

//go:noinline
func mapRead(m map[uint64]uint64, keys []uint64) uint64 {
	var total uint64
	for _, key := range keys {
		if value, ok := m[key]; ok {
			total ^= value
		}
	}
	return total
}

type wide struct {
	id uint64
	xs [15]uint64
}

func newWide(id uint64) wide {
	w := wide{id: id}
	for i := range w.xs {
		w.xs[i] = id
	}
	return w
}

func wides(n uint64) []wide {
	all := make([]wide, n)
	for i := range all {
		all[i] = newWide(uint64(i))
	}
	return all
}

type (
	empty struct{}
	box16 struct{ w wide }
	dot   struct{ x, y uint64 }
)

type account struct {
	name       string
	hits, last uint64
}

type body struct {
	p, v [3]float64
	m    float64
}

//go:noinline
func matchPayload(shapes []any) uint64 {
	var total uint64
	for _, shape := range shapes {
		switch s := shape.(type) {
		case empty:
		case *box16:
			total += s.w.id
		case dot:
			total += s.x + s.y
		}
	}
	return total
}

//go:noinline
func sumWide(wides []wide) uint64 {
	var total uint64
	for i := range wides {
		total += wides[i].id + wides[i].xs[3]
	}
	return total
}

//go:noinline
func findWide(wides []wide, id uint64) (wide, bool) {
	for i := range wides {
		if wides[i].id == id {
			return wides[i], true
		}
	}
	return wide{}, false
}

//go:noinline
func touch(accounts []account, ids []uint64) {
	for _, i := range ids {
		accounts[i].hits++
		accounts[i].last = i
	}
}

//go:noinline
func histogram(bytes []byte) uint64 {
	var counts [256]uint64
	for _, b := range bytes {
		counts[b]++
	}
	var total uint64
	for i, count := range counts {
		total ^= count * uint64(i)
	}
	return total
}

// The float64 conversions stop Go from fusing a multiplication and an addition, which rounds differently.
//
//go:noinline
func step(bodies []body, dt float64) {
	for i := range bodies {
		a := &bodies[i]
		for j := i + 1; j < len(bodies); j++ {
			b := &bodies[j]
			d := [3]float64{a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]}
			r := float64(d[0]*d[0]) + float64(d[1]*d[1]) + float64(d[2]*d[2])
			mag := dt / float64(r*math.Sqrt(r))
			for k := range d {
				a.v[k] -= float64(d[k] * b.m * mag)
				b.v[k] += float64(d[k] * a.m * mag)
			}
		}
	}
	for i := range bodies {
		for k := range bodies[i].p {
			bodies[i].p[k] += float64(dt * bodies[i].v[k])
		}
	}
}

// badDigit is where the first byte that isn't a digit was.
type badDigit struct{ at int }

func (badDigit) Error() string { return "not a digit" }

//go:noinline
func digit(b byte, at int) (uint64, error) {
	if b < '0' || b > '9' {
		return 0, badDigit{at}
	}
	return uint64(b - '0'), nil
}

//go:noinline
func failingCalls(digits []byte) (uint64, error) {
	var total uint64
	for i, b := range digits {
		value, err := digit(b, i)
		if err != nil {
			return 0, err
		}
		total += value
	}
	return total, nil
}

//go:noinline
func triples(xs []uint64) []uint64 {
	made := make([]uint64, len(xs))
	for i, x := range xs {
		made[i] = x * 3
	}
	return made
}

//go:noinline
func apply(xs []uint64, f func(uint64) uint64) uint64 {
	var total uint64
	for _, x := range xs {
		total ^= f(x)
	}
	return total
}

//go:noinline
func stackOps(n uint64) uint64 {
	var stack []uint64
	var total uint64
	for i := range n {
		stack = append(stack, i)
		stack = append(stack, i+1)
		for range 2 {
			total += stack[len(stack)-1]
			stack = stack[:len(stack)-1]
		}
	}
	return total
}

// queue is a ring whose length is a power of two: Go's standard library has no deque.
type queue struct {
	data      []uint64
	head, len int
}

func (q *queue) push(x uint64) {
	if q.len == len(q.data) {
		grown := make([]uint64, max(8, 2*q.len))
		n := copy(grown, q.data[q.head:])
		copy(grown[n:], q.data[:q.head])
		q.data, q.head = grown, 0
	}
	q.data[(q.head+q.len)&(len(q.data)-1)] = x
	q.len++
}

func (q *queue) pop() (uint64, bool) {
	if q.len == 0 {
		return 0, false
	}
	x := q.data[q.head]
	q.head = (q.head + 1) & (len(q.data) - 1)
	q.len--
	return x, true
}

//go:noinline
func queueOps(n uint64) uint64 {
	var q queue
	var total uint64
	for i := range uint64(64) {
		q.push(i)
	}
	for i := range n {
		if x, ok := q.pop(); ok {
			total += x
		}
		q.push(i)
	}
	return total
}

type row struct{ key, a, b uint64 }

func rows(n int) []row {
	rows := make([]row, n)
	for i, word := range randomWords(n, 1) {
		rows[i] = row{word, word, 1}
	}
	return rows
}

func sorted(n int) []uint64 {
	xs := randomWords(n, 1)
	slices.Sort(xs)
	return xs
}

// nearlySorted is n words in order but for one in a hundred.
func nearlySorted(n int) []uint64 {
	xs := sorted(n)
	for i := range n / 100 {
		at := i * 100
		other := int(xs[at]>>3) % n
		xs[at], xs[other] = xs[other], xs[at]
	}
	return xs
}

func reversed(n int) []uint64 {
	xs := sorted(n)
	slices.Reverse(xs)
	return xs
}

// sortCopies sorts a fresh copy of xs reps times. It reads the middle item of each result and all of
// the last, so an item out of place changes the answer.
func sortCopies[T any](xs []T, reps uint64, clone, sort func([]T) []T, bits func(T) uint64) uint64 {
	var total uint64
	for round := range reps {
		copied := sort(clone(xs))
		total += bits(copied[len(copied)/2])
		if round+1 == reps {
			for _, item := range copied {
				total = total*31 + bits(item)
			}
		}
	}
	return total
}

func converted[T uint8 | uint32 | float64](words []uint64) []T {
	made := make([]T, len(words))
	for i, word := range words {
		made[i] = T(word)
	}
	return made
}

func sortNumbers[T uint32 | uint64 | float64](xs []T, reps uint64) uint64 {
	sort := func(xs []T) []T { slices.Sort(xs); return xs }
	return sortCopies(xs, reps, slices.Clone[[]T], sort, func(x T) uint64 { return uint64(x) })
}

func sortRows(n int, reps uint64, sort func([]row, func(a, b row) int)) uint64 {
	byKey := func(rows []row) []row {
		sort(rows, func(a, b row) int { return cmp.Compare(a.key, b.key) })
		return rows
	}
	return sortCopies(rows(n), reps, slices.Clone[[]row], byKey, func(r row) uint64 { return r.a })
}

func stable(rows []row, compare func(a, b row) int)   { slices.SortStableFunc(rows, compare) }
func unstable(rows []row, compare func(a, b row) int) { slices.SortFunc(rows, compare) }

var lists = map[string]func(uint64) uint64{
	"push_bytes":       func(reps uint64) uint64 { return times(reps, func() uint64 { return pushBytes(1_000_000) }) },
	"push_byte_buffer": func(reps uint64) uint64 { return times(reps, func() uint64 { return pushBytes(1_000_000) }) },
	"comprehension_16": func(reps uint64) uint64 {
		xs := randomWords(16, 20)
		return times(reps, func() uint64 { return triples(xs)[7] })
	},
	"comprehension_10000": func(reps uint64) uint64 {
		xs := randomWords(10_000, 20)
		return times(reps, func() uint64 { return triples(xs)[77] })
	},
	"closure": func(reps uint64) uint64 {
		xs := randomWords(10_000, 20)
		return times(reps, func() uint64 { return apply(xs, func(x uint64) uint64 { return x*reps ^ 5 }) })
	},
	"stack": stackOps,
	"deque": queueOps,
	"map_insert": func(reps uint64) uint64 {
		keys := randomWords(100_000, 20)
		return times(reps, func() uint64 { return uint64(len(mapFill(keys))) })
	},
	"map_read": func(reps uint64) uint64 {
		keys := randomWords(100_000, 20)
		m := mapFill(keys)
		return times(reps, func() uint64 { return mapRead(m, keys) })
	},
	"match_payload": func(reps uint64) uint64 {
		var shapes []any
		for i := range uint64(1000) {
			shapes = append(shapes, empty{}, &box16{newWide(i)}, dot{i, i})
		}
		return times(reps, func() uint64 { return matchPayload(shapes) })
	},
	"loop_wide_structs": func(reps uint64) uint64 {
		all := wides(500)
		return times(reps, func() uint64 { return sumWide(all) })
	},
	"return_wide_option": func(reps uint64) uint64 {
		all := wides(8)
		var total uint64
		for i := range reps {
			if found, ok := findWide(all, i&7); ok {
				total += found.xs[2]
			}
		}
		return total
	},
	"update_fields": func(reps uint64) uint64 {
		accounts := make([]account, 4096)
		for i := range accounts {
			accounts[i] = account{"someone", 0, uint64(i)}
		}
		ids := randomWords(10_000, 52)
		for range reps {
			touch(accounts, ids)
		}
		return accounts[7].hits
	},
	"histogram": func(reps uint64) uint64 {
		bytes := converted[uint8](randomWords(100_000, 56))
		return times(reps, func() uint64 { return histogram(bytes) })
	},
	"nbody": func(reps uint64) uint64 {
		bodies := make([]body, 5)
		for i := range bodies {
			bodies[i] = body{[3]float64{float64(i), 1.5 * float64(i), 0.5}, [3]float64{0, 0.1, 0.2}, 1}
		}
		for range reps {
			step(bodies, 0.001)
		}
		return uint64(math.Abs(bodies[0].p[0]) * 1000)
	},
	"failing_calls": func(reps uint64) uint64 {
		digits := make([]byte, 100_000)
		for i := range digits {
			digits[i] = '0' + byte(i%10)
		}
		return times(reps, func() uint64 {
			total, err := failingCalls(digits)
			if bad, ok := err.(badDigit); ok {
				return uint64(bad.at)
			}
			return total
		})
	},
	"sort_u64_1000":     func(reps uint64) uint64 { return sortNumbers(randomWords(1000, 1), reps) },
	"sort_u64":          func(reps uint64) uint64 { return sortNumbers(randomWords(200_000, 1), reps) },
	"sort_u64_sorted":   func(reps uint64) uint64 { return sortNumbers(sorted(200_000), reps) },
	"sort_u64_reversed": func(reps uint64) uint64 { return sortNumbers(reversed(200_000), reps) },
	"sort_u32": func(reps uint64) uint64 {
		return sortNumbers(converted[uint32](randomWords(200_000, 33)), reps)
	},
	"sort_f64": func(reps uint64) uint64 {
		return sortNumbers(converted[float64](randomWords(200_000, 1)), reps)
	},
	"sort_f64_nearly": func(reps uint64) uint64 {
		return sortNumbers(converted[float64](nearlySorted(1000)), reps)
	},
	"sort_strs": func(reps uint64) uint64 {
		sort := func(lines []string) []string { slices.Sort(lines); return lines }
		return sortCopies(copyLines(linesText(50_000, 40)), reps, cloneStrings, sort, textDigest)
	},
	"sort_by_1000":          func(reps uint64) uint64 { return sortRows(1000, reps, stable) },
	"sort_by":               func(reps uint64) uint64 { return sortRows(200_000, reps, stable) },
	"sort_by_key":           func(reps uint64) uint64 { return sortRows(200_000, reps, stable) },
	"sort_unstable_by_1000": func(reps uint64) uint64 { return sortRows(1000, reps, unstable) },
}
