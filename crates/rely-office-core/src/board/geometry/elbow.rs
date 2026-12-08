// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Elbow routes: runs of horizontal and vertical segments that leave and enter the objects they
//! join at right angles and go around them.
//!
//! - An end attached to a side leaves it straight for [`CONNECTOR_STUB`] units, or for half the
//!   gap to the other object when that is less. An end attached to a centre leaves from the side
//!   facing the other end: right or left when the other end lies more across than up or down
//!   (the switch is at 45 degrees), top or bottom when not.
//! - The simple route comes first: through the middle between the two stubs when both leave along
//!   the same axis, at one corner when they do not. It is kept when it crosses neither object,
//!   never doubles back on itself and has at most five segments.
//! - Otherwise the route goes around: the fewest turns, then the shortest, over the lines through
//!   the stubs, along the sides of each object grown by its stubs and halfway across a gap
//!   between the objects, clear of the grown boxes where it can be and of the objects where not.
//!   A route enters its target from outside, against the side's direction.
//!
//! Only the two objects a connector joins are avoided, as the box each covers once turned. An
//! object that holds a stub, because the two overlap or touch, is not avoided.

use std::cmp::Reverse;
use std::collections::BinaryHeap;

use super::{CONNECTOR_STUB, RouteEnd, anchor_point, centre, tidy, turn, turned_extent};
use crate::board::model::{Anchor, Bounds, Point};

/// The most segments a route has.
const MAX_SEGMENTS: usize = 5;

/// How close two coordinates are to count as the same.
const EPSILON: f64 = 1e-6;

/// One end of an elbow route, resolved: where it is, the axis it leaves along and the end of its
/// stub.
#[derive(Debug, Clone, Copy)]
struct Side {
    point: Point,
    direction: Option<Heading>,
    stub: Point,
}

/// A direction along an axis. Board `y` grows downwards.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Heading {
    Right,
    Left,
    Down,
    Up,
}

impl Heading {
    const ALL: [Self; 4] = [Self::Right, Self::Left, Self::Down, Self::Up];

    /// A direction snapped to the nearest axis: a turned object's side still leaves along one.
    fn of(direction: Point) -> Option<Self> {
        if direction.x == 0.0 && direction.y == 0.0 {
            None
        } else if direction.x.abs() >= direction.y.abs() {
            Some(if direction.x > 0.0 {
                Self::Right
            } else {
                Self::Left
            })
        } else {
            Some(if direction.y > 0.0 {
                Self::Down
            } else {
                Self::Up
            })
        }
    }

    fn vector(self) -> Point {
        match self {
            Self::Right => Point { x: 1.0, y: 0.0 },
            Self::Left => Point { x: -1.0, y: 0.0 },
            Self::Down => Point { x: 0.0, y: 1.0 },
            Self::Up => Point { x: 0.0, y: -1.0 },
        }
    }

    fn opposite(self) -> Self {
        match self {
            Self::Right => Self::Left,
            Self::Left => Self::Right,
            Self::Down => Self::Up,
            Self::Up => Self::Down,
        }
    }

    fn horizontal(self) -> bool {
        matches!(self, Self::Right | Self::Left)
    }

    fn index(self) -> usize {
        match self {
            Self::Right => 0,
            Self::Left => 1,
            Self::Down => 2,
            Self::Up => 3,
        }
    }
}

/// The elbow route between two ends, before rounding: always both ends, even when they meet.
pub(super) fn route(start: RouteEnd, end: RouteEnd) -> Vec<Point> {
    let points = choose(start, end);
    if points.len() < 2 {
        return vec![start.point, end.point];
    }
    points
}

fn choose(start: RouteEnd, end: RouteEnd) -> Vec<Point> {
    let start_extent = extent(start);
    let end_extent = extent(end);
    let start_room = room(start_extent, end_extent);
    let end_room = room(end_extent, start_extent);
    let (start_toward, end_toward) = (reference(end), reference(start));
    let start = side(start, start_toward, start_room);
    let end = side(end, end_toward, end_room);
    let boxes: Vec<Bounds> = [start_extent, end_extent].into_iter().flatten().collect();
    // A box that holds a stub is avoided as it is, not grown, and not at all when it holds one as
    // it is.
    let free = |extent: &Bounds| !holds(*extent, start.stub) && !holds(*extent, end.stub);
    let solid: Vec<Bounds> = boxes.iter().copied().filter(free).collect();
    let simple = simple(start, end);
    if fits(&simple, &solid) {
        return simple;
    }
    let grown: Vec<Bounds> = [
        start_extent.map(|extent| (extent, start_room)),
        end_extent.map(|extent| (extent, end_room)),
    ]
    .into_iter()
    .flatten()
    .filter_map(|(extent, room)| [spread(extent, room), extent].into_iter().find(free))
    .collect();
    // Clear of both objects by their room where there is a way, touching them where not.
    around(start, end, &grown, &grown)
        .or_else(|| around(start, end, &grown, &solid))
        .unwrap_or(simple)
}

