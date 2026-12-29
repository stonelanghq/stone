//! Searching, splitting, building, parsing and formatting text, and hashing bytes.

const std = @import("std");
const Allocator = std.mem.Allocator;
const opaquePointer = std.mem.doNotOptimizeAway;
const main = @import("main.zig");
const linesText = main.linesText;
const randomWords = main.randomWords;
const textDigest = main.textDigest;

/// Joined first, so it also shows a text cut in the wrong place.
fn piecesDigest(gpa: Allocator, pieces: []const []const u8) !u64 {
    const joined = try std.mem.join(gpa, "|", pieces);
    defer gpa.free(joined);
    return textDigest(joined);
}

noinline fn countWords(text: []const u8) u64 {
    var n: u64 = 0;
    var inside = false;
    for (text) |b| {
        const space = b == ' ' or b == '\n';
        if (!space and !inside) n += 1;
        inside = !space;
    }
    return n;
}

noinline fn parseSum(text: []const u8) u64 {
    var total: u64 = 0;
    var current: u64 = 0;
    for (text) |b| {
        if (b == '\n') {
            total += current;
            current = 0;
        } else {
            current = current * 10 + (b - '0');
        }
    }
    return total;
}

noinline fn findByte(text: []const u8) u64 {
    return std.mem.findScalar(u8, text, '#') orelse text.len;
}

noinline fn walkLines(text: []const u8) u64 {
    var n: u64 = 0;
    var at: usize = 0;
    while (std.mem.findScalarPos(u8, text, at, '\n')) |end| {
        at = end + 1;
        n += 1;
    }
    return n;
}

noinline fn countByte(text: []const u8, byte: u8) u64 {
    return std.mem.countScalar(u8, text, byte);
}

/// The loop the other languages write for str_byte_loop. count_byte compares the library calls.
noinline fn countByteLoop(text: []const u8, byte: u8) u64 {
    var n: u64 = 0;
    for (text) |b| n += @intFromBool(b == byte);
    return n;
}

const Pieces = std.ArrayList([]const u8);

noinline fn splitLines(gpa: Allocator, text: []const u8) !Pieces {
    var lines: Pieces = .empty;
    var each = std.mem.splitScalar(u8, text[0 .. text.len - 1], '\n');
    while (each.next()) |line| try lines.append(gpa, line);
    return lines;
}

noinline fn splitWords(gpa: Allocator, text: []const u8) !Pieces {
    var words: Pieces = .empty;
    var each = std.mem.tokenizeAny(u8, text, " \n");
    while (each.next()) |word| try words.append(gpa, word);
    return words;
}

noinline fn sumCharacters(text: []const u8) u64 {
    var total: u64 = 0;
    var characters = std.unicode.Utf8View.initUnchecked(text).iterator();
    while (characters.nextCodepoint()) |c| total += c;
    return total;
}

noinline fn putNumbers(gpa: Allocator, numbers: []const u64, out: *std.ArrayList(u8)) !void {
    out.clearRetainingCapacity();
    for (numbers) |n| try out.print(gpa, "{d}\n", .{n});
}

noinline fn readNumbers(text: []const u8) !u64 {
    var total: u64 = 0;
    var lines = std.mem.splitScalar(u8, text[0 .. text.len - 1], '\n');
    while (lines.next()) |line| total ^= try std.fmt.parseInt(u64, line, 10);
    return total;
}

noinline fn showFloats(gpa: Allocator, numbers: []const u64) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    for (numbers) |n| {
        const start = out.items.len;
        try out.print(gpa, "{d}", .{@as(f64, @floatFromInt(n)) / 1021.0});
        if (std.mem.findScalarPos(u8, out.items, start, '.') == null) try out.appendSlice(gpa, ".0");
        try out.append(gpa, '\n');
    }
    return out.toOwnedSlice(gpa);
}

noinline fn pushFormatted(gpa: Allocator, n: u64) !u64 {
    var s: std.ArrayList(u8) = .empty;
    defer s.deinit(gpa);
    for (0..n) |i| {
        try s.print(gpa, "key {d}", .{i});
        if (s.items.len > 60_000) s.clearRetainingCapacity();
    }
    return textDigest(s.items);
}

noinline fn pushFormattedTwo(gpa: Allocator, n: u64) !u64 {
    var s: std.ArrayList(u8) = .empty;
    defer s.deinit(gpa);
    for (0..n) |i| {
        try s.print(gpa, "key {d}, value {d}; ", .{ i, i + 1 });
        if (s.items.len > 60_000) s.clearRetainingCapacity();
    }
    return textDigest(s.items);
}

