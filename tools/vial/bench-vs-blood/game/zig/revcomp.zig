//! Writes the reverse complement of every DNA sequence on stdin.

const std = @import("std");
const game = @import("game.zig");

const line_len = 60;

/// The code that pairs with each letter, whichever its case.
const complements = table: {
    var table: [256]u8 = @splat(0);
    for ("ACGTUMRWSYKVHDBN", "TGCAAKYWSRMBDHVN") |letter, pair| {
        table[letter] = pair;
        table[std.ascii.toLower(letter)] = pair;
    }
    break :table table;
};

fn writeComplement(out: *std.Io.Writer, sequence: []const u8) !void {
    var line: [line_len + 1]u8 = undefined;
    var end = sequence.len;
    while (end > 0) {
        const width = @min(end, line_len);
        for (line[0..width], 1..) |*to, back| to.* = complements[sequence[end - back]];
        line[width] = '\n';
        try out.writeAll(line[0 .. width + 1]);
        end -= width;
    }
}

pub fn main(init: std.process.Init) !void {
    const gpa = init.gpa;
    var in_buffer: [65536]u8 = undefined;
    var lines: game.Lines = .open(init.io, &in_buffer);
    var out_buffer: [65536]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &out_buffer);
    const out = &stdout.interface;
    var sequence: std.ArrayList(u8) = .empty;
    defer sequence.deinit(gpa);
    while (try lines.next()) |line| {
        if (std.mem.startsWith(u8, line, ">")) {
            try writeComplement(out, sequence.items);
            sequence.clearRetainingCapacity();
            try out.print("{s}\n", .{line});
        } else {
            try sequence.appendSlice(gpa, line);
        }
    }
    try writeComplement(out, sequence.items);
    try out.flush();
}
