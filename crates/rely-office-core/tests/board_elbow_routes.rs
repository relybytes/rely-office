// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

//! Elbow routes between two objects for every pair of anchors and every relative position: none
//! runs through the objects it joins, none has more than five segments, and each leaves its source
//! and enters its target along the side's normal. `tests/snapshots/board-elbow-routes.svg` draws
//! every case; `BOARD_SNAPSHOT_UPDATE=1 cargo test --test board_elbow_routes` writes it again after
//! a change to the geometry.

#![expect(
    clippy::float_cmp,
    reason = "routes are rounded to a hundredth, so their coordinates compare exactly"
)]

use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use rely_office_core::board::geometry::{anchor_point, attached_end, route_connector};
use rely_office_core::board::{Anchor, Bounds, Point, Route};

const ANCHORS: [Anchor; 5] = [
    Anchor::Top,
    Anchor::Right,
    Anchor::Bottom,
    Anchor::Left,
    Anchor::Center,
];
const SIDES: [Anchor; 4] = [Anchor::Top, Anchor::Right, Anchor::Bottom, Anchor::Left];

/// The source object of every case.
const SOURCE: Bounds = Bounds {
    x: 0.0,
    y: 0.0,
    width: 120.0,
    height: 80.0,
};

/// The target's size.
const TARGET_WIDTH: f64 = 100.0;
const TARGET_HEIGHT: f64 = 60.0;

/// The eight directions of the target from the source, as steps along each axis.
const DIRECTIONS: [(&str, f64, f64); 8] = [
    ("e", 1.0, 0.0),
    ("se", 1.0, 1.0),
    ("s", 0.0, 1.0),
    ("sw", -1.0, 1.0),
    ("w", -1.0, 0.0),
    ("nw", -1.0, -1.0),
    ("n", 0.0, -1.0),
    ("ne", 1.0, -1.0),
];

/// How far the target's centre is from the source's along each axis: far apart, and with a gap
/// of 30 units, less than the two stubs.
const DISTANCES: [(&str, f64, f64); 2] = [("far", 320.0, 240.0), ("near", 140.0, 100.0)];

struct Case {
    name: String,
    target: Bounds,
    from: Anchor,
    to: Anchor,
    points: Vec<Point>,
}

fn anchor_name(anchor: Anchor) -> &'static str {
    match anchor {
        Anchor::Top => "top",
        Anchor::Right => "right",
        Anchor::Bottom => "bottom",
        Anchor::Left => "left",
        Anchor::Center => "center",
    }
}

fn centre(bounds: Bounds) -> Point {
    Point {
        x: bounds.x + bounds.width / 2.0,
        y: bounds.y + bounds.height / 2.0,
    }
}

fn cases() -> Vec<Case> {
    let middle = centre(SOURCE);
    let mut cases = Vec::new();
    for (distance, across, down) in DISTANCES {
        for (direction, step_x, step_y) in DIRECTIONS {
            let target = Bounds {
                x: middle.x + step_x * across - TARGET_WIDTH / 2.0,
                y: middle.y + step_y * down - TARGET_HEIGHT / 2.0,
                width: TARGET_WIDTH,
                height: TARGET_HEIGHT,
            };
            for from in ANCHORS {
                for to in ANCHORS {
                    // As `connector_route` places them: each end faces the other's anchor.
                    let start = attached_end(SOURCE, 0.0, from, anchor_point(target, 0.0, to));
                    let end = attached_end(target, 0.0, to, anchor_point(SOURCE, 0.0, from));
                    cases.push(Case {
                        name: format!(
                            "{distance} {direction} {}-{}",
                            anchor_name(from),
                            anchor_name(to)
                        ),
                        target,
                        from,
                        to,
                        points: route_connector(start, end, Route::Elbow),
                    });
                }
            }
        }
    }
    cases
}

/// Whether the segment from `a` to `b`, along an axis, runs through the inside of `bounds`.
fn crosses(a: Point, b: Point, bounds: Bounds) -> bool {
    let (left, right) = (a.x.min(b.x), a.x.max(b.x));
    let (top, bottom) = (a.y.min(b.y), a.y.max(b.y));
    let inside_x = if left == right {
        left > bounds.x && left < bounds.x + bounds.width
    } else {
        right.min(bounds.x + bounds.width) > left.max(bounds.x)
    };
    let inside_y = if top == bottom {
        top > bounds.y && top < bounds.y + bounds.height
    } else {
        bottom.min(bounds.y + bounds.height) > top.max(bounds.y)
    };
    inside_x && inside_y
}

/// The outward normal of `side`.
fn normal(side: Anchor) -> (f64, f64) {
    match side {
        Anchor::Top => (0.0, -1.0),
        Anchor::Right => (1.0, 0.0),
        Anchor::Bottom => (0.0, 1.0),
        Anchor::Left => (-1.0, 0.0),
        Anchor::Center => (0.0, 0.0),
    }
}

/// The side of `bounds` whose middle is `point`.
fn side_at(bounds: Bounds, point: Point) -> Option<Anchor> {
    SIDES
        .into_iter()
        .find(|side| anchor_point(bounds, 0.0, *side) == point)
}

