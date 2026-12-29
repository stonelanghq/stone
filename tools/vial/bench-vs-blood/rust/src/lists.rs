//! Collections, sorting, closures, and structs and enums passed around by ordinary code.

use crate::{bytes_digest, lines_text, numbers_digest, random_words, text_digest, times, times_made};
use std::collections::{HashMap, VecDeque};
use std::hint::black_box;

#[inline(never)]
fn push_bytes(n: usize) -> Vec<u8> {
    let mut bytes = Vec::new();
    for i in 0..n {
        bytes.push((i & 127) as u8);
    }
    bytes
}

#[inline(never)]
fn map_fill(keys: &[u64]) -> HashMap<u64, u64> {
    let mut map = HashMap::new();
    for &key in keys {
        map.insert(key, key);
    }
    map
}

#[inline(never)]
fn map_read(map: &HashMap<u64, u64>, keys: &[u64]) -> u64 {
    keys.iter().filter_map(|key| map.get(key)).fold(0, |total, value| total ^ value)
}

#[derive(Clone, Copy)]
struct Wide {
    id: u64,
    xs: [u64; 15],
}

enum Shape {
    Empty,
    Box16 { w: Wide },
    Dot { x: u64, y: u64 },
}

struct Account {
    name: String,
    hits: u64,
    last: usize,
}

struct Body {
    p: [f64; 3],
    v: [f64; 3],
    m: f64,
}

#[derive(Debug)]
struct Bad {
    at: usize,
}

#[inline(never)]
fn match_payload(shapes: &[Shape]) -> u64 {
    let mut total = 0;
    for shape in shapes {
        match shape {
            Shape::Empty => {}
            Shape::Box16 { w } => total += w.id,
            Shape::Dot { x, y } => total += x + y,
        }
    }
    total
}

#[inline(never)]
fn sum_wide(wides: &[Wide]) -> u64 {
    wides.iter().map(|wide| wide.id + wide.xs[3]).sum()
}

#[inline(never)]
fn find_wide(wides: &[Wide], id: u64) -> Option<Wide> {
    wides.iter().find(|wide| wide.id == id).copied()
}

#[inline(never)]
fn touch(accounts: &mut [Account], ids: &[usize]) {
    for &i in ids {
        accounts[i].hits += 1;
        accounts[i].last = i;
    }
}

#[inline(never)]
fn histogram(bytes: &[u8]) -> u64 {
    let mut counts = [0u64; 256];
    for &b in bytes {
        counts[usize::from(b)] += 1;
    }
    counts.iter().zip(0..).fold(0, |total, (count, i)| total ^ (count * i))
}

#[inline(never)]
fn step(bodies: &mut [Body], dt: f64) {
    for i in 0..bodies.len() {
        for j in i + 1..bodies.len() {
            let d: [f64; 3] = std::array::from_fn(|k| bodies[i].p[k] - bodies[j].p[k]);
            let r = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            let mag = dt / (r * r.sqrt());
            for k in 0..3 {
                bodies[i].v[k] -= d[k] * bodies[j].m * mag;
                bodies[j].v[k] += d[k] * bodies[i].m * mag;
            }
        }
    }
    for body in bodies {
        for (p, v) in body.p.iter_mut().zip(body.v) {
            *p += dt * v;
        }
    }
}

/// Every place and speed to a millionth, so that rounding the last bit another way changes nothing.
fn bodies_digest(bodies: &[Body]) -> u64 {
    let ends = bodies.iter().flat_map(|body| (0..3).flat_map(|k| [body.p[k], body.v[k]]));
    numbers_digest(ends.map(|x| (x.abs() * 1_000_000.0) as u64 * 2 + u64::from(x < 0.0)))
}

#[inline(never)]
fn digit(b: u8, at: usize) -> Result<u64, Bad> {
    if b.is_ascii_digit() { Ok(u64::from(b - b'0')) } else { Err(Bad { at }) }
}

#[inline(never)]
fn failing_calls(digits: &[u8]) -> Result<u64, Bad> {
    let mut total = 0;
    for (at, &b) in digits.iter().enumerate() {
        total += digit(b, at)?;
    }
    Ok(total)
}

