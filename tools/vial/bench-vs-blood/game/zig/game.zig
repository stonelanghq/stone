//! What the Benchmarks Game's programs in Zig share. The game has no Zig entries, so these follow the
//! Vial ones beside them.

const std = @import("std");
const Io = std.Io;

pub fn sizeArgument(init: std.process.Init) !u64 {
    const args = try init.minimal.args.toSlice(init.arena.allocator());
    return if (args.len > 1) std.fmt.parseInt(u64, args[1], 10) else 0;
}

/// The sequences of a FASTA file on stdin, one line at a time.
pub const Lines = struct {
    reader: Io.File.Reader,

    pub fn open(io: Io, buffer: []u8) Lines {
        return .{ .reader = Io.File.stdin().readerStreaming(io, buffer) };
    }

    pub fn next(lines: *Lines) !?[]const u8 {
        return lines.reader.interface.takeDelimiter('\n');
    }
};