/// The box an end's object covers, none for a free end.
fn extent(end: RouteEnd) -> Option<Bounds> {
    end.object
        .map(|object| turned_extent(object.bounds, object.rotation))
}

/// How far a route keeps from each side of `extent`, by [`Heading::index`]: a stub's length, or
/// half the gap to `other` where that is less, so two close objects share the gap between them.
fn room(extent: Option<Bounds>, other: Option<Bounds>) -> [f64; 4] {
    let mut room = [CONNECTOR_STUB; 4];
    if let (Some(extent), Some(other)) = (extent, other) {
        let gaps = [
            other.x - (extent.x + extent.width),
            extent.x - (other.x + other.width),
            other.y - (extent.y + extent.height),
            extent.y - (other.y + other.height),
        ];
        for (room, gap) in room.iter_mut().zip(gaps) {
            if gap >= 0.0 {
                *room = room.min(gap / 2.0);
            }
        }
    }
    room
}

/// `extent` grown by its room on each side.
fn spread(extent: Bounds, room: [f64; 4]) -> Bounds {
    let [right, left, down, up] = room;
    Bounds {
        x: extent.x - left,
        y: extent.y - up,
        width: extent.width + left + right,
        height: extent.height + up + down,
    }
}

/// Where an end's object is, or the end itself when it is free: what the other end faces.
fn reference(end: RouteEnd) -> Point {
    end.object.map_or(end.point, |object| centre(object.bounds))
}

fn side(end: RouteEnd, toward: Point, room: [f64; 4]) -> Side {
    let (point, direction) = match (end.direction, end.object) {
        (Some(direction), _) => (end.point, Heading::of(direction)),
        (None, Some(object)) => {
            let middle = centre(object.bounds);
            let facing = Heading::of(Point {
                x: toward.x - middle.x,
                y: toward.y - middle.y,
            });
            match facing {
                Some(facing) => {
                    let anchor = facing_anchor(object.rotation, facing);
                    let out = turn(anchor_direction(anchor), object.rotation);
                    (
                        anchor_point(object.bounds, object.rotation, anchor),
                        Heading::of(out),
                    )
                }
                // The other end is on the centre: no side faces it.
                None => (end.point, None),
            }
        }
        (None, None) => (end.point, None),
    };
    let stub = direction.map_or(point, |direction| {
        let out = direction.vector();
        let length = room[direction.index()];
        Point {
            x: point.x + out.x * length,
            y: point.y + out.y * length,
        }
    });
    Side {
        point,
        direction,
        stub,
    }
}

/// The side anchor of an object turned by `rotation` degrees that leaves most along `facing`.
fn facing_anchor(rotation: f64, facing: Heading) -> Anchor {
    let want = facing.vector();
    let along = |anchor: Anchor| {
        let out = turn(anchor_direction(anchor), rotation);
        out.x * want.x + out.y * want.y
    };
    [Anchor::Right, Anchor::Left, Anchor::Bottom, Anchor::Top]
        .into_iter()
        .reduce(|best, anchor| {
            if along(anchor) > along(best) + EPSILON {
                anchor
            } else {
                best
            }
        })
        .unwrap_or(Anchor::Right)
}

fn anchor_direction(anchor: Anchor) -> Point {
    match anchor {
        Anchor::Top => Point { x: 0.0, y: -1.0 },
        Anchor::Right => Point { x: 1.0, y: 0.0 },
        Anchor::Bottom => Point { x: 0.0, y: 1.0 },
        Anchor::Left => Point { x: -1.0, y: 0.0 },
        Anchor::Center => Point { x: 0.0, y: 0.0 },
    }
}

/// The route with at most two turns between the stubs.
fn simple(start: Side, end: Side) -> Vec<Point> {
    let from = start.stub;
    let to = end.stub;
    let across = (to.x - from.x).abs() >= (to.y - from.y).abs();
    let horizontal = |side: Side| side.direction.map_or(across, Heading::horizontal);
    let mut points = vec![start.point, from];
    match (horizontal(start), horizontal(end)) {
        (true, true) => {
            let middle = f64::midpoint(from.x, to.x);
            points.push(Point {
                x: middle,
                y: from.y,
            });
            points.push(Point { x: middle, y: to.y });
        }
        (false, false) => {
            let middle = f64::midpoint(from.y, to.y);
            points.push(Point {
                x: from.x,
                y: middle,
            });
            points.push(Point { x: to.x, y: middle });
        }
        (true, false) => points.push(Point { x: to.x, y: from.y }),
        (false, true) => points.push(Point { x: from.x, y: to.y }),
    }
    points.push(to);
    points.push(end.point);
    tidy(points)
}