/// The side a centre end leaves from: the one facing the other object, across at 45 degrees.
fn facing(from: Bounds, toward: Bounds) -> Anchor {
    let (a, b) = (centre(from), centre(toward));
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    if dx.abs() >= dy.abs() {
        if dx > 0.0 {
            Anchor::Right
        } else {
            Anchor::Left
        }
    } else if dy > 0.0 {
        Anchor::Bottom
    } else {
        Anchor::Top
    }
}

/// The unit direction of a segment along an axis.
fn heading(a: Point, b: Point) -> (f64, f64) {
    let sign = |step: f64| {
        if step > 0.0 {
            1.0
        } else if step < 0.0 {
            -1.0
        } else {
            0.0
        }
    };
    (sign(b.x - a.x), sign(b.y - a.y))
}

#[test]
fn elbow_routes_go_around_the_objects_they_join() {
    let cases = cases();
    assert_eq!(cases.len(), DISTANCES.len() * DIRECTIONS.len() * 25);
    for case in &cases {
        let Case {
            name,
            target,
            from,
            to,
            points,
        } = case;
        let target = *target;
        assert!(
            (2..=6).contains(&points.len()),
            "{name}: at most five segments, {points:?}"
        );
        for pair in points.windows(2) {
            assert!(
                (pair[0].x == pair[1].x) != (pair[0].y == pair[1].y),
                "{name}: segments run along an axis, {points:?}"
            );
            for object in [SOURCE, target] {
                assert!(
                    !crosses(pair[0], pair[1], object),
                    "{name}: {pair:?} runs through {object:?}, {points:?}"
                );
            }
        }
        for three in points.windows(3) {
            let (first, second) = (heading(three[0], three[1]), heading(three[1], three[2]));
            assert!(
                first.0 * second.0 + first.1 * second.1 >= 0.0,
                "{name}: the route doubles back, {points:?}"
            );
        }

        let start_side = side_at(SOURCE, points[0])
            .unwrap_or_else(|| panic!("{name}: starts on a side, {points:?}"));
        let expected_start = if *from == Anchor::Center {
            facing(SOURCE, target)
        } else {
            *from
        };
        assert_eq!(start_side, expected_start, "{name}: leaves {points:?}");
        assert_eq!(
            heading(points[0], points[1]),
            normal(start_side),
            "{name}: leaves along the side's normal, {points:?}"
        );

        let last = points.len() - 1;
        let end_side = side_at(target, points[last])
            .unwrap_or_else(|| panic!("{name}: ends on a side, {points:?}"));
        let expected_end = if *to == Anchor::Center {
            facing(target, SOURCE)
        } else {
            *to
        };
        assert_eq!(end_side, expected_end, "{name}: enters {points:?}");
        let (nx, ny) = normal(end_side);
        assert_eq!(
            heading(points[last - 1], points[last]),
            (-nx, -ny),
            "{name}: the head enters from outside along the side's normal, {points:?}"
        );
    }
}

fn svg(cases: &[Case]) -> String {
    const CELL: f64 = 900.0;
    const COLUMNS: usize = 25;
    let rows = cases.len().div_ceil(COLUMNS);
    let mut out = String::new();
    let _ = writeln!(
        out,
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {} {}" font-family="sans-serif" font-size="28">"#,
        CELL * f64::from(u32::try_from(COLUMNS).unwrap_or(u32::MAX)),
        CELL * f64::from(u32::try_from(rows).unwrap_or(u32::MAX))
    );
    let _ = writeln!(out, r##"<rect width="100%" height="100%" fill="#fff"/>"##);
    for (index, case) in cases.iter().enumerate() {
        let column = f64::from(u32::try_from(index % COLUMNS).unwrap_or(0));
        let row = f64::from(u32::try_from(index / COLUMNS).unwrap_or(0));
        let (left, top) = (column * CELL + 390.0, row * CELL + 430.0);
        let rect = |bounds: Bounds, fill: &str| {
            format!(
                r##"<rect x="{}" y="{}" width="{}" height="{}" fill="{fill}" stroke="#555"/>"##,
                bounds.x, bounds.y, bounds.width, bounds.height
            )
        };
        let points: Vec<String> = case
            .points
            .iter()
            .map(|point| format!("{},{}", point.x, point.y))
            .collect();
        let _ = writeln!(
            out,
            r##"<g transform="translate({left} {top})"><text x="-370" y="-390">{}</text>{}{}<polyline points="{}" fill="none" stroke="#c03" stroke-width="3"/></g>"##,
            case.name,
            rect(SOURCE, "#dde"),
            rect(case.target, "#ded"),
            points.join(" ")
        );
    }
    out.push_str("</svg>\n");
    out
}

#[test]
fn elbow_routes_match_their_snapshot() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/snapshots/board-elbow-routes.svg");
    let drawn = svg(&cases());
    if std::env::var_os("BOARD_SNAPSHOT_UPDATE").is_some() {
        fs::create_dir_all(path.parent().expect("a folder")).expect("the snapshot folder");
        fs::write(&path, &drawn).expect("the snapshot");
        return;
    }
    let kept = fs::read_to_string(&path)
        .expect("the snapshot; run with BOARD_SNAPSHOT_UPDATE=1")
        .replace("\r\n", "\n");
    assert!(
        kept == drawn,
        "the elbow routes changed; look at the drawing and run with BOARD_SNAPSHOT_UPDATE=1"
    );
}
