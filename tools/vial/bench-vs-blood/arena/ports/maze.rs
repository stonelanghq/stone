//! LangArena's Maze::BFS in Rust, with the layout of Vial's program (../src/maze.blood): one list of cells that
//! hold each other's places in it. LangArena's own Rust program holds coordinates in a list of lists.
//!
//! rustc --edition 2021 -O -C target-cpu=x86-64-v3 maze.rs && ./maze 84
//!
//! 84 searches are the 70 of LangArena's run.js and its 14 to warm up. They print its checksum, 2906799.
use std::collections::VecDeque;
#[derive(Clone, Copy, PartialEq)]
enum Kind { Wall, Space, Start, Finish, Border }
fn walkable(k: Kind) -> bool { matches!(k, Kind::Space | Kind::Start | Kind::Finish) }
#[derive(Clone, Copy)]
struct Cell { kind: Kind, y: u32, x: u32, neighbors: [u32; 4] }
struct Maze { w: usize, h: usize, cells: Vec<Cell> }
struct Random(i64);
impl Random { fn below(&mut self, n: i64) -> usize { self.0 = (self.0 * 3877 + 29573) % 139968; (self.0 * n / 139968) as usize } }
impl Maze {
    fn new(w: usize, h: usize, random: &mut Random) -> Maze {
        let mut cells = Vec::with_capacity(w * h);
        for y in 0..h { for x in 0..w {
            let mut cell = Cell { kind: Kind::Border, y: y as u32, x: x as u32, neighbors: [0; 4] };
            if x > 0 && y > 0 && x < w - 1 && y < h - 1 {
                let at = (y * w + x) as u32;
                cell.kind = Kind::Wall;
                cell.neighbors = [at - w as u32, at + w as u32, at + 1, at - 1];
                for _ in 0..4 { let i = random.below(4); let j = random.below(4); cell.neighbors.swap(i, j); }
            }
            cells.push(cell);
        } }
        let mut m = Maze { w, h, cells };
        let (s, f) = (m.start() as usize, m.finish() as usize);
        m.cells[s].kind = Kind::Start;
        m.cells[f].kind = Kind::Finish;
        m
    }
    fn start(&self) -> u32 { (self.w + 1) as u32 }
    fn finish(&self) -> u32 { ((self.h - 2) * self.w + self.w - 2) as u32 }
    fn kind(&self, c: u32) -> Kind { self.cells[c as usize].kind }
    fn open_sides(&self, n: [u32; 4]) -> usize { n.iter().filter(|&&c| walkable(self.kind(c))).count() }
    fn dig(&mut self, start: u32) {
        let mut stack = vec![start];
        while let Some(c) = stack.pop() {
            let n = self.cells[c as usize].neighbors;
            if self.open_sides(n) != 1 { continue }
            self.cells[c as usize].kind = Kind::Space;
            for next in n { if self.kind(next) == Kind::Wall { stack.push(next) } }
        }
    }
    fn open_finish(&mut self, c: u32) {
        self.cells[c as usize].kind = Kind::Space;
        let n = self.cells[c as usize].neighbors;
        let walls: Vec<u32> = n.into_iter().filter(|&c| self.kind(c) == Kind::Wall).collect();
        if self.open_sides(n) > 1 { return }
        for next in walls { self.open_finish(next) }
    }
    fn generate(&mut self) {
        for n in self.cells[self.start() as usize].neighbors { if self.kind(n) == Kind::Wall { self.dig(n) } }
        for n in self.cells[self.finish() as usize].neighbors { if self.kind(n) == Kind::Wall { self.open_finish(n) } }
    }
}
#[derive(Clone, Copy)]
struct Reached { cell: u32, from: Option<u32> }
#[inline(never)]
fn search(maze: &Maze) -> Vec<u32> {
    let target = maze.finish();
    let mut visited = vec![false; maze.cells.len()];
    let mut steps = vec![Reached { cell: maze.start(), from: None }];
    let mut queue = VecDeque::new();
    visited[maze.start() as usize] = true;
    queue.push_back(0u32);
    while let Some(step) = queue.pop_front() {
        for next in maze.cells[steps[step as usize].cell as usize].neighbors {
            if next == target {
                let mut path = vec![target];
                let mut back = Some(step);
                while let Some(at) = back { path.push(steps[at as usize].cell); back = steps[at as usize].from; }
                path.reverse();
                return path;
            }
            if walkable(maze.kind(next)) && !visited[next as usize] {
                visited[next as usize] = true;
                queue.push_back(steps.len() as u32);
                steps.push(Reached { cell: next, from: Some(step) });
            }
        }
    }
    vec![]
}
fn main() {
    let mut maze = Maze::new(1400, 1400, &mut Random(42));
    maze.generate();
    let (mut sum, mut path) = (0u32, vec![]);
    for _ in 0..std::env::args().nth(1).unwrap().parse().unwrap() { path = search(&maze); sum = sum.wrapping_add(path.len() as u32); }
    let mid = maze.cells[path[path.len() / 2] as usize];
    eprintln!("{}", sum.wrapping_add(mid.x * mid.y));
}
