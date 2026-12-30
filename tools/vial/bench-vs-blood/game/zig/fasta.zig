//! Writes DNA: one sequence copied from a given one, and two drawn at random from an alphabet.

const std = @import("std");
const Writer = std.Io.Writer;
const game = @import("game.zig");

const line_len = 60;
const modulus = 139968;

const alu = "GGCCGGGCGCGGTGGCTCACGCCTGTAATCCCAGCACTTTGGGAGGCCGAGGCGGGCGGATCACCTGAGGTCAGGAGTTCGAGACCAGCCTGGCCAACATGGTGAAACCCCGTCTCTACTAAAAATACAAAAATTAGCCGGGCGTGGTGGCGCGCGCCTGTAATCCCAGCTACTCGGGAGGCTGAGGCAGGAGAATCGCTTGAACCCGGGAGGCGGAGGTTGCAGTGAGCCGAGATCGCGCCACTGCACTCCAGCCTGGGCGACAGAGCGAGACTCCGTCTCAAAAA";

/// Letters to draw from, and for each but the last the highest number that draws it or one before it. Rounding
/// leaves the last one's share a little short of everything, so it takes what's left.
fn Alphabet(comptime len: usize) type {
    return struct { letters: *const [len]u8, up_to: [len - 1]u32 };
}

fn alphabet(comptime letters: []const u8, comptime chances: [letters.len]f64) Alphabet(letters.len) {
    var sum: f64 = 0;
    var up_to: [letters.len - 1]u32 = undefined;
    for (&up_to, chances[0 .. letters.len - 1]) |*to, chance| {
        sum += chance;
        to.* = @intFromFloat(sum * modulus);
    }
    return .{ .letters = letters[0..letters.len], .up_to = up_to };
}

const ambiguous = alphabet("acgtBDHKMNRSVWY", .{ 0.27, 0.12, 0.12, 0.27, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02 });
const human = alphabet("acgt", .{ 0.3029549426680, 0.1979883004921, 0.1975473066391, 0.3015094502008 });

/// The linear congruential generator the rules ask for.
const Random = struct {
    seed: u32 = 42,

    fn next(random: *Random) u32 {
        random.seed = (random.seed * 3877 + 29573) % modulus;
        return random.seed;
    }

    /// Counts every share below the number instead of stopping at the first above it: where that is can't be
    /// predicted, and a wrong guess costs more than the rest of the list.
    fn draw(random: *Random, letters: []const u8, up_to: []const u32) u8 {
        const number = random.next();
        var at: usize = 0;
        for (up_to) |highest| at += @intFromBool(highest < number);
        return letters[at];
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

fn writeRandom(out: *Writer, from: anytype, n: u64, random: *Random) !void {
    var line: [line_len + 1]u8 = undefined;
    var left = n;
    while (left > 0) {
        const width = @min(left, line_len);
        for (line[0..width]) |*to| to.* = random.draw(from.letters, &from.up_to);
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
