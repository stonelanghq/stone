//! Writes DNA: one sequence copied from a given one, and two drawn at random from an alphabet.

const std = @import("std");
const Writer = std.Io.Writer;
const game = @import("game.zig");

const line_len = 60;
const modulus = 139968;

const alu = "GGCCGGGCGCGGTGGCTCACGCCTGTAATCCCAGCACTTTGGGAGGCCGAGGCGGGCGGATCACCTGAGGTCAGGAGTTCGAGACCAGCCTGGCCAACATGGTGAAACCCCGTCTCTACTAAAAATACAAAAATTAGCCGGGCGTGGTGGCGCGCGCCTGTAATCCCAGCTACTCGGGAGGCTGAGGCAGGAGAATCGCTTGAACCCGGGAGGCGGAGGTTGCAGTGAGCCGAGATCGCGCCACTGCACTCCAGCCTGGGCGACAGAGCGAGACTCCGTCTCAAAAA";

/// A letter, and the chance of drawing it or one before it, as a share of `modulus`.
const Letter = struct { byte: u8, up_to: f32 };

fn alphabet(comptime letters: []const u8, comptime chances: [letters.len]f64) [letters.len]Letter {
    var sum: f64 = 0;
    var made: [letters.len]Letter = undefined;
    for (&made, letters, chances) |*to, byte, chance| {
        sum += chance;
        to.* = .{ .byte = byte, .up_to = @floatCast(sum * modulus) };
    }
    return made;
}

const ambiguous = alphabet("acgtBDHKMNRSVWY", .{ 0.27, 0.12, 0.12, 0.27, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02 });
const human = alphabet("acgt", .{ 0.3029549426680, 0.1979883004921, 0.1975473066391, 0.3015094502008 });

/// The linear congruential generator the rules ask for.
const Random = struct {
    seed: u32 = 42,

    fn next(random: *Random) f32 {
        random.seed = (random.seed * 3877 + 29573) % modulus;
        return @floatFromInt(random.seed);
    }

    /// Rounding leaves the last letter's share a little short of everything, so it takes what's left.
    fn draw(random: *Random, letters: []const Letter) u8 {
        const chance = random.next();
        for (letters) |letter| {
            if (chance < letter.up_to) return letter.byte;
        }
        return letters[letters.len - 1].byte;
    }
};

fn writeCopied(out: *Writer, comptime source: []const u8, n: u64) !void {
    // Twice over, so a line never has to wrap around.
    const twice = source ++ source;
    var at: usize = 0;
    var left = n;
    while (left > 0) {
        const width = @min(left, line_len);
        try out.writeAll(twice[at..][0..width]);
        try out.writeByte('\n');
        at = (at + width) % source.len;
        left -= width;
    }
}

fn writeRandom(out: *Writer, letters: []const Letter, n: u64, random: *Random) !void {
    var line: [line_len + 1]u8 = undefined;
    var left = n;
    while (left > 0) {
        const width = @min(left, line_len);
        for (line[0..width]) |*to| to.* = random.draw(letters);
        line[width] = '\n';
        try out.writeAll(line[0 .. width + 1]);
        left -= width;
    }
}

pub fn main(init: std.process.Init) !void {
    const n = try game.sizeArgument(init);
    var random: Random = .{};
    var buffer: [8192]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    const out = &stdout.interface;
    try out.writeAll(">ONE Homo sapiens alu\n");
    try writeCopied(out, alu, n * 2);
    try out.writeAll(">TWO IUB ambiguity codes\n");
    try writeRandom(out, &ambiguous, n * 3, &random);
    try out.writeAll(">THREE Homo sapiens frequency\n");
    try writeRandom(out, &human, n * 5, &random);
    try out.flush();
}
