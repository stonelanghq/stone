//! The spectral norm of an infinite matrix, by the power method.

const std = @import("std");
const game = @import("game.zig");

/// The matrix's entry at row `i`, column `j`.
inline fn entry(i: u64, j: u64) f64 {
    return 1.0 / @as(f64, @floatFromInt((i + j) * (i + j + 1) / 2 + i + 1));
}

fn timesMatrix(v: []const f64, out: []f64) void {
    for (out, 0..) |*to, i| {
        var sum: f64 = 0;
        for (v, 0..) |x, j| sum += entry(i, j) * x;
        to.* = sum;
    }
}

fn timesTransposed(v: []const f64, out: []f64) void {
    for (out, 0..) |*to, i| {
        var sum: f64 = 0;
        for (v, 0..) |x, j| sum += entry(j, i) * x;
        to.* = sum;
    }
}

fn timesBoth(v: []const f64, between: []f64, out: []f64) void {
    timesMatrix(v, between);
    timesTransposed(between, out);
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