#[inline(never)]
fn triples(xs: &[u64]) -> Vec<u64> {
    xs.iter().map(|x| x * 3).collect()
}

#[inline(never)]
fn apply(xs: &[u64], f: impl Fn(u64) -> u64) -> u64 {
    xs.iter().fold(0, |total, &x| total ^ f(x))
}

#[inline(never)]
fn stack_ops(n: u64) -> Option<u64> {
    let mut stack = Vec::new();
    let mut total = 0;
    for i in 0..n {
        stack.push(i);
        stack.push(i + 1);
        total += stack.pop()?;
        total += stack.pop()?;
    }
    Some(total)
}

#[inline(never)]
fn deque_ops(n: u64) -> u64 {
    let mut queue: VecDeque<u64> = (0..64).collect();
    let mut total = 0;
    for i in 0..n {
        if let Some(x) = queue.pop_front() {
            total += x;
        }
        queue.push_back(i);
    }
    total
}

#[derive(Clone, Copy)]
struct Row {
    key: u64,
    a: u64,
    b: u64,
}

fn rows(n: usize) -> Vec<Row> {
    random_words(n, 1).into_iter().map(|word| Row { key: word, a: word, b: 1 }).collect()
}

/// `n` words in order but for one in a hundred.
fn nearly_sorted(n: usize) -> Vec<u64> {
    let mut xs = sorted(n);
    for i in 0..n / 100 {
        let at = i * 100;
        let other = (xs[at] >> 3) as usize % n;
        xs.swap(at, other);
    }
    xs
}

fn sorted(n: usize) -> Vec<u64> {
    let mut xs = random_words(n, 1);
    xs.sort_unstable();
    xs
}

/// Sorts a fresh copy of `xs` `reps` times. Reads the middle item of each result and all of the last,
/// so an item out of place changes the answer.
fn sort_copies<T: Clone>(xs: &[T], reps: u64, sort: impl Fn(&mut Vec<T>), bits: impl Fn(&T) -> u64) -> u64 {
    let mut total: u64 = 0;
    for round in 1..=reps {
        let mut copy = xs.to_vec();
        sort(&mut copy);
        total = total.wrapping_add(bits(&copy[copy.len() / 2]));
        if round == reps {
            total = total.wrapping_add(numbers_digest(copy.iter().map(&bits)));
        }
    }
    total
}

fn sort_words(xs: &[u64], reps: u64) -> u64 {
    sort_copies(xs, reps, |copy| copy.sort(), |&x| x)
}

fn sort_floats(xs: &[u64], reps: u64) -> u64 {
    let floats: Vec<f64> = xs.iter().map(|&x| x as f64).collect();
    sort_copies(&floats, reps, |copy| copy.sort_by(f64::total_cmp), |&x| x as u64)
}