/// Whether a route has at most [`MAX_SEGMENTS`] segments, never turns straight back and crosses
/// none of `obstacles`.
fn fits(points: &[Point], obstacles: &[Bounds]) -> bool {
    if points.len() > MAX_SEGMENTS + 1 {
        return false;
    }
    let doubles_back = points.windows(3).any(|three| {
        let first = (three[1].x - three[0].x, three[1].y - three[0].y);
        let second = (three[2].x - three[1].x, three[2].y - three[1].y);
        let cross = first.0 * second.1 - first.1 * second.0;
        let forward = first.0 * second.0 + first.1 * second.1;
        cross.abs() < EPSILON && forward < 0.0
    });
    !doubles_back
        && points.windows(2).all(|pair| {
            obstacles
                .iter()
                .all(|obstacle| !crosses(pair[0], pair[1], *obstacle))
        })
}

/// Whether `point` is strictly inside `bounds`.
fn holds(bounds: Bounds, point: Point) -> bool {
    point.x > bounds.x + EPSILON
        && point.x < bounds.x + bounds.width - EPSILON
        && point.y > bounds.y + EPSILON
        && point.y < bounds.y + bounds.height - EPSILON
}

/// Whether the segment from `a` to `b` runs through the inside of `bounds`; running along its
/// outline does not count.
fn crosses(a: Point, b: Point, bounds: Bounds) -> bool {
    let left = a.x.min(b.x).max(bounds.x);
    let right = a.x.max(b.x).min(bounds.x + bounds.width);
    let top = a.y.min(b.y).max(bounds.y);
    let bottom = a.y.max(b.y).min(bounds.y + bounds.height);
    // The part of the segment's box inside the bounds, which is the segment itself for one
    // along an axis.
    let inside_x = if (a.x - b.x).abs() < EPSILON {
        a.x > bounds.x + EPSILON && a.x < bounds.x + bounds.width - EPSILON
    } else {
        right - left > EPSILON
    };
    let inside_y = if (a.y - b.y).abs() < EPSILON {
        a.y > bounds.y + EPSILON && a.y < bounds.y + bounds.height - EPSILON
    } else {
        bottom - top > EPSILON
    };
    inside_x && inside_y
}

/// The lines a route around the objects may run along, sorted, each once: through the stubs,
/// halfway between them, along the sides of each grown box, and halfway across a gap between the
/// boxes, the only line kept inside the gap.
fn lanes(
    from: f64,
    to: f64,
    boxes: &[Bounds],
    low: fn(Bounds) -> f64,
    size: fn(Bounds) -> f64,
) -> Vec<f64> {
    let mut gaps = Vec::new();
    for first in boxes {
        for second in boxes {
            let gap_start = low(*first) + size(*first);
            let gap_end = low(*second);
            if gap_start < gap_end {
                gaps.push((gap_start, gap_end));
            }
        }
    }
    let mut lanes = vec![f64::midpoint(from, to)];
    for extent in boxes {
        lanes.push(low(*extent));
        lanes.push(low(*extent) + size(*extent));
    }
    lanes.retain(|lane| {
        !gaps
            .iter()
            .any(|(start, end)| *lane > *start + EPSILON && *lane < *end - EPSILON)
    });
    lanes.extend([from, to]);
    lanes.extend(gaps.iter().map(|(start, end)| f64::midpoint(*start, *end)));
    lanes.retain(|lane| lane.is_finite());
    lanes.sort_by(f64::total_cmp);
    lanes.dedup_by(|later, earlier| (*later - *earlier).abs() < EPSILON);
    lanes
}

/// The best way found so far to a state of the search: its turns, its length and the state before.
#[derive(Debug, Clone, Copy)]
struct Reached {
    turns: u32,
    length: f64,
    previous: Option<usize>,
}

/// The crossings of the lanes a route may run along. A state of the search is a crossing and the
/// heading the route arrived in: one of four, or none at the start of a free end.
struct Grid {
    xs: Vec<f64>,
    ys: Vec<f64>,
}

impl Grid {
    const HEADINGS: usize = 5;

    fn crossing(&self, at: Point) -> Option<usize> {
        let find = |lanes: &[f64], value: f64| {
            lanes.iter().position(|lane| (lane - value).abs() < EPSILON)
        };
        Some(find(&self.xs, at.x)? * self.ys.len() + find(&self.ys, at.y)?)
    }

    fn position(&self, crossing: usize) -> Point {
        Point {
            x: self.xs[crossing / self.ys.len()],
            y: self.ys[crossing % self.ys.len()],
        }
    }