noinline fn shortStrsByByte(gpa: Allocator, n: u64) !u64 {
    var total: u64 = 0;
    for (0..n) |round| {
        var s: std.ArrayList(u8) = .empty;
        defer s.deinit(gpa);
        for (0..16) |i| try s.append(gpa, 'a' + @as(u8, @intCast(i)));
        opaquePointer(s.items.ptr);
        total += s.items[round % 16];
    }
    return total;
}

noinline fn longStrByByte(gpa: Allocator, n: usize) ![]u8 {
    var s: std.ArrayList(u8) = .empty;
    for (0..n) |i| try s.append(gpa, 'a' + @as(u8, @intCast(i % 26)));
    return s.toOwnedSlice(gpa);
}

noinline fn countEqual(a: []const []u8, b: []const []u8) u64 {
    var n: u64 = 0;
    for (a, b) |x, y| n += @intFromBool(std.mem.eql(u8, x, y));
    return n;
}

noinline fn countLess(a: []const []u8, b: []const []u8) u64 {
    var n: u64 = 0;
    for (a, b) |x, y| n += @intFromBool(std.mem.lessThan(u8, x, y));
    return n;
}

noinline fn cloneStrings(gpa: Allocator, strings: []const []u8) ![][]u8 {
    const made = try gpa.alloc([]u8, strings.len);
    for (made, strings) |*to, string| to.* = try gpa.dupe(u8, string);
    return made;
}

noinline fn tallyWords(gpa: Allocator, words: []const []u8) !u64 {
    var counts: std.StringHashMapUnmanaged(u64) = .empty;
    defer counts.deinit(gpa);
    for (words) |word| {
        const entry = try counts.getOrPutValue(gpa, word, 0);
        entry.value_ptr.* += 1;
    }
    return counts.count();
}

fn numberText(gpa: Allocator, shift: u6) ![]u8 {
    const numbers = try randomWords(gpa, 100_000, shift);
    defer gpa.free(numbers);
    var out: std.ArrayList(u8) = .empty;
    try putNumbers(gpa, numbers, &out);
    return out.toOwnedSlice(gpa);
}

fn repeated(gpa: Allocator, n: usize, byte: u8) ![]u8 {
    const made = try gpa.alloc(u8, n);
    @memset(made, byte);
    return made;
}

pub const Workload = enum {
    count_words,
    parse_digits,
    find_byte,
    walk_lines,
    walk_short_lines,
    count_byte,
    split_lines,
    split_words,
    copy_lines,
    check_utf8,
    decode_chars,
    str_byte_loop,
    replace,
    find_text,
    replace_text,
    format_small_ints,
    format_large_ints,
    parse_small_ints,
    parse_large_ints,
    format_floats,
    push_formatted,
    push_formatted_two,
    short_strs_by_byte,
    long_str_by_byte,
    compare_eq,
    compare_order,
    clone_strs,
    tally_words,
    crc32,
    wyhash,
    blake3,
};

/// The text `workload` reads.
fn input(gpa: Allocator, workload: Workload) ![]u8 {
    return switch (workload) {
        .parse_digits => numberText(gpa, 20),
        .parse_small_ints => numberText(gpa, 50),
        .parse_large_ints => numberText(gpa, 4),
        .find_byte, .crc32, .wyhash, .blake3 => repeated(gpa, 1_000_000, 'x'),
        .walk_short_lines => linesText(gpa, 50_000, 12),
        .compare_eq, .compare_order, .clone_strs => linesText(gpa, 20_000, 40),
        .tally_words => linesText(gpa, 50_000, 16),
        else => linesText(gpa, 20_000, 80),
    };
}

/// One round of a workload that only reads `text`.
fn scan(workload: Workload, text: []const u8, round: u64) !u64 {
    return switch (workload) {
        .count_words => countWords(text),
        .parse_digits => parseSum(text),
        .find_byte => findByte(text),
        .walk_lines, .walk_short_lines => walkLines(text),
        .count_byte => countByte(text, '\n'),
        .check_utf8 => @intFromBool(std.unicode.utf8ValidateSlice(text)),
        .decode_chars => sumCharacters(text),
        .str_byte_loop => countByteLoop(text, 'a' + @as(u8, @intCast(round % 26))),
        .find_text => std.mem.count(u8, text, "fmt h"),
        .crc32 => std.hash.Crc32.hash(text),
        .wyhash => @min(std.hash.Wyhash.hash(1, text), 1),
        .blake3 => first: {
            var hash: [32]u8 = undefined;
            std.crypto.hash.Blake3.hash(text, &hash, .{});
            break :first hash[0];
        },
        else => unreachable,
    };
}

