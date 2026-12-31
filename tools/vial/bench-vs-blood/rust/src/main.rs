//! The scoreboard's programs in Rust, built with a plain `cargo build --release` and nothing but
//! `std`. Each is the design the Blood program beside it uses, written the way Rust is usually
//! written, and must print the same number.

mod lists;
mod numbers;
mod text;

use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::process::ExitCode;

/// xorshift64*, so both languages see the same data.
fn next(state: &mut u64) -> u64 {
    *state ^= *state >> 12;
    *state ^= *state << 25;
    *state ^= *state >> 27;
    state.wrapping_mul(2685821657736338717)
}

fn random_words(n: usize, shift: u32) -> Vec<u64> {
    let mut state = 88172645463325252;
    (0..n).map(|_| next(&mut state) >> shift).collect()
}

/// `n` lines of up to `max` letters, with a space every eighth byte.
fn lines_text(n: usize, max: u64) -> String {
    let mut state = 88172645463325252;
    let mut text = String::new();
    for _ in 0..n {
        for i in 0..next(&mut state) % (max + 1) {
            text.push(if i & 7 == 6 { ' ' } else { char::from(b'a' + (i * 7 % 26) as u8) });
        }
        text.push('\n');
    }
    text
}

/// Runs `kernel` `reps` times and folds its answers together.
fn times(reps: u64, mut kernel: impl FnMut() -> u64) -> u64 {
    (0..reps).fold(0, |total, _| total.wrapping_add(kernel()))
}

/// Runs `make` `reps` times and folds the size of each result together. The last result goes through
/// `digest` instead, so a wrong byte or item in it changes the answer.
fn times_made<T>(reps: u64, mut make: impl FnMut() -> T, size: impl Fn(&T) -> u64, digest: impl Fn(&T) -> u64) -> u64 {
    (1..=reps).fold(0, |total, round| {
        let made = make();
        total.wrapping_add(if round == reps { digest(&made) } else { size(&made) })
    })
}

/// Changes with any number in `xs` and with their order.
fn numbers_digest(xs: impl IntoIterator<Item = u64>) -> u64 {
    xs.into_iter().fold(0, |total: u64, x| total.wrapping_mul(31).wrapping_add(x))
}

/// The CRC-32 of every byte.
const CRC_TABLE: [u32; 256] = {
    let mut table = [0; 256];
    let mut byte = 0;
    while byte < 256 {
        let mut crc = byte as u32;
        let mut bit = 0;
        while bit < 8 {
            crc = (crc >> 1) ^ (0xEDB88320 & (crc & 1).wrapping_neg());
            bit += 1;
        }
        table[byte] = crc;
        byte += 1;
    }
    table
};

/// The CRC-32 of `bytes`, as Blood's `std.hash.crc32`. It runs once, on the last result, and a table keeps
/// it a small part of the row.
fn bytes_digest(bytes: &[u8]) -> u64 {
    let crc = bytes.iter().fold(!0u32, |crc, &byte| (crc >> 8) ^ CRC_TABLE[usize::from(crc as u8 ^ byte)]);
    u64::from(!crc)
}

fn text_digest(text: &str) -> u64 {
    bytes_digest(text.as_bytes())
}

fn write_small_pieces(n: u64) -> io::Result<()> {
    let mut out = BufWriter::new(io::stdout().lock());
    for _ in 0..n {
        out.write_all(b"hello, ")?;
        out.write_all(b"world\n")?;
    }
    out.flush()
}

fn read_file_lines(path: &str) -> io::Result<u64> {
    let mut reader = BufReader::new(File::open(path)?);
    let mut line = String::new();
    // A digest of every byte would take longer than reading them, so this looks at each line's ends.
    let mut total: u64 = 0;
    while reader.read_line(&mut line)? != 0 {
        let bytes = line.trim_end_matches('\n').as_bytes();
        let ends = match bytes {
            [] => 0,
            [first, ..] => u64::from(*first) * 256 + u64::from(bytes[bytes.len() - 1]),
        };
        total = total.wrapping_mul(31).wrapping_add(bytes.len() as u64 * 65536 + ends);
        line.clear();
    }
    Ok(total)
}

/// Usage: `workloads NAME REPS` or `workloads read_lines FILE`.
fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [name, argument] = &args[..] else {
        eprintln!("usage: workloads NAME REPS");
        return ExitCode::from(2);
    };
    let answer = if name == "read_lines" {
        read_file_lines(argument).expect("the file can be read")
    } else {
        let reps: u64 = argument.parse().expect("REPS is a number");
        if name == "write_small_pieces" {
            write_small_pieces(reps).expect("stdout can be written");
            return ExitCode::SUCCESS;
        }
        let Some(answer) =
            numbers::run(name, reps).or_else(|| text::run(name, reps)).or_else(|| lists::run(name, reps))
        else {
            eprintln!("workloads: no workload called {name}");
            return ExitCode::from(2);
        };
        answer
    };
    println!("{answer}");
    ExitCode::SUCCESS
}
