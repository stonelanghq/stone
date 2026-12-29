package main

// Arithmetic, indexing, calls and memory: the loops every program is made of.

//go:noinline
func sum(xs []uint64) uint64 {
	var total uint64
	for _, x := range xs {
		total += x
	}
	return total
}

//go:noinline
func addInto(a, b []uint64) {
	for i := range a {
		a[i] += b[i]
	}
}

//go:noinline
func matmul(a, b, c []float64, n int) {
	for i := range n {
		row := c[i*n : (i+1)*n]
		for k := range n {
			x := a[i*n+k]
			for j, y := range b[k*n : (k+1)*n] {
				// The conversion stops Go from fusing the two into one, which rounds differently.
				row[j] += float64(x * y)
			}
		}
	}
}

//go:noinline
func sieve(n int) uint64 {
	composite := make([]bool, n+1)
	var count uint64
	for i := 2; i <= n; i++ {
		if composite[i] {
			continue
		}
		count++
		for j := i * i; j <= n; j += i {
			composite[j] = true
		}
	}
	return count
}

type record struct{ a, b, c uint64 }

//go:noinline
func pushRecords(n uint64) uint64 {
	var records []record
	for i := range n {
		records = append(records, record{i, i + 1, i + 2})
	}
	var total uint64
	for _, r := range records {
		total += r.a + r.c
	}
	return total
}

//go:noinline
func fib(n uint64) uint64 {
	if n < 2 {
		return n
	}
	return fib(n-1) + fib(n-2)
}

// A leaf has no children.
type tree struct{ left, right *tree }

func grow(depth int) *tree {
	if depth == 0 {
		return &tree{}
	}
	return &tree{grow(depth - 1), grow(depth - 1)}
}

func (t *tree) count() uint64 {
	if t.left == nil {
		return 1
	}
	return 1 + t.left.count() + t.right.count()
}

type opKind int

const (
	add opKind = iota
	xor
	shr
	jumpNz
	dec
	halt
)

type op struct {
	kind opKind
	k    uint64
}

//go:noinline
func runVM(code []op, n uint64) uint64 {
	acc, left := uint64(1), n
	pc := 0
	for {
		op := &code[pc]
		pc++
		switch op.kind {
		case add:
			acc = (acc + op.k) & 1099511627775
		case xor:
			acc ^= op.k
		case shr:
			acc ^= acc >> op.k
		case jumpNz:
			if left != 0 {
				pc = int(op.k)
			}
		case dec:
			left--
		case halt:
			return acc
		}
	}
}

//go:noinline
func grid(n int, rounds uint64) uint64 {
	g := make([][]uint64, n)
	for i := range g {
		g[i] = make([]uint64, n)
		for j := range g[i] {
			g[i][j] = uint64(i)
		}
	}
	var total uint64
	for range rounds {
		for i := 1; i < n-1; i++ {
			for j := 1; j < n-1; j++ {
				total += g[i-1][j] + g[i+1][j] + g[i][j-1] + g[i][j+1]
			}
		}
	}
	return total
}

type big struct{ a, b, c, d, e, f, g, h uint64 }

//go:noinline
func stepBig(x big, k uint64) big {
	x.a, x.h = x.b+k, x.a
	return x
}

//go:noinline
func structCalls(n uint64) uint64 {
	x := big{1, 2, 3, 4, 5, 6, 7, 8}
	for i := range n {
		x = stepBig(x, i&7)
	}
	return x.a + x.h
}

//go:noinline
func probeTable(keys []uint64, bits uint) uint64 {
	slots := make([]uint64, 1<<bits)
	mask := uint64(len(slots) - 1)
	var hits uint64
	for _, key := range keys {
		i := key * 11400714819323198485 >> (64 - bits)
		for slots[i] != 0 && slots[i] != key {
			i = (i + 1) & mask
		}
		if slots[i] == key {
			hits++
		} else {
			slots[i] = key
		}
	}
	return hits
}

func quick(v []uint64) {
	if len(v) < 2 {
		return
	}
	pivot := v[len(v)/2]
	i, j := 0, len(v)-1
	for {
		for v[i] < pivot {
			i++
		}
		for v[j] > pivot {
			j--
		}
		if i >= j {
			break
		}
		v[i], v[j] = v[j], v[i]
		i++
		j--
	}
	quick(v[:i])
	quick(v[i:])
}

func filled(n int, value float64) []float64 {
	xs := make([]float64, n)
	for i := range xs {
		xs[i] = value
	}
	return xs
}

var numbers = map[string]func(uint64) uint64{
	"sum": func(reps uint64) uint64 {
		xs := randomWords(100_000, 20)
		return times(reps, func() uint64 { return sum(xs) })
	},
	"add_into": func(reps uint64) uint64 {
		total, xs := make([]uint64, 100_000), randomWords(100_000, 20)
		for range reps {
			addInto(total, xs)
		}
		return total[77]
	},
	"matmul": func(reps uint64) uint64 {
		a, b, c := filled(40_000, 1.5), filled(40_000, 0.5), filled(40_000, 0)
		for range reps {
			matmul(a, b, c, 200)
		}
		return uint64(c[7])
	},
	"sieve":        func(reps uint64) uint64 { return times(reps, func() uint64 { return sieve(1_000_000) }) },
	"push_records": func(reps uint64) uint64 { return times(reps, func() uint64 { return pushRecords(300_000) }) },
	"fib":          func(reps uint64) uint64 { return times(reps, func() uint64 { return fib(30) }) },
	"trees":        func(reps uint64) uint64 { return times(reps, func() uint64 { return grow(16).count() }) },
	"bytecode": func(reps uint64) uint64 {
		return runVM([]op{{add, 7}, {xor, 12345}, {shr, 3}, {dec, 0}, {jumpNz, 0}, {halt, 0}}, reps)
	},
	"nested_lists": func(reps uint64) uint64 { return grid(500, reps) },
	"struct_calls": structCalls,
	"hash_probe": func(reps uint64) uint64 {
		keys := randomWords(500_000, 20)
		return times(reps, func() uint64 { return probeTable(keys, 20) })
	},
	"quicksort": func(reps uint64) uint64 {
		xs := randomWords(300_000, 20)
		return times(reps, func() uint64 {
			copied := append([]uint64(nil), xs...)
			quick(copied)
			return copied[1000]
		})
	},
}
