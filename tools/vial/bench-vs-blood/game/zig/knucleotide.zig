//! Counts the k-nucleotides of a DNA sequence in a hash table.

const std = @import("std");
const Allocator = std.mem.Allocator;
const Writer = std.Io.Writer;
const game = @import("game.zig");

/// The letter each code stands for.
const letters = "ACTG";

/// A letter in two bits, the same for lower and upper case.
fn code(letter: u8) u2 {
    return @truncate(letter >> 1);
}

/// The codes of sequence THREE, read line by line from stdin.
fn readSequence(gpa: Allocator, io: std.Io) ![]u2 {
    var buffer: [8192]u8 = undefined;
    var lines: game.Lines = .open(io, &buffer);
    var codes: std.ArrayList(u2) = .empty;
    var found = false;
    while (try lines.next()) |line| {
        if (found) for (line) |letter| try codes.append(gpa, code(letter));
        if (std.mem.startsWith(u8, line, ">THREE")) found = true;
    }
    return codes.toOwnedSlice(gpa);
}

const Counts = std.AutoHashMapUnmanaged(u64, u64);

/// How often each k-nucleotide occurs, keyed by its codes in two bits each.
fn count(gpa: Allocator, codes: []const u2, k: usize) !Counts {
    var counts: Counts = .empty;
    const mask = (@as(u64, 1) << @intCast(2 * k)) - 1;
    var key: u64 = 0;
    for (codes, 1..) |c, seen| {
        key = (key << 2 | c) & mask;
        if (seen < k) continue;
        const entry = try counts.getOrPutValue(gpa, key, 0);
        entry.value_ptr.* += 1;
    }
    return counts;
}

const Frequency = struct {
    key: [2]u8,
    n: u64,

    fn before(_: void, a: Frequency, b: Frequency) bool {
        return if (a.n == b.n) std.mem.lessThan(u8, &a.key, &b.key) else a.n > b.n;
    }
};

/// Every k-nucleotide's share, the most frequent first.
fn writeFrequencies(gpa: Allocator, out: *Writer, codes: []const u2, comptime k: usize) !void {
    var counts = try count(gpa, codes, k);
    defer counts.deinit(gpa);
    var rows: std.ArrayList(Frequency) = .empty;
    defer rows.deinit(gpa);
    var entries = counts.iterator();
    while (entries.next()) |entry| {
        const key = entry.key_ptr.*;
        const spelled = [2]u8{ letters[@as(u2, @truncate(key >> 2 * (k - 1)))], letters[@as(u2, @truncate(key))] };
        try rows.append(gpa, .{ .key = spelled, .n = entry.value_ptr.* });
    }
    std.mem.sort(Frequency, rows.items, {}, Frequency.before);
    const total: f64 = @floatFromInt(codes.len + 1 - k);
    for (rows.items) |row| try out.print("{s} {d:.3}\n", .{ row.key[0..k], @as(f64, @floatFromInt(row.n)) * 100 / total });
    try out.writeByte('\n');
}

fn writeCount(gpa: Allocator, out: *Writer, codes: []const u2, sequence: []const u8) !void {
    var key: u64 = 0;
    for (sequence) |letter| key = key << 2 | code(letter);
    var counts = try count(gpa, codes, sequence.len);
    defer counts.deinit(gpa);
    try out.print("{d}\t{s}\n", .{ counts.get(key) orelse 0, sequence });
}

pub fn main(init: std.process.Init) !void {
    const gpa = init.gpa;
    const codes = try readSequence(gpa, init.io);
    defer gpa.free(codes);
    var buffer: [1024]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    const out = &stdout.interface;
    try writeFrequencies(gpa, out, codes, 1);
    try writeFrequencies(gpa, out, codes, 2);
    for ([_][]const u8{ "GGT", "GGTA", "GGTATT", "GGTATTTTAATT", "GGTATTTTAATTTATAGT" }) |sequence| {
        try writeCount(gpa, out, codes, sequence);
    }
    try out.flush();
}
