//! Collections, sorting, callbacks, and structs and unions passed around by ordinary code.

const std = @import("std");
const Allocator = std.mem.Allocator;
const opaquePointer = std.mem.doNotOptimizeAway;
const main = @import("main.zig");
const randomWords = main.randomWords;

noinline fn pushBytes(gpa: Allocator, n: usize) !u64 {
    var bytes: std.ArrayList(u8) = .empty;
    defer bytes.deinit(gpa);
    for (0..n) |i| try bytes.append(gpa, @intCast(i & 127));
    return bytes.items.len + bytes.items[n / 2];
}

const Map = std.AutoHashMapUnmanaged(u64, u64);

noinline fn mapFill(gpa: Allocator, keys: []const u64) !Map {
    var map: Map = .empty;
    for (keys) |key| try map.put(gpa, key, key);
    return map;
}

noinline fn mapRead(map: *const Map, keys: []const u64) u64 {
    var total: u64 = 0;
    for (keys) |key| {
        if (map.get(key)) |value| total ^= value;
    }
    return total;
}

const Wide = struct {
    id: u64,
    xs: [15]u64,

    fn of(id: u64) Wide {
        return .{ .id = id, .xs = @splat(id) };
    }
};

const Shape = union(enum) { empty, box16: Wide, dot: struct { x: u64, y: u64 } };

const Account = struct { name: []const u8, hits: u64, last: u64 };

const Body = struct { p: [3]f64, v: [3]f64, m: f64 };

noinline fn matchPayload(shapes: []const Shape) u64 {
    var total: u64 = 0;
    for (shapes) |*shape| {
        switch (shape.*) {
            .empty => {},
            .box16 => |*w| total += w.id,
            .dot => |dot| total += dot.x + dot.y,
        }
    }
    return total;
}

noinline fn sumWide(wides: []const Wide) u64 {
    var total: u64 = 0;
    for (wides) |*wide| total += wide.id + wide.xs[3];
    return total;
}

noinline fn findWide(wides: []const Wide, id: u64) ?Wide {
    for (wides) |*wide| {
        if (wide.id == id) return wide.*;
    }
    return null;
}

noinline fn touch(accounts: []Account, ids: []const u64) void {
    for (ids) |i| {
        accounts[i].hits += 1;
        accounts[i].last = i;
    }
}

noinline fn histogram(bytes: []const u8) u64 {
    var counts: [256]u64 = @splat(0);
    for (bytes) |b| counts[b] += 1;
    var total: u64 = 0;
    for (counts, 0..) |count, i| total ^= count * i;
    return total;
}

noinline fn step(bodies: []Body, dt: f64) void {
    for (bodies, 0..) |*a, i| {
        for (bodies[i + 1 ..]) |*b| {
            const d = [3]f64{ a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2] };
            const r = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            const mag = dt / (r * @sqrt(r));
            for (&a.v, &b.v, d) |*av, *bv, dk| {
                av.* -= dk * b.m * mag;
                bv.* += dk * a.m * mag;
            }
        }
    }
    for (bodies) |*body| {
        for (&body.p, body.v) |*p, v| p.* += dt * v;
    }
}

noinline fn digit(b: u8) error{Bad}!u64 {
    return if (b < '0' or b > '9') error.Bad else b - '0';
}

/// Sets `bad` to where the first byte that isn't a digit was.
noinline fn failingCalls(digits: []const u8, bad: *usize) error{Bad}!u64 {
    var total: u64 = 0;
    for (digits, 0..) |b, i| {
        errdefer bad.* = i;
        total += try digit(b);
    }
    return total;
}

noinline fn triples(gpa: Allocator, xs: []const u64) ![]u64 {
    const made = try gpa.alloc(u64, xs.len);
    for (made, xs) |*to, x| to.* = x * 3;
    return made;
}

noinline fn apply(xs: []const u64, context: anytype) u64 {
    var total: u64 = 0;
    for (xs) |x| total ^= context.call(x);
    return total;
}

const Scramble = struct {
    reps: u64,

    fn call(self: Scramble, x: u64) u64 {
        return x *% self.reps ^ 5;
    }
};

noinline fn stackOps(gpa: Allocator, n: u64) !u64 {
    var stack: std.ArrayList(u64) = .empty;
    defer stack.deinit(gpa);
    var total: u64 = 0;
    for (0..n) |i| {
        try stack.append(gpa, i);
        try stack.append(gpa, i + 1);
        total += stack.pop().?;
        total += stack.pop().?;
    }
    return total;
}

noinline fn dequeOps(gpa: Allocator, n: u64) !u64 {
    var queue: std.Deque(u64) = .empty;
    defer queue.deinit(gpa);
    var total: u64 = 0;
    for (0..64) |i| try queue.pushBack(gpa, i);
    for (0..n) |i| {
        if (queue.popFront()) |x| total += x;
        try queue.pushBack(gpa, i);
    }
    return total;
}

const Row = struct {
    key: u64,
    a: u64,
    b: u64,

    fn lessThan(_: void, a: Row, b: Row) bool {
        return a.key < b.key;
    }

    fn bits(row: Row) u64 {
        return row.a;
    }
};

