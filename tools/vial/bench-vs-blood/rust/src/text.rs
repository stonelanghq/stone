//! Searching, splitting, building, parsing and formatting text.

use crate::{lines_text, numbers_digest, random_words, text_digest, times, times_made};
use std::collections::HashMap;
use std::fmt::Write;
use std::hint::black_box;

#[inline(never)]
fn words(text: &[u8]) -> u64 {
    let mut n = 0;
    let mut inside = false;
    for &b in text {
        let space = b == b' ' || b == b'\n';
        if !space && !inside {
            n += 1;
        }
        inside = !space;
    }
    n
}

#[inline(never)]
fn parse_sum(text: &[u8]) -> u64 {
    let mut total = 0;
    let mut current = 0;
    for &b in text {
        if b == b'\n' {
            total += current;
            current = 0;
        } else {
            current = current * 10 + u64::from(b - b'0');
        }
    }
    total
}

#[inline(never)]
fn walk_lines(text: &str) -> u64 {
    let mut rest = text;
    let mut n = 0;
    while let Some(end) = rest.find('\n') {
        rest = &rest[end + 1..];
        n += 1;
    }
    n
}

#[inline(never)]
fn put_numbers(numbers: &[u64], out: &mut String) {
    out.clear();
    for n in numbers {
        writeln!(out, "{n}").unwrap();
    }
}

#[inline(never)]
fn read_numbers(text: &str) -> u64 {
    text.lines().fold(0, |total, line| total ^ line.parse::<u64>().unwrap())
}

#[inline(never)]
fn count_equal(a: &[String], b: &[String]) -> u64 {
    a.iter().zip(b).filter(|(a, b)| a == b).count() as u64
}

#[inline(never)]
fn count_less(a: &[String], b: &[String]) -> u64 {
    a.iter().zip(b).filter(|(a, b)| a < b).count() as u64
}

#[inline(never)]
fn tally(words: &[String]) -> HashMap<&str, u64> {
    let mut counts: HashMap<&str, u64> = HashMap::new();
    for word in words {
        *counts.entry(word).or_insert(0) += 1;
    }
    counts
}

#[inline(never)]
fn chars(text: &str) -> u64 {
    text.chars().map(u64::from).sum()
}

#[inline(never)]
fn count_byte(text: &[u8], byte: u8) -> u64 {
    text.iter().filter(|&&b| b == byte).count() as u64
}

#[inline(never)]
fn push_formatted(n: u64) -> u64 {
    let mut s = String::new();
    for i in 0..n {
        write!(s, "key {i}").unwrap();
        if s.len() > 60_000 {
            s.clear();
        }
    }
    text_digest(&s)
}

#[inline(never)]
fn push_formatted_two(n: u64) -> u64 {
    let mut s = String::new();
    for i in 0..n {
        let next = i + 1;
        write!(s, "key {i}, value {next}; ").unwrap();
        if s.len() > 60_000 {
            s.clear();
        }
    }
    text_digest(&s)
}

#[inline(never)]
fn short_strs_by_byte(n: u64) -> u64 {
    let mut total = 0;
    for round in 0..n {
        let mut s = String::new();
        for i in 0..16 {
            s.push(char::from(b'a' + i));
        }
        total += u64::from(s.as_bytes()[(round % 16) as usize]);
    }
    total
}

#[inline(never)]
fn long_str_by_byte(n: u32) -> String {
    let mut s = String::new();
    for i in 0..n {
        s.push(char::from(b'a' + (i % 26) as u8));
    }
    s
}

#[inline(never)]
fn show_floats(numbers: &[u64]) -> String {
    let mut s = String::new();
    for &n in numbers {
        // `{:?}` keeps the `.0` of a whole number, as Blood does.
        writeln!(s, "{:?}", n as f64 / 1021.0).unwrap();
    }
    s
}

fn number_text(shift: u32) -> String {
    let mut out = String::new();
    put_numbers(&random_words(100_000, shift), &mut out);
    out
}

fn copied_lines(n: usize, max: u64) -> Vec<String> {
    lines_text(n, max).lines().map(str::to_owned).collect()
}

/// Joined first, so it also shows a text cut in the wrong place.
fn pieces_digest<T: AsRef<str>>(pieces: &[T]) -> u64 {
    let pieces: Vec<&str> = pieces.iter().map(AsRef::as_ref).collect();
    text_digest(&pieces.join("|"))
}

