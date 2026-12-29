//! Digits of pi from a spigot over whole numbers of any size.

const std = @import("std");
const Big = std.math.big.int.Managed;
const game = @import("game.zig");

/// A digit is known once `low / below` and `high / below` agree on it.
const Spigot = struct {
    low: Big,
    high: Big,
    below: Big,
    k: u64 = 1,
    // Room for what's worked out on the way.
    a: Big,
    b: Big,
    c: Big,
    factor: Big,

    fn init(gpa: std.mem.Allocator) !Spigot {
        return .{
            .low = try .initSet(gpa, 4),
            .high = try .initSet(gpa, 3),
            .below = try .initSet(gpa, 1),
            .a = try .init(gpa),
            .b = try .init(gpa),
            .c = try .init(gpa),
            .factor = try .init(gpa),
        };
    }

    fn times(s: *Spigot, to: *Big, x: *const Big, n: u64) !void {
        try s.factor.set(n);
        try to.mul(x, &s.factor);
    }

    /// Takes in the next term of the series.
    fn produce(s: *Spigot) !void {
        try s.times(&s.a, &s.low, 2 * s.k - 1);
        try s.b.add(&s.high, &s.high);
        try s.times(&s.c, &s.low, s.k - 1);
        try s.low.add(&s.a, &s.b);
        try s.times(&s.a, &s.high, s.k + 2);
        try s.high.add(&s.a, &s.c);
        try s.times(&s.a, &s.below, 2 * s.k + 1);
        s.below.swap(&s.a);
        s.k += 1;
    }

    /// The next digit, when the terms so far settle it.
    fn settled(s: *Spigot) !?u8 {
        try s.a.divTrunc(&s.c, &s.low, &s.below);
        try s.b.divTrunc(&s.c, &s.high, &s.below);
        return if (s.a.eql(s.b)) try s.a.toInt(u8) else null;
    }

    /// Drops the digit in front.
    fn extract(s: *Spigot, digit: u8) !void {
        try s.times(&s.a, &s.below, @as(u64, digit) * 10);
        try s.times(&s.b, &s.low, 10);
        try s.low.sub(&s.b, &s.a);
        try s.times(&s.b, &s.high, 10);
        try s.high.sub(&s.b, &s.a);
    }
};

pub fn main(init: std.process.Init) !void {
    const n = try game.sizeArgument(init);
    // It lives as long as the program does.
    var spigot: Spigot = try .init(init.gpa);
    var buffer: [4096]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    const out = &stdout.interface;
    var found: u64 = 0;
    while (found < n) {
        const digit = try spigot.settled() orelse {
            try spigot.produce();
            continue;
        };
        try out.writeByte('0' + digit);
        found += 1;
        if (found % 10 == 0) try out.print("\t:{d}\n", .{found});
        try spigot.extract(digit);
    }
    if (n % 10 != 0) {
        try out.splatByteAll(' ', @intCast(10 - n % 10));
        try out.print("\t:{d}\n", .{n});
    }
    try out.flush();
}
