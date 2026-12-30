//! Models the orbits of the Jovian planets with a simple symplectic integrator.

const std = @import("std");
const game = @import("game.zig");

const days_per_year = 365.24;
const solar_mass = 4.0 * std.math.pi * std.math.pi;

const Body = struct {
    p: [3]f64,
    v: [3]f64,
    mass: f64,

    fn of(p: [3]f64, v: [3]f64, mass: f64) Body {
        return .{ .p = p, .v = .{ v[0] * days_per_year, v[1] * days_per_year, v[2] * days_per_year }, .mass = mass * solar_mass };
    }
};

/// The Sun, Jupiter, Saturn, Uranus and Neptune, with the Sun moving so that the momenta cancel out.
fn solarSystem() [5]Body {
    var bodies = [5]Body{
        .of(.{ 0, 0, 0 }, .{ 0, 0, 0 }, 1),
        .of(.{ 4.84143144246472090e+00, -1.16032004402742839e+00, -1.03622044471123109e-01 }, .{ 1.66007664274403694e-03, 7.69901118419740425e-03, -6.90460016972063023e-05 }, 9.54791938424326609e-04),
        .of(.{ 8.34336671824457987e+00, 4.12479856412430479e+00, -4.03523417114321381e-01 }, .{ -2.76742510726862411e-03, 4.99852801234917238e-03, 2.30417297573763929e-05 }, 2.85885980666130812e-04),
        .of(.{ 1.28943695621391310e+01, -1.51111514016986312e+01, -2.23307578892655734e-01 }, .{ 2.96460137564761618e-03, 2.37847173959480950e-03, -2.96589568540237556e-05 }, 4.36624404335156298e-05),
        .of(.{ 1.53796971148509165e+01, -2.59193146099879641e+01, 1.79258772950371181e-01 }, .{ 2.68067772490389322e-03, 1.62824170038242295e-03, -9.51592254519715870e-05 }, 5.15138902046611451e-05),
    };
    for (0..3) |k| {
        var momentum: f64 = 0;
        for (bodies) |b| momentum += b.v[k] * b.mass;
        bodies[0].v[k] = -momentum / solar_mass;
    }
    return bodies;
}

fn energy(bodies: *const [5]Body) f64 {
    var e: f64 = 0;
    for (bodies, 0..) |a, i| {
        e += 0.5 * a.mass * (a.v[0] * a.v[0] + a.v[1] * a.v[1] + a.v[2] * a.v[2]);
        for (bodies[i + 1 ..]) |b| {
            const d = [3]f64{ a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2] };
            e -= a.mass * b.mass / @sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
        }
    }
    return e;
}

fn advance(bodies: *[5]Body, dt: f64) void {
    inline for (0..5) |i| {
        inline for (i + 1..5) |j| {
            const a = &bodies[i];
            const b = &bodies[j];
            const d = [3]f64{ a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2] };
            const squared = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
            const mag = dt / (squared * @sqrt(squared));
            const from_b = b.mass * mag;
            const from_a = a.mass * mag;
            inline for (0..3) |k| {
                a.v[k] -= d[k] * from_b;
                b.v[k] += d[k] * from_a;
            }
        }
    }
    for (bodies) |*body| {
        for (&body.p, body.v) |*p, v| p.* += dt * v;
    }
}

pub fn main(init: std.process.Init) !void {
    var buffer: [64]u8 = undefined;
    var stdout = std.Io.File.stdout().writerStreaming(init.io, &buffer);
    var bodies = solarSystem();
    try stdout.interface.print("{d:.9}\n", .{energy(&bodies)});
    for (0..try game.sizeArgument(init)) |_| advance(&bodies, 0.01);
    try stdout.interface.print("{d:.9}\n", .{energy(&bodies)});
    try stdout.interface.flush();
}