fn rows(gpa: Allocator, n: usize) ![]Row {
    const words = try randomWords(gpa, n, 1);
    defer gpa.free(words);
    const made = try gpa.alloc(Row, n);
    for (made, words) |*row, word| row.* = .{ .key = word, .a = word, .b = 1 };
    return made;
}

fn sorted(gpa: Allocator, n: usize) ![]u64 {
    const xs = try randomWords(gpa, n, 1);
    std.mem.sortUnstable(u64, xs, {}, std.sort.asc(u64));
    return xs;
}

/// `n` words in order but for one in a hundred.
fn nearlySorted(gpa: Allocator, n: usize) ![]u64 {
    const xs = try sorted(gpa, n);
    for (0..n / 100) |i| {
        const at = i * 100;
        std.mem.swap(u64, &xs[at], &xs[(xs[at] >> 3) % n]);
    }
    return xs;
}

/// The middle item, and in the last round every item, so one out of place changes the answer.
fn foldSorted(comptime T: type, total: u64, items: []const T, last: bool, bits: fn (T) u64) u64 {
    var folded = total +% bits(items[items.len / 2]);
    if (last) for (items) |item| {
        folded = folded *% 31 +% bits(item);
    };
    return folded;
}

/// Sorts a fresh copy of `xs` `reps` times, and frees `xs`.
fn sortNumbers(comptime T: type, gpa: Allocator, xs: []T, reps: u64) !u64 {
    defer gpa.free(xs);
    const bits = struct {
        fn of(x: T) u64 {
            return if (@typeInfo(T) == .float) @intFromFloat(x) else x;
        }
    }.of;
    var total: u64 = 0;
    for (1..reps + 1) |round| {
        const copy = try gpa.dupe(T, xs);
        defer gpa.free(copy);
        std.mem.sortUnstable(T, copy, {}, std.sort.asc(T));
        total = foldSorted(T, total, copy, round == reps, bits);
    }
    return total;
}

fn sortRows(gpa: Allocator, n: usize, reps: u64, stable: bool) !u64 {
    const all = try rows(gpa, n);
    defer gpa.free(all);
    var total: u64 = 0;
    for (1..reps + 1) |round| {
        const copy = try gpa.dupe(Row, all);
        defer gpa.free(copy);
        if (stable) std.mem.sort(Row, copy, {}, Row.lessThan) else std.mem.sortUnstable(Row, copy, {}, Row.lessThan);
        total = foldSorted(Row, total, copy, round == reps, Row.bits);
    }
    return total;
}

fn stringLessThan(_: void, a: []u8, b: []u8) bool {
    return std.mem.lessThan(u8, a, b);
}

fn stringBits(string: []u8) u64 {
    return main.textDigest(string);
}

fn sortStrings(gpa: Allocator, reps: u64) !u64 {
    const lines = try main.linesText(gpa, 50_000, 40);
    defer gpa.free(lines);
    const strings = try main.copyLines(gpa, lines);
    defer main.freeStrings(gpa, strings);
    var total: u64 = 0;
    for (1..reps + 1) |round| {
        const copy = try gpa.alloc([]u8, strings.len);
        for (copy, strings) |*to, string| to.* = try gpa.dupe(u8, string);
        defer main.freeStrings(gpa, copy);
        std.mem.sortUnstable([]u8, copy, {}, stringLessThan);
        total = foldSorted([]u8, total, copy, round == reps, stringBits);
    }
    return total;
}

/// `words` as numbers of type `T`; frees `words`.
fn converted(comptime T: type, gpa: Allocator, words: []u64) ![]T {
    defer gpa.free(words);
    const made = try gpa.alloc(T, words.len);
    for (made, words) |*to, word| to.* = if (@typeInfo(T) == .float) @floatFromInt(word) else @intCast(word);
    return made;
}

fn manyWide(gpa: Allocator, n: usize) ![]Wide {
    const all = try gpa.alloc(Wide, n);
    for (all, 0..) |*wide, i| wide.* = .of(i);
    return all;
}

pub const Workload = enum {
    push_bytes,
    push_byte_buffer,
    comprehension_16,
    comprehension_10000,
    closure,
    stack,
    deque,
    map_insert,
    map_read,
    match_payload,
    loop_wide_structs,
    return_wide_option,
    update_fields,
    histogram,
    nbody,
    failing_calls,
    sort_u64_1000,
    sort_u64,
    sort_u32,
    sort_f64,
    sort_u64_sorted,
    sort_u64_reversed,
    sort_f64_nearly,
    sort_strs,
    sort_by_1000,
    sort_by,
    sort_unstable_by_1000,
    sort_by_key,
};

fn runTriples(gpa: Allocator, n: usize, read: usize, reps: u64) !u64 {
    const xs = try randomWords(gpa, n, 20);
    defer gpa.free(xs);
    var total: u64 = 0;
    for (0..reps) |_| {
        const made = try triples(gpa, xs);
        defer gpa.free(made);
        total += made[read];
    }
    return total;
}

