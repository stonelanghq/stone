//! Arithmetic, indexing, calls and memory: the loops every program is made of.

const std = @import("std");
const Allocator = std.mem.Allocator;
const opaquePointer = std.mem.doNotOptimizeAway;
const randomWords = @import("main.zig").randomWords;

noinline fn sum(xs: []const u64) u64 {
    var total: u64 = 0;
    for (xs) |x| total += x;
    return total;
}

noinline fn addInto(a: []u64, b: []const u64) void {
    for (a, b) |*x, y| x.* += y;
}

noinline fn matmul(a: []const f64, b: []const f64, c: []f64, n: usize) void {
    for (0..n) |i| {
        for (0..n) |k| {
            const x = a[i * n + k];
            for (c[i * n ..][0..n], b[k * n ..][0..n]) |*to, y| to.* += x * y;
        }
    }
}

noinline fn sieve(gpa: Allocator, n: usize) !u64 {
    const prime = try gpa.alloc(bool, n + 1);
    defer gpa.free(prime);
    @memset(prime, true);
    var count: u64 = 0;
    for (2..n + 1) |i| {
        if (!prime[i]) continue;
        count += 1;
        var j = i * i;
        while (j <= n) : (j += i) prime[j] = false;
    }
    return count;
}

const Record = struct { a: u64, b: u64, c: u64 };

noinline fn pushRecords(gpa: Allocator, n: u64) !u64 {
    var records: std.ArrayList(Record) = .empty;
    defer records.deinit(gpa);
    for (0..n) |i| try records.append(gpa, .{ .a = i, .b = i + 1, .c = i + 2 });
    opaquePointer(records.items.ptr);
    var total: u64 = 0;
    for (records.items) |r| total += r.a + r.c;
    return total;
}

noinline fn fib(n: u64) u64 {
    return if (n < 2) n else fib(n - 1) + fib(n - 2);
}

const Tree = union(enum) {
    leaf,
    node: struct { left: *Tree, right: *Tree },

    fn grow(gpa: Allocator, depth: u64) Allocator.Error!*Tree {
        const tree = try gpa.create(Tree);
        tree.* = if (depth == 0) .leaf else .{ .node = .{ .left = try grow(gpa, depth - 1), .right = try grow(gpa, depth - 1) } };
        return tree;
    }

    fn count(tree: *const Tree) u64 {
        return switch (tree.*) {
            .leaf => 1,
            .node => |node| 1 + node.left.count() + node.right.count(),
        };
    }

    fn destroy(tree: *Tree, gpa: Allocator) void {
        switch (tree.*) {
            .leaf => {},
            .node => |node| {
                node.left.destroy(gpa);
                node.right.destroy(gpa);
            },
        }
        gpa.destroy(tree);
    }
};

fn growAndCount(gpa: Allocator, depth: u64) !u64 {
    const tree = try Tree.grow(gpa, depth);
    defer tree.destroy(gpa);
    return tree.count();
}

const Op = union(enum) { add: u64, xor: u64, shr: u6, jump_nz: usize, dec, halt };

noinline fn runVm(code: []const Op, n: u64) u64 {
    var acc: u64 = 1;
    var left = n;
    var pc: usize = 0;
    while (true) {
        switch (code[pc]) {
            .add => |k| {
                acc = (acc + k) & 1099511627775;
                pc += 1;
            },
            .xor => |k| {
                acc ^= k;
                pc += 1;
            },
            .shr => |k| {
                acc ^= acc >> k;
                pc += 1;
            },
            .jump_nz => |to| pc = if (left != 0) to else pc + 1,
            .dec => {
                left -= 1;
                pc += 1;
            },
            .halt => return acc,
        }
    }
}

noinline fn grid(gpa: Allocator, n: usize, rounds: u64) !u64 {
    const rows = try gpa.alloc([]u64, n);
    defer gpa.free(rows);
    for (rows, 0..) |*row, i| {
        row.* = try gpa.alloc(u64, n);
        @memset(row.*, i);
    }
    defer for (rows) |row| gpa.free(row);
    var total: u64 = 0;
    for (0..rounds) |_| {
        opaquePointer(rows.ptr);
        for (1..n - 1) |i| {
            for (1..n - 1) |j| total += rows[i - 1][j] + rows[i + 1][j] + rows[i][j - 1] + rows[i][j + 1];
        }
    }
    return total;
}