/// What a workload that makes a new text out of `text` makes.
fn remade(gpa: Allocator, workload: Workload, text: []const u8) ![]u8 {
    return switch (workload) {
        .replace => std.mem.replaceOwned(u8, gpa, text, " ", "--"),
        .replace_text => std.mem.replaceOwned(u8, gpa, text, "ho", "HOLD"),
        .long_str_by_byte => longStrByByte(gpa, 100_000),
        else => unreachable,
    };
}

pub fn run(gpa: Allocator, workload: Workload, reps: u64) !u64 {
    var total: u64 = 0;
    switch (workload) {
        .push_formatted => return pushFormatted(gpa, reps),
        .push_formatted_two => return pushFormattedTwo(gpa, reps),
        .short_strs_by_byte => return shortStrsByByte(gpa, reps),
        .format_small_ints, .format_large_ints => {
            const numbers = try randomWords(gpa, 100_000, if (workload == .format_small_ints) 50 else 4);
            defer gpa.free(numbers);
            var out: std.ArrayList(u8) = .empty;
            defer out.deinit(gpa);
            for (0..reps) |_| try putNumbers(gpa, numbers, &out);
            return textDigest(out.items);
        },
        .format_floats => {
            const numbers = try randomWords(gpa, 100_000, 30);
            defer gpa.free(numbers);
            for (1..reps + 1) |round| {
                const made = try showFloats(gpa, numbers);
                defer gpa.free(made);
                total += if (round == reps) textDigest(made) else made.len;
            }
            return total;
        },
        else => {},
    }
    const text = try input(gpa, workload);
    defer gpa.free(text);
    switch (workload) {
        .split_lines, .split_words => for (1..reps + 1) |round| {
            var pieces = try if (workload == .split_lines) splitLines(gpa, text) else splitWords(gpa, text);
            defer pieces.deinit(gpa);
            total += if (round == reps) try piecesDigest(gpa, pieces.items) else pieces.items.len;
        },
        .copy_lines => for (1..reps + 1) |round| {
            const lines = try main.copyLines(gpa, text);
            defer main.freeStrings(gpa, lines);
            total += if (round == reps) try piecesDigest(gpa, lines) else lines.len;
        },
        .replace, .replace_text, .long_str_by_byte => for (1..reps + 1) |round| {
            const made = try remade(gpa, workload, text);
            defer gpa.free(made);
            total += if (round == reps) textDigest(made) else made.len;
        },
        .parse_small_ints, .parse_large_ints => for (0..reps) |_| {
            opaquePointer(text.ptr);
            total ^= try readNumbers(text);
        },
        .compare_eq, .compare_order, .clone_strs, .tally_words => return runStrings(gpa, workload, text, reps),
        else => for (0..reps) |round| {
            opaquePointer(text.ptr);
            total +%= try scan(workload, text, round);
        },
    }
    return total;
}

/// The workloads over a list of strings, here the lines of `text`.
fn runStrings(gpa: Allocator, workload: Workload, text: []const u8, reps: u64) !u64 {
    const strings = try main.copyLines(gpa, text);
    defer main.freeStrings(gpa, strings);
    var total: u64 = 0;
    switch (workload) {
        .tally_words => for (0..reps) |_| {
            total += try tallyWords(gpa, strings);
        },
        .clone_strs => for (1..reps + 1) |round| {
            const copy = try cloneStrings(gpa, strings);
            defer main.freeStrings(gpa, copy);
            total += if (round == reps) try piecesDigest(gpa, copy) else copy.len;
        },
        .compare_eq, .compare_order => {
            const other = try cloneStrings(gpa, strings);
            defer main.freeStrings(gpa, other);
            if (workload == .compare_order) std.mem.reverse([]u8, other);
            for (0..reps) |_| {
                opaquePointer(strings.ptr);
                total += if (workload == .compare_eq) countEqual(strings, other) else countLess(strings, other);
            }
        },
        else => unreachable,
    }
    return total;
}