pub fn run(gpa: Allocator, workload: Workload, reps: u64) !u64 {
    var total: u64 = 0;
    switch (workload) {
        .push_bytes, .push_byte_buffer => for (0..reps) |_| {
            total += try pushBytes(gpa, 1_000_000);
        },
        .comprehension_16 => return runTriples(gpa, 16, 7, reps),
        .comprehension_10000 => return runTriples(gpa, 10_000, 77, reps),
        .closure => {
            const xs = try randomWords(gpa, 10_000, 20);
            defer gpa.free(xs);
            for (0..reps) |_| {
                opaquePointer(xs.ptr);
                total +%= apply(xs, Scramble{ .reps = reps });
            }
        },
        .stack => return stackOps(gpa, reps),
        .deque => return dequeOps(gpa, reps),
        .map_insert => {
            const keys = try randomWords(gpa, 100_000, 20);
            defer gpa.free(keys);
            for (0..reps) |_| {
                var map = try mapFill(gpa, keys);
                defer map.deinit(gpa);
                total += map.count();
            }
        },
        .map_read => {
            const keys = try randomWords(gpa, 100_000, 20);
            defer gpa.free(keys);
            var map = try mapFill(gpa, keys);
            defer map.deinit(gpa);
            for (0..reps) |_| {
                opaquePointer(&map);
                total +%= mapRead(&map, keys);
            }
        },
        .match_payload => {
            var shapes: std.ArrayList(Shape) = .empty;
            defer shapes.deinit(gpa);
            for (0..1000) |i| {
                try shapes.append(gpa, .empty);
                try shapes.append(gpa, .{ .box16 = .of(i) });
                try shapes.append(gpa, .{ .dot = .{ .x = i, .y = i } });
            }
            for (0..reps) |_| {
                opaquePointer(shapes.items.ptr);
                total += matchPayload(shapes.items);
            }
        },
        .loop_wide_structs => {
            const all = try manyWide(gpa, 500);
            defer gpa.free(all);
            for (0..reps) |_| {
                opaquePointer(all.ptr);
                total += sumWide(all);
            }
        },
        .return_wide_option => {
            const all = try manyWide(gpa, 8);
            defer gpa.free(all);
            for (0..reps) |i| {
                opaquePointer(all.ptr);
                if (findWide(all, i & 7)) |found| total += found.xs[2];
            }
        },
        .update_fields => {
            const accounts = try gpa.alloc(Account, 4096);
            defer gpa.free(accounts);
            for (accounts, 0..) |*account, i| account.* = .{ .name = "someone", .hits = 0, .last = i };
            const ids = try randomWords(gpa, 10_000, 52);
            defer gpa.free(ids);
            for (0..reps) |_| touch(accounts, ids);
            return accounts[7].hits;
        },
        .histogram => {
            const bytes = try converted(u8, gpa, try randomWords(gpa, 100_000, 56));
            defer gpa.free(bytes);
            for (0..reps) |_| {
                opaquePointer(bytes.ptr);
                total += histogram(bytes);
            }
        },
        .nbody => {
            var bodies: [5]Body = undefined;
            for (&bodies, 0..) |*body, i| {
                const x: f64 = @floatFromInt(i);
                body.* = .{ .p = .{ x, 1.5 * x, 0.5 }, .v = .{ 0.0, 0.1, 0.2 }, .m = 1.0 };
            }
            for (0..reps) |_| step(&bodies, 0.001);
            return @intFromFloat(@abs(bodies[0].p[0]) * 1000.0);
        },
        .failing_calls => {
            const digits = try gpa.alloc(u8, 100_000);
            defer gpa.free(digits);
            for (digits, 0..) |*to, i| to.* = '0' + @as(u8, @intCast(i % 10));
            var bad: usize = 0;
            for (0..reps) |_| {
                opaquePointer(digits.ptr);
                total += failingCalls(digits, &bad) catch bad;
            }
        },
        .sort_u64_1000 => return sortNumbers(u64, gpa, try randomWords(gpa, 1000, 1), reps),
        .sort_u64 => return sortNumbers(u64, gpa, try randomWords(gpa, 200_000, 1), reps),
        .sort_u64_sorted => return sortNumbers(u64, gpa, try sorted(gpa, 200_000), reps),
        .sort_u64_reversed => {
            const xs = try sorted(gpa, 200_000);
            std.mem.reverse(u64, xs);
            return sortNumbers(u64, gpa, xs, reps);
        },
        .sort_u32 => return sortNumbers(u32, gpa, try converted(u32, gpa, try randomWords(gpa, 200_000, 33)), reps),
        .sort_f64 => return sortNumbers(f64, gpa, try converted(f64, gpa, try randomWords(gpa, 200_000, 1)), reps),
        .sort_f64_nearly => return sortNumbers(f64, gpa, try converted(f64, gpa, try nearlySorted(gpa, 1000)), reps),
        .sort_strs => return sortStrings(gpa, reps),
        .sort_by_1000 => return sortRows(gpa, 1000, reps, true),
        .sort_by, .sort_by_key => return sortRows(gpa, 200_000, reps, true),
        .sort_unstable_by_1000 => return sortRows(gpa, 1000, reps, false),
    }
    return total;
}