/// Runs one of this file's workloads, or answers `None` for a name that isn't one.
pub fn run(name: &str, reps: u64) -> Option<u64> {
    let wides = |n: u64| -> Vec<Wide> { (0..n).map(|i| Wide { id: i, xs: [i; 15] }).collect() };
    let row_bits = |row: &Row| row.a + black_box(row.b) - 1;
    Some(match name {
        "push_bytes" | "push_byte_buffer" => {
            times_made(reps, || push_bytes(black_box(1_000_000)), |made| made.len() as u64, |made| bytes_digest(made))
        }
        "comprehension_16" => {
            let xs = random_words(16, 20);
            times_made(reps, || triples(black_box(&xs)), |made| made[7], |made| numbers_digest(made.iter().copied()))
        }
        "comprehension_10000" => {
            let xs = random_words(10_000, 20);
            times_made(reps, || triples(black_box(&xs)), |made| made[77], |made| numbers_digest(made.iter().copied()))
        }
        "closure" => {
            let xs = random_words(10_000, 20);
            times(reps, || apply(black_box(&xs), |x| x.wrapping_mul(reps) ^ 5))
        }
        "stack" => stack_ops(reps)?,
        "deque" => deque_ops(reps),
        "map_insert" => {
            let keys = random_words(100_000, 20);
            let digest = |map: &HashMap<u64, u64>| map.len() as u64 + numbers_digest(keys.iter().map(|key| map[key]));
            times_made(reps, || map_fill(black_box(&keys)), |map| map.len() as u64, digest)
        }
        "map_read" => {
            let keys = random_words(100_000, 20);
            let map = map_fill(&keys);
            times(reps, || map_read(black_box(&map), &keys))
        }
        "match_payload" => {
            let mut shapes = Vec::new();
            for i in 0..1000 {
                shapes.push(Shape::Empty);
                shapes.push(Shape::Box16 { w: Wide { id: i, xs: [i; 15] } });
                shapes.push(Shape::Dot { x: i, y: i });
            }
            times(reps, || match_payload(black_box(&shapes)))
        }
        "loop_wide_structs" => {
            let wides = wides(500);
            times(reps, || sum_wide(black_box(&wides)))
        }
        "return_wide_option" => {
            let wides = wides(8);
            (0..reps).filter_map(|i| find_wide(black_box(&wides), i & 7)).map(|wide| wide.xs[2]).sum()
        }
        "update_fields" => {
            let mut accounts: Vec<Account> =
                (0..4096).map(|i| Account { name: "someone".to_owned(), hits: 0, last: i }).collect();
            let ids: Vec<usize> = random_words(10_000, 52).into_iter().map(|word| word as usize).collect();
            for _ in 0..reps {
                touch(&mut accounts, black_box(&ids));
            }
            black_box(&accounts[7].name);
            numbers_digest(accounts.iter().map(|account| account.hits * 4096 + account.last as u64))
        }
        "histogram" => {
            let bytes: Vec<u8> = random_words(100_000, 56).into_iter().map(|word| word as u8).collect();
            times(reps, || histogram(black_box(&bytes)))
        }
        "nbody" => {
            let mut bodies: Vec<Body> = (0..5)
                .map(|i| Body { p: [f64::from(i), 1.5 * f64::from(i), 0.5], v: [0.0, 0.1, 0.2], m: 1.0 })
                .collect();
            for _ in 0..reps {
                step(&mut bodies, 0.001);
            }
            bodies_digest(&bodies)
        }
        "failing_calls" => {
            let digits: Vec<u8> = (0..100_000).map(|i| b'0' + (i % 10) as u8).collect();
            times(reps, || failing_calls(black_box(&digits)).unwrap_or_else(|bad| bad.at as u64))
        }
        "sort_u64_1000" => sort_words(&random_words(1000, 1), reps),
        "sort_u64" => sort_words(&random_words(200_000, 1), reps),
        "sort_u64_sorted" => sort_words(&sorted(200_000), reps),
        "sort_u64_reversed" => {
            let mut xs = sorted(200_000);
            xs.reverse();
            sort_words(&xs, reps)
        }
        "sort_u32" => {
            let xs: Vec<u32> = random_words(200_000, 33).into_iter().map(|word| word as u32).collect();
            sort_copies(&xs, reps, |copy| copy.sort(), |&x| u64::from(x))
        }
        "sort_f64" => sort_floats(&random_words(200_000, 1), reps),
        "sort_f64_nearly" => sort_floats(&nearly_sorted(1000), reps),
        "sort_strs" => {
            let lines: Vec<String> = lines_text(50_000, 40).lines().map(str::to_owned).collect();
            sort_copies(&lines, reps, |copy| copy.sort(), |line| text_digest(line))
        }
        "sort_by_1000" => sort_copies(&rows(1000), reps, |copy| copy.sort_by(|a, b| a.key.cmp(&b.key)), row_bits),
        "sort_by" => sort_copies(&rows(200_000), reps, |copy| copy.sort_by(|a, b| a.key.cmp(&b.key)), row_bits),
        "sort_unstable_by_1000" => {
            sort_copies(&rows(1000), reps, |copy| copy.sort_unstable_by(|a, b| a.key.cmp(&b.key)), row_bits)
        }
        "sort_by_key" => sort_copies(&rows(200_000), reps, |copy| copy.sort_by_key(|row| row.key), row_bits),
        _ => return None,
    })
}