    /// The next crossing from `crossing` along `heading`, if the grid goes on.
    fn next(&self, crossing: usize, heading: Heading) -> Option<usize> {
        let rows = self.ys.len();
        let (column, row) = (crossing / rows, crossing % rows);
        match heading {
            Heading::Right => (column + 1 < self.xs.len()).then(|| crossing + rows),
            Heading::Left => column.checked_sub(1).map(|_| crossing - rows),
            Heading::Down => (row + 1 < rows).then(|| crossing + 1),
            Heading::Up => row.checked_sub(1).map(|_| crossing - 1),
        }
    }

    fn state(crossing: usize, heading: Option<Heading>) -> usize {
        crossing * Self::HEADINGS + heading.map_or(4, Heading::index)
    }

    fn heading(state: usize) -> Option<Heading> {
        Heading::ALL.get(state % Self::HEADINGS).copied()
    }

    /// The best way to every state from `begin`, turning as little as possible, then going the
    /// shortest way, never through `obstacles` and never straight back.
    fn search(&self, begin: usize, obstacles: &[Bounds]) -> Vec<Option<Reached>> {
        let mut reached: Vec<Option<Reached>> =
            vec![None; self.xs.len() * self.ys.len() * Self::HEADINGS];
        reached[begin] = Some(Reached {
            turns: 0,
            length: 0.0,
            previous: None,
        });
        let mut queue = BinaryHeap::new();
        // Lengths are never negative, so the order of their bits is the order of the numbers.
        queue.push(Reverse((0_u32, 0.0_f64.to_bits(), begin)));
        while let Some(Reverse((turns, length_bits, current))) = queue.pop() {
            let Some(best) = reached[current]
                .filter(|best| best.turns == turns && best.length.to_bits() == length_bits)
            else {
                continue;
            };
            let crossing = current / Self::HEADINGS;
            let heading = Self::heading(current);
            let here = self.position(crossing);
            for next_heading in Heading::ALL {
                if heading == Some(next_heading.opposite()) {
                    continue;
                }
                let Some(next) = self.next(crossing, next_heading) else {
                    continue;
                };
                let there = self.position(next);
                if obstacles
                    .iter()
                    .any(|obstacle| crosses(here, there, *obstacle))
                {
                    continue;
                }
                let candidate = Reached {
                    turns: turns
                        + u32::from(heading.is_some_and(|heading| heading != next_heading)),
                    length: best.length + (there.x - here.x).abs() + (there.y - here.y).abs(),
                    previous: Some(current),
                };
                let target = Self::state(next, Some(next_heading));
                let better = reached[target].is_none_or(|known| {
                    (candidate.turns, candidate.length) < (known.turns, known.length)
                });
                if better {
                    reached[target] = Some(candidate);
                    queue.push(Reverse((
                        candidate.turns,
                        candidate.length.to_bits(),
                        target,
                    )));
                }
            }
        }
        reached
    }
}

/// The route around `obstacles` with the fewest turns, then the shortest, along the lanes of
/// the grown `boxes`; `None` when there is none.
fn around(start: Side, end: Side, boxes: &[Bounds], obstacles: &[Bounds]) -> Option<Vec<Point>> {
    let grid = Grid {
        xs: lanes(start.stub.x, end.stub.x, boxes, |b| b.x, |b| b.width),
        ys: lanes(start.stub.y, end.stub.y, boxes, |b| b.y, |b| b.height),
    };
    let first = grid.crossing(start.stub)?;
    let last = grid.crossing(end.stub)?;
    if first == last {
        return None;
    }
    let reached = grid.search(Grid::state(first, start.direction), obstacles);
    // The route enters the target against the side's direction, a last turn when it arrives in
    // another heading; arriving in the side's own direction would come from inside.
    let entering = end.direction.map(Heading::opposite);
    let (finish, _) = Heading::ALL
        .into_iter()
        .filter(|heading| end.direction != Some(*heading))
        .filter_map(|heading| {
            let at = Grid::state(last, Some(heading));
            let found = reached[at]?;
            let turns =
                found.turns + u32::from(entering.is_some_and(|entering| entering != heading));
            Some((at, (turns, found.length)))
        })
        .min_by(|left, right| {
            left.1
                .0
                .cmp(&right.1.0)
                .then(left.1.1.total_cmp(&right.1.1))
                .then(left.0.cmp(&right.0))
        })?;
    let mut crossings = Vec::new();
    let mut current = Some(finish);
    while let Some(at) = current {
        crossings.push(grid.position(at / Grid::HEADINGS));
        current = reached[at].and_then(|found| found.previous);
    }
    crossings.reverse();
    let mut points = Vec::with_capacity(crossings.len() + 2);
    points.push(start.point);
    points.extend(crossings);
    points.push(end.point);
    Some(tidy(points))
}