const Big = struct { a: u64, b: u64, c: u64, d: u64, e: u64, f: u64, g: u64, h: u64 };

noinline fn stepBig(x: Big, k: u64) Big {
    var stepped = x;
    stepped.a = x.b + k;
    stepped.h = x.a;
    return stepped;
}

noinline fn structCalls(n: u64) u64 {
    var x: Big = .{ .a = 1, .b = 2, .c = 3, .d = 4, .e = 5, .f = 6, .g = 7, .h = 8 };
    for (0..n) |i| x = stepBig(x, i & 7);
    opaquePointer(&x);
    return x.a + x.h;
}

noinline fn probeTable(gpa: Allocator, keys: []const u64, bits: u6) !u64 {
    const slots = try gpa.alloc(u64, @as(usize, 1) << bits);
    defer gpa.free(slots);
    @memset(slots, 0);
    const mask = slots.len - 1;
    var hits: u64 = 0;
    for (keys) |key| {
        var i = (key *% 11400714819323198485) >> @intCast(@as(u7, 64) - bits);
        while (slots[i] != 0 and slots[i] != key) i = (i + 1) & mask;
        if (slots[i] == key) hits += 1 else slots[i] = key;
    }
    return hits;
}

fn quick(v: []u64) void {
    if (v.len < 2) return;
    const pivot = v[v.len / 2];
    var i: usize = 0;
    var j = v.len - 1;
    while (true) {
        while (v[i] < pivot) i += 1;
        while (v[j] > pivot) j -= 1;
        if (i >= j) break;
        std.mem.swap(u64, &v[i], &v[j]);
        i += 1;
        j -= 1;
    }
    quick(v[0..i]);
    quick(v[i..]);
}

fn filled(comptime T: type, gpa: Allocator, n: usize, value: T) ![]T {
    const made = try gpa.alloc(T, n);
    @memset(made, value);
    return made;
}

pub const Workload = enum { sum, add_into, matmul, sieve, push_records, fib, trees, bytecode, nested_lists, struct_calls, hash_probe, quicksort };

pub fn run(gpa: Allocator, workload: Workload, reps: u64) !u64 {
    var total: u64 = 0;
    switch (workload) {
        .sum => {
            const xs = try randomWords(gpa, 100_000, 20);
            defer gpa.free(xs);
            for (0..reps) |_| {
                opaquePointer(xs.ptr);
                total +%= sum(xs);
            }
        },
        .add_into => {
            const sums = try filled(u64, gpa, 100_000, 0);
            defer gpa.free(sums);
            const xs = try randomWords(gpa, 100_000, 20);
            defer gpa.free(xs);
            for (0..reps) |_| addInto(sums, xs);
            return sums[77];
        },
        .matmul => {
            const a = try filled(f64, gpa, 40_000, 1.5);
            defer gpa.free(a);
            const b = try filled(f64, gpa, 40_000, 0.5);
            defer gpa.free(b);
            const c = try filled(f64, gpa, 40_000, 0);
            defer gpa.free(c);
            for (0..reps) |_| matmul(a, b, c, 200);
            return @intFromFloat(c[7]);
        },
        .sieve => for (0..reps) |_| {
            total += try sieve(gpa, 1_000_000);
        },
        .push_records => for (0..reps) |_| {
            total += try pushRecords(gpa, 300_000);
        },
        .fib => {
            var n: u64 = 30;
            for (0..reps) |_| {
                opaquePointer(&n);
                total += fib(n);
            }
        },
        .trees => for (0..reps) |_| {
            total += try growAndCount(gpa, 16);
        },
        .bytecode => return runVm(&.{ .{ .add = 7 }, .{ .xor = 12345 }, .{ .shr = 3 }, .dec, .{ .jump_nz = 0 }, .halt }, reps),
        .nested_lists => return grid(gpa, 500, reps),
        .struct_calls => return structCalls(reps),
        .hash_probe => {
            const keys = try randomWords(gpa, 500_000, 20);
            defer gpa.free(keys);
            for (0..reps) |_| total += try probeTable(gpa, keys, 20);
        },
        .quicksort => {
            const xs = try randomWords(gpa, 300_000, 20);
            defer gpa.free(xs);
            for (0..reps) |_| {
                const copy = try gpa.dupe(u64, xs);
                defer gpa.free(copy);
                quick(copy);
                total += copy[1000];
            }
        },
    }
    return total;
}
