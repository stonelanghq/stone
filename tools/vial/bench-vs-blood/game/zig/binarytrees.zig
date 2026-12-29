//! Allocates, walks and frees many perfect binary trees, one allocation per node.

const std = @import("std");
const Allocator = std.mem.Allocator;
const game = @import("game.zig");

/// A leaf has no children, but is as big as any other node.
const Tree = struct {
    left: ?*Tree,
    right: ?*Tree,

    fn grow(gpa: Allocator, depth: u64) Allocator.Error!*Tree {
        const tree = try gpa.create(Tree);
        tree.* = if (depth == 0) .{ .left = null, .right = null } else .{ .left = try grow(gpa, depth - 1), .right = try grow(gpa, depth - 1) };
        return tree;
    }

    fn count(tree: *const Tree) u64 {
        const left = tree.left orelse return 1;
        return 1 + left.count() + tree.right.?.count();
    }

    fn cut(tree: *Tree, gpa: Allocator) void {
        if (tree.left) |left| {
            left.cut(gpa);
            tree.right.?.cut(gpa);
        }
        gpa.destroy(tree);
    }
};

fn growAndCount(gpa: Allocator, depth: u64) !u64 {
    const tree = try Tree.grow(gpa, depth);
    defer tree.cut(gpa);
    return tree.count();
}

pub fn main(init: std.process.Init) !void {
    const gpa = init.gpa;
    const shallowest = 4;
    const deepest = @max(shallowest + 2, try game.sizeArgument(init));
    var buffer: [1024]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    const out = &stdout.interface;
    try out.print("stretch tree of depth {d}\t check: {d}\n", .{ deepest + 1, try growAndCount(gpa, deepest + 1) });
    const long_lived = try Tree.grow(gpa, deepest);
    defer long_lived.cut(gpa);
    var depth: u64 = shallowest;
    while (depth <= deepest) : (depth += 2) {
        const trees = @as(u64, 1) << @intCast(deepest - depth + shallowest);
        var nodes: u64 = 0;
        for (0..trees) |_| nodes += try growAndCount(gpa, depth);
        try out.print("{d}\t trees of depth {d}\t check: {d}\n", .{ trees, depth, nodes });
    }
    try out.print("long lived tree of depth {d}\t check: {d}\n", .{ deepest, long_lived.count() });
    try out.flush();
}
