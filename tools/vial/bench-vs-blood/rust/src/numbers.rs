//! Arithmetic, indexing, calls and memory: the loops every program is made of.

use crate::{numbers_digest, random_words, times, times_made};
use std::hint::black_box;

#[inline(never)]
fn sum(xs: &[u64]) -> u64 {
    xs.iter().sum()
}

#[inline(never)]
fn add_into(a: &mut [u64], b: &[u64]) {
    for (a, b) in a.iter_mut().zip(b) {
        *a += b;
    }
}

#[inline(never)]
fn matmul(a: &[f64], b: &[f64], c: &mut [f64], n: usize) {
    for (a_row, c_row) in a.chunks_exact(n).zip(c.chunks_exact_mut(n)) {
        for (x, b_row) in a_row.iter().zip(b.chunks_exact(n)) {
            for (c, b) in c_row.iter_mut().zip(b_row) {
                *c += x * b;
            }
        }
    }
}

#[inline(never)]
fn sieve(n: usize) -> u64 {
    let mut prime = vec![true; n + 1];
    let mut count = 0;
    for i in 2..=n {
        if prime[i] {
            count += 1;
            for j in (i * i..=n).step_by(i) {
                prime[j] = false;
            }
        }
    }
    count
}

struct Rec {
    a: u64,
    b: u64,
    c: u64,
}

#[inline(never)]
fn push_records(n: u64) -> u64 {
    let mut records = Vec::new();
    for i in 0..n {
        records.push(Rec { a: i, b: i + 1, c: i + 2 });
    }
    records.iter().map(|r| r.a + 2 * r.b + 3 * r.c).sum()
}

#[inline(never)]
fn fib(n: u64) -> u64 {
    if n < 2 { n } else { fib(n - 1) + fib(n - 2) }
}

enum Tree {
    Leaf,
    Node { l: Box<Tree>, r: Box<Tree> },
}

fn grow(depth: u64) -> Tree {
    if depth == 0 {
        Tree::Leaf
    } else {
        Tree::Node { l: Box::new(grow(depth - 1)), r: Box::new(grow(depth - 1)) }
    }
}

fn count(tree: &Tree) -> u64 {
    match tree {
        Tree::Leaf => 1,
        Tree::Node { l, r } => 1 + count(l) + count(r),
    }
}

enum Op {
    Add { k: u64 },
    Xor { k: u64 },
    Shr { k: u64 },
    JumpNz { to: usize },
    Dec,
    Halt,
}

#[inline(never)]
fn run_vm(code: &[Op], n: u64) -> u64 {
    let mut acc: u64 = 1;
    let mut left = n;
    let mut pc = 0;
    loop {
        match code[pc] {
            Op::Add { k } => {
                acc = (acc + k) & 1099511627775;
                pc += 1;
            }
            Op::Xor { k } => {
                acc ^= k;
                pc += 1;
            }
            Op::Shr { k } => {
                acc ^= acc >> k;
                pc += 1;
            }
            Op::JumpNz { to } => pc = if left != 0 { to } else { pc + 1 },
            Op::Dec => {
                left -= 1;
                pc += 1;
            }
            Op::Halt => return acc,
        }
    }
}

#[inline(never)]
fn grid(n: usize, rounds: u64) -> u64 {
    let grid: Vec<Vec<u64>> = (0..n).map(|i| vec![i as u64; n]).collect();
    let mut total = 0;
    for _ in 0..rounds {
        let grid = black_box(&grid);
        for i in 1..n - 1 {
            for j in 1..n - 1 {
                total += grid[i - 1][j] + grid[i + 1][j] + grid[i][j - 1] + grid[i][j + 1];
            }
        }
    }
    total
}

#[derive(Clone, Copy)]
struct Big {
    a: u64,
    b: u64,
    c: u64,
    d: u64,
    e: u64,
    f: u64,
    g: u64,
    h: u64,
}

#[inline(never)]
fn step_big(x: Big, k: u64) -> Big {
    Big { a: x.b + k, h: x.a, ..x }
}

#[inline(never)]
fn struct_calls(n: u64) -> u64 {
    let mut x = Big { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8 };
    for i in 0..n {
        x = step_big(x, i & 7);
    }
    numbers_digest([x.a, x.b, x.c, x.d, x.e, x.f, x.g, x.h])
}

struct Probed {
    slots: Vec<u64>,
    hits: u64,
}

#[inline(never)]
fn probe_table(keys: &[u64], bits: u32) -> Probed {
    let mask = (1usize << bits) - 1;
    let mut slots = vec![0u64; 1 << bits];
    let mut hits = 0;
    for &key in keys {
        let mut i = (key.wrapping_mul(11400714819323198485) >> (64 - bits)) as usize;
        loop {
            if slots[i] == 0 {
                slots[i] = key;
                break;
            }
            if slots[i] == key {
                hits += 1;
                break;
            }
            i = (i + 1) & mask;
        }
    }
    Probed { slots, hits }
}

fn quick(v: &mut [u64]) {
    if v.len() < 2 {
        return;
    }
    let pivot = v[v.len() / 2];
    let (mut i, mut j) = (0, v.len() - 1);
    loop {
        while v[i] < pivot {
            i += 1;
        }
        while v[j] > pivot {
            j -= 1;
        }
        if i >= j {
            break;
        }
        v.swap(i, j);
        i += 1;
        j -= 1;
    }
    let (low, high) = v.split_at_mut(i);
    quick(low);
    quick(high);
}

/// Runs one of this file's workloads, or answers `None` for a name that isn't one.
pub fn run(name: &str, reps: u64) -> Option<u64> {
    Some(match name {
        "sum" => {
            let xs = random_words(100_000, 20);
            times(reps, || sum(black_box(&xs)))
        }
        "add_into" => {
            let mut total = vec![0; 100_000];
            let xs = random_words(100_000, 20);
            for _ in 0..reps {
                add_into(&mut total, black_box(&xs));
            }
            numbers_digest(total)
        }
        "matmul" => {
            // Whole numbers under 1,024, so that every sum is exact in any order.
            let words: Vec<f64> = random_words(80_000, 54).into_iter().map(|word| word as f64).collect();
            let (a, b) = words.split_at(40_000);
            let mut c = vec![0.0; 40_000];
            for _ in 0..reps {
                matmul(a, b, &mut c, 200);
            }
            numbers_digest(c.into_iter().map(|x| x as u64))
        }
        "sieve" => times(reps, || sieve(black_box(1_000_000))),
        "push_records" => times(reps, || push_records(black_box(300_000))),
        "fib" => times(reps, || fib(black_box(30))),
        "trees" => times(reps, || count(&grow(black_box(16)))),
        "bytecode" => run_vm(
            &[Op::Add { k: 7 }, Op::Xor { k: 12345 }, Op::Shr { k: 3 }, Op::Dec, Op::JumpNz { to: 0 }, Op::Halt],
            reps,
        ),
        "nested_lists" => grid(500, reps),
        "struct_calls" => struct_calls(reps),
        "hash_probe" => {
            let keys = random_words(500_000, 20);
            let digest = |made: &Probed| made.hits + numbers_digest(made.slots.iter().copied());
            times_made(reps, || probe_table(black_box(&keys), 20), |made| made.hits, digest)
        }
        "quicksort" => {
            let xs = random_words(300_000, 20);
            let sorted = || {
                let mut copy = xs.clone();
                quick(&mut copy);
                copy
            };
            times_made(reps, sorted, |made| made[1000], |made| numbers_digest(made.iter().copied()))
        }
        _ => return None,
    })
}
