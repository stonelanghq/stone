//! The scoreboard's programs in Zig, with nothing but its standard library. Each is the design the Vial
//! program beside it uses, written the way Zig is usually written, and must print the same number.

const std = @import("std");
const Allocator = std.mem.Allocator;
const Io = std.Io;

const lists = @import("lists.zig");
const numbers = @import("numbers.zig");
const text = @import("text.zig");

const seed: u64 = 88172645463325252;

/// xorshift64*, so every language sees the same data.
fn next(state: *u64) u64 {
    state.* ^= state.* >> 12;
    state.* ^= state.* << 25;
    state.* ^= state.* >> 27;
    return state.* *% 2685821657736338717;
}

pub fn randomWords(gpa: Allocator, n: usize, shift: u6) ![]u64 {
    var state = seed;
    const words = try gpa.alloc(u64, n);
    for (words) |*word| word.* = next(&state) >> shift;
    return words;
}

/// `n` lines of up to `max` letters, with a space every eighth byte.
pub fn linesText(gpa: Allocator, n: usize, max: u64) ![]u8 {
    var state = seed;
    var made: std.ArrayList(u8) = .empty;
    for (0..n) |_| {
        for (0..next(&state) % (max + 1)) |i| {
            try made.append(gpa, if (i & 7 == 6) ' ' else 'a' + @as(u8, @intCast(i * 7 % 26)));
        }
        try made.append(gpa, '\n');
    }
    return made.toOwnedSlice(gpa);
}

/// Each line of `lines` as a string of its own.
pub fn copyLines(gpa: Allocator, lines: []const u8) ![][]u8 {
    var copies: std.ArrayList([]u8) = .empty;
    var each = std.mem.splitScalar(u8, lines[0 .. lines.len - 1], '\n');
    while (each.next()) |line| try copies.append(gpa, try gpa.dupe(u8, line));
    return copies.toOwnedSlice(gpa);
}

pub fn freeStrings(gpa: Allocator, strings: []const []u8) void {
    for (strings) |string| gpa.free(string);
    gpa.free(strings);
}

pub fn textDigest(bytes: []const u8) u64 {
    return std.hash.Crc32.hash(bytes);
}

fn writeSmallPieces(io: Io, n: u64) !void {
    var buffer: [8192]u8 = undefined;
    var stdout = Io.File.stdout().writerStreaming(io, &buffer);
    for (0..n) |_| {
        try stdout.interface.writeAll("hello, ");
        try stdout.interface.writeAll("world\n");
    }
    try stdout.interface.flush();
}

fn readFileLines(io: Io, path: []const u8) !u64 {
    const file = try Io.Dir.cwd().openFile(io, path, .{});
    defer file.close(io);
    var buffer: [8192]u8 = undefined;
    var reader = file.reader(io, &buffer);
    var bytes: u64 = 0;
    while (try reader.interface.takeDelimiter('\n')) |line| bytes += line.len + 1;
    return bytes;
}

/// Usage: `workloads NAME REPS` or `workloads read_lines FILE`.
pub fn main(init: std.process.Init) !u8 {
    const gpa = init.gpa;
    const args = try init.minimal.args.toSlice(init.arena.allocator());
    if (args.len != 3) {
        std.debug.print("usage: workloads NAME REPS\n", .{});
        return 2;
    }
    const name = args[1];
    const answer = if (std.mem.eql(u8, name, "read_lines")) try readFileLines(init.io, args[2]) else answer: {
        const reps = try std.fmt.parseInt(u64, args[2], 10);
        if (std.mem.eql(u8, name, "write_small_pieces")) {
            try writeSmallPieces(init.io, reps);
            return 0;
        }
        if (std.meta.stringToEnum(numbers.Workload, name)) |workload| break :answer try numbers.run(gpa, workload, reps);
        if (std.meta.stringToEnum(text.Workload, name)) |workload| break :answer try text.run(gpa, workload, reps);
        if (std.meta.stringToEnum(lists.Workload, name)) |workload| break :answer try lists.run(gpa, workload, reps);
        std.debug.print("workloads: no workload called {s}\n", .{name});
        return 2;
    };
    var buffer: [32]u8 = undefined;
    var stdout = Io.File.stdout().writerStreaming(init.io, &buffer);
    try stdout.interface.print("{d}\n", .{answer});
    try stdout.interface.flush();
    return 0;
}
