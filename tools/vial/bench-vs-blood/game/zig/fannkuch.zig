//! Flips prefixes of every permutation of 1 to n until its first number is 1, and keeps the most flips.

const std = @import("std");
const game = @import("game.zig");

const most_numbers = 16;

/// The flip that would bring 1 to the front is counted and not made, as in the Rust and C programs.
fn countFlips(start: [most_numbers]u8) i64 {
    var perm = start;
    var first = perm[0];
    if (first == 0) return 0;
    var flips: i64 = 1;
    while (perm[first] != 0) : (flips += 1) {
        const next = perm[first];
        perm[first] = first;
        std.mem.reverse(u8, perm[1..first]);
        first = next;
    }
    return flips;
}

const Result = struct { checksum: i64, most: i64 };

fn fannkuch(n: usize) Result {
    var perm: [most_numbers]u8 = undefined;
    for (&perm, 0..) |*to, i| to.* = @intCast(i);
    var count: [most_numbers]usize = undefined;
    var result: Result = .{ .checksum = 0, .most = 0 };
    var even = true;
    var r = n;
    while (true) {
        while (r != 1) : (r -= 1) count[r - 1] = r;
        const flips = countFlips(perm);
        result.most = @max(result.most, flips);
        result.checksum += if (even) flips else -flips;
        even = !even;
        while (true) : (r += 1) {
            if (r == n) return result;
            std.mem.rotate(u8, perm[0 .. r + 1], 1);
            count[r] -= 1;
            if (count[r] > 0) break;
        }
    }
}

pub fn main(init: std.process.Init) !void {
    const n = std.math.clamp(try game.sizeArgument(init), 1, most_numbers);
    const result = fannkuch(n);
    var buffer: [64]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    try stdout.interface.print("{d}\nPfannkuchen({d}) = {d}\n", .{ result.checksum, n, result.most });
    try stdout.interface.flush();
}
