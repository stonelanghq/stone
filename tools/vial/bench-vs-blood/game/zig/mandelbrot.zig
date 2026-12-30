//! Draws the Mandelbrot set as a portable bitmap, eight pixels at a time: one byte of output.

const std = @import("std");
const game = @import("game.zig");

/// Eight points of one row, and the squares of their parts.
const Eight = struct {
    r: [8]f64 = @splat(0),
    i: [8]f64 = @splat(0),
    squared_r: [8]f64 = @splat(0),
    squared_i: [8]f64 = @splat(0),

    inline fn step(z: *Eight, cr: [8]f64, ci: f64) void {
        for (&z.r, &z.i, &z.squared_r, &z.squared_i, cr) |*r, *i, *rr, *ii, c| {
            i.* = 2 * r.* * i.* + ci;
            r.* = rr.* - ii.* + c;
            rr.* = r.* * r.*;
            ii.* = i.* * i.*;
        }
    }
};

/// The byte for the eight pixels at `cr`, all in the row at `ci`. A bit is set for a point that stays within
/// 2 of the origin for 50 steps. As in the Rust program, a look every 4 steps stops once all eight are out,
/// and there's no look when `before`, the byte to the left, has a pixel inside: these are likely to have one too.
fn eightPixels(cr: [8]f64, ci: f64, before: u8) u8 {
    var z: Eight = .{};
    z.step(cr, ci);
    for (0..12) |_| {
        for (0..4) |_| z.step(cr, ci);
        if (before == 0) {
            var near: u8 = 0;
            for (z.squared_r, z.squared_i) |rr, ii| near |= @intFromBool(rr + ii <= 4);
            if (near == 0) return 0;
        }
    }
    z.step(cr, ci);
    var inside: u8 = 0;
    for (z.squared_r, z.squared_i, 0..) |rr, ii, k| {
        if (rr + ii <= 4) inside |= @as(u8, 1) << @intCast(k);
    }
    return inside;
}

pub fn main(init: std.process.Init) !void {
    const n = try game.sizeArgument(init);
    const size: f64 = @floatFromInt(n);
    const columns = try init.gpa.alloc([8]f64, (n + 7) / 8);
    defer init.gpa.free(columns);
    for (columns, 0..) |*cr, byte| {
        // From right to left: the leftmost pixel is a byte's highest bit.
        for (0..8) |k| cr[7 - k] = 2 * @as(f64, @floatFromInt(byte * 8 + k)) / size - 1.5;
    }
    var buffer: [8192]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    try stdout.interface.print("P4\n{d} {d}\n", .{ n, n });
    for (0..n) |y| {
        const ci = 2 * @as(f64, @floatFromInt(y)) / size - 1;
        var byte: u8 = 0;
        for (columns) |cr| {
            byte = eightPixels(cr, ci, byte);
            try stdout.interface.writeByte(byte);
        }
    }
    try stdout.interface.flush();
}