/// Runs one of this file's workloads, or answers `None` for a name that isn't one.
pub fn run(name: &str, reps: u64) -> Option<u64> {
    let text = || lines_text(20_000, 80);
    Some(match name {
        "count_words" => {
            let text = text();
            times(reps, || words(black_box(text.as_bytes())))
        }
        "parse_digits" => {
            let text = number_text(20);
            times(reps, || parse_sum(black_box(text.as_bytes())))
        }
        "find_byte" => {
            let text = "x".repeat(1_000_000);
            times(reps, || black_box(&text).find('#').unwrap_or(text.len()) as u64)
        }
        "walk_lines" => {
            let text = text();
            times(reps, || walk_lines(black_box(&text)))
        }
        "walk_short_lines" => {
            let text = lines_text(50_000, 12);
            times(reps, || walk_lines(black_box(&text)))
        }
        "count_byte" => {
            let text = text();
            times(reps, || count_byte(black_box(text.as_bytes()), b'\n'))
        }
        "split_lines" => {
            let text = text();
            times_made(reps, || black_box(&text).lines().collect::<Vec<_>>(), |made| made.len() as u64, |lines| pieces_digest(lines))
        }
        "split_words" => {
            let text = text();
            let split = || black_box(&text).split_whitespace().collect::<Vec<_>>();
            times_made(reps, split, |made| made.len() as u64, |found| pieces_digest(found))
        }
        "copy_lines" => {
            let text = text();
            let copy = || black_box(&text).lines().map(str::to_owned).collect::<Vec<_>>();
            times_made(reps, copy, |made| made.len() as u64, |lines| pieces_digest(lines))
        }
        "check_utf8" => {
            let text = text();
            let broken = [text.as_bytes(), &[0xFF]].concat();
            // The last term is 0, or the check says yes to anything.
            times(reps, || u64::from(std::str::from_utf8(black_box(text.as_bytes())).is_ok()))
                + u64::from(std::str::from_utf8(&broken).is_ok())
        }
        "decode_chars" => {
            let text = text();
            times(reps, || chars(black_box(&text)))
        }
        "str_byte_loop" => {
            let text = text();
            (0..reps).map(|round| count_byte(text.as_bytes(), b'a' + (round % 26) as u8)).sum()
        }
        "replace" => {
            let text = text();
            times_made(reps, || black_box(&text).replace(' ', "--"), |made| made.len() as u64, |made| text_digest(made))
        }
        "find_text" => {
            let text = text();
            times(reps, || black_box(&text).matches("fmt h").count() as u64)
        }
        "replace_text" => {
            let text = text();
            times_made(reps, || black_box(&text).replace("ho", "HOLD"), |made| made.len() as u64, |made| text_digest(made))
        }
        "format_small_ints" | "format_large_ints" => {
            let numbers = random_words(100_000, if name == "format_small_ints" { 50 } else { 4 });
            let mut out = String::new();
            for _ in 0..reps {
                put_numbers(&numbers, &mut out);
            }
            text_digest(&out)
        }
        "parse_small_ints" | "parse_large_ints" => {
            let text = number_text(if name == "parse_small_ints" { 50 } else { 4 });
            times(reps, || read_numbers(black_box(&text)))
        }
        "format_floats" => {
            let numbers = random_words(100_000, 30);
            times_made(reps, || show_floats(black_box(&numbers)), |made| made.len() as u64, |made| text_digest(made))
        }
        "push_formatted" => push_formatted(reps),
        "push_formatted_two" => push_formatted_two(reps),
        "short_strs_by_byte" => short_strs_by_byte(reps),
        "long_str_by_byte" => {
            times_made(reps, || long_str_by_byte(black_box(100_000)), |made| made.len() as u64, |made| text_digest(made))
        }
        "compare_eq" => {
            let a = copied_lines(20_000, 40);
            let b = a.clone();
            let others: Vec<String> = a.iter().rev().cloned().collect();
            // The last term counts the few that happen to match, or the check says yes to anything.
            times(reps, || count_equal(black_box(&a), &b)) + count_equal(&a, &others)
        }
        "compare_order" => {
            let a = copied_lines(20_000, 40);
            let b: Vec<String> = a.iter().rev().cloned().collect();
            times(reps, || count_less(black_box(&a), &b))
        }
        "clone_strs" => {
            let strings = copied_lines(20_000, 40);
            times_made(reps, || black_box(&strings).clone(), |made| made.len() as u64, |copy| pieces_digest(copy))
        }
        "tally_words" => {
            let strings = copied_lines(50_000, 16);
            let digest = |counts: &HashMap<&str, u64>| {
                counts.len() as u64 + numbers_digest(strings.iter().map(|word| counts[word.as_str()]))
            };
            times_made(reps, || tally(black_box(&strings)), |counts| counts.len() as u64, digest)
        }
        _ => return None,
    })
}
