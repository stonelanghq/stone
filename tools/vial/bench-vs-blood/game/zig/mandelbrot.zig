//! Draws the Mandelbrot set as a portable bitmap, eight pixels at a time: one byte of output.

const std = @import("std");
const game = @import("game.zig");

const iterations = 50;

/// The byte for the eight pixels at `cr`, all in the row at `ci`. A bit is set for a point that stays
/// within 2 of the origin.
fn eightPixels(cr: [8]f64, ci: f64) u8 {
    var zr: [8]f64 = @splat(0);
    var zi: [8]f64 = @splat(0);
    var squared_r: [8]f64 = @splat(0);
    var squared_i: [8]f64 = @splat(0);
    var inside: u8 = 255;
    for (0..iterations / 5) |_| {
        for (0..5) |_| {
            for (&zr, &zi, &squared_r, &squared_i, cr) |*r, *i, *rr, *ii, c| {
                i.* = 2 * r.* * i.* + ci;
                r.* = rr.* - ii.* + c;
                rr.* = r.* * r.*;
                ii.* = i.* * i.*;
            }
        }
        inside = 0;
        for (squared_r, squared_i, 0..) |rr, ii, k| {
            if (rr + ii <= 4) inside |= @as(u8, 128) >> @intCast(k);
        }
        if (inside == 0) return 0;
    }
    return inside;
}

pub fn main(init: std.process.Init) !void {
    const n = try game.sizeArgument(init);
    const size: f64 = @floatFromInt(n);
    const columns = try init.gpa.alloc([8]f64, (n + 7) / 8);
    defer init.gpa.free(columns);
    for (columns, 0..) |*cr, byte| {
        for (cr, 0..) |*c, k| c.* = 2 * @as(f64, @floatFromInt(byte * 8 + k)) / size - 1.5;
    }
    var buffer: [8192]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    try stdout.interface.print("P4\n{d} {d}\n", .{ n, n });
    for (0..n) |y| {
        const ci = 2 * @as(f64, @floatFromInt(y)) / size - 1;
        for (columns) |cr| try stdout.interface.writeByte(eightPixels(cr, ci));
    }
    try stdout.interface.flush();
}
