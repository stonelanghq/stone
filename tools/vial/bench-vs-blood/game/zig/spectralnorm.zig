//! The spectral norm of an infinite matrix, by the power method.

const std = @import("std");
const game = @import("game.zig");

/// The matrix's entry at row `i`, column `j` is 1 over this. `turned` swaps the matrix's rows and columns.
inline fn divisor(i: u64, j: u64, comptime turned: bool) f64 {
    const row = if (turned) j else i;
    return @floatFromInt((i + j) * (i + j + 1) / 2 + row + 1);
}

/// `out` is the matrix times `v`. It does two rows and two columns at a time, as the Rust program does, with a
/// sum for the even columns and one for the odd. An odd row or column at the end is done by itself.
fn times(v: []const f64, out: []f64, comptime turned: bool) void {
    var i: usize = 0;
    while (i + 2 <= out.len) : (i += 2) {
        var first: [2]f64 = .{ 0, 0 };
        var second: [2]f64 = .{ 0, 0 };
        var j: usize = 0;
        while (j + 2 <= v.len) : (j += 2) {
            for (0..2) |k| first[k] += v[j + k] / divisor(i, j + k, turned);
            for (0..2) |k| second[k] += v[j + k] / divisor(i + 1, j + k, turned);
        }
        if (j < v.len) {
            first[0] += v[j] / divisor(i, j, turned);
            second[0] += v[j] / divisor(i + 1, j, turned);
        }
        out[i] = first[0] + first[1];
        out[i + 1] = second[0] + second[1];
    }
    if (i < out.len) {
        var sum: f64 = 0;
        for (v, 0..) |x, j| sum += x / divisor(i, j, turned);
        out[i] = sum;
    }
}

fn timesBoth(v: []const f64, between: []f64, out: []f64) void {
    times(v, between, false);
    times(between, out, true);
}

pub fn main(init: std.process.Init) !void {
    const n = try game.sizeArgument(init);
    const gpa = init.gpa;
    const u = try gpa.alloc(f64, n);
    defer gpa.free(u);
    @memset(u, 1);
    const v = try gpa.alloc(f64, n);
    defer gpa.free(v);
    const between = try gpa.alloc(f64, n);
    defer gpa.free(between);
    for (0..10) |_| {
        timesBoth(u, between, v);
        timesBoth(v, between, u);
    }
    var uv: f64 = 0;
    var vv: f64 = 0;
    for (u, v) |x, y| {
        uv += x * y;
        vv += y * y;
    }
    var buffer: [64]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    try stdout.interface.print("{d:.9}\n", .{@sqrt(uv / vv)});
    try stdout.interface.flush();
}
