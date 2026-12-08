// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0

#![expect(
    clippy::float_cmp,
    reason = "routes are rounded to a hundredth, so their coordinates compare exactly"
)]

use super::*;
use crate::board::model::{Background, FormatVersion, Marker, PaletteColor, Stroke};

fn bounds(x: f64, y: f64, width: f64, height: f64) -> Bounds {
    Bounds {
        x,
        y,
        width,
        height,
    }
}

fn point(x: f64, y: f64) -> Point {
    Point { x, y }
}

fn note(id: &str, at: Bounds, text: &str) -> BoardObject {
    BoardObject {
        id: id.to_owned(),
        frame_id: None,
        kind: ObjectKind::Note {
            bounds: at,
            rotation: 0.0,
            text: text.to_owned(),
            color: PaletteColor::Yellow,
            font_size: 24.0,
            text_align: TextAlign::Center,
        },
    }
}

fn connector(id: &str, from: Endpoint, to: Endpoint, route: Route) -> BoardObject {
    BoardObject {
        id: id.to_owned(),
        frame_id: None,
        kind: ObjectKind::Connector {
            from,
            to,
            route,
            points: Vec::new(),
            start_marker: Marker::None,
            end_marker: Marker::Arrow,
            stroke: Stroke::default(),
            label: String::new(),
        },
    }
}

fn attached(id: &str, anchor: Anchor) -> Endpoint {
    Endpoint::Attached {
        object_id: id.to_owned(),
        anchor,
    }
}

fn board(objects: Vec<BoardObject>) -> Board {
    Board {
        format_version: FormatVersion::CURRENT,
        background: Background::Dots,
        objects,
        votes: Vec::new(),
    }
}

#[test]
fn measures_with_the_bundled_advances() {
    // "n" is 1139 units of 2048 in Liberation Sans.
    assert!((measure_text("n", TextStyle::PLAIN, 2048.0) - 1139.0).abs() < 1e-9);
    let mono = TextStyle {
        family: FontFamily::Mono,
        bold: false,
        italic: true,
    };
    assert!((measure_text("iW", mono, 10.0) - measure_text("mm", mono, 10.0)).abs() < 1e-9);
    // A character the table lacks takes the fallback, a wide one a full em.
    assert!((measure_text("\u{4E2D}", TextStyle::PLAIN, 10.0) - 10.0).abs() < 1e-9);
}

#[test]
fn breaks_lines_at_words_then_inside_them() {
    let style = TextStyle::PLAIN;
    let width = measure_text("alpha beta", style, 20.0);
    assert_eq!(
        break_lines("alpha beta gamma", style, 20.0, width),
        ["alpha beta", "gamma"]
    );
    assert_eq!(
        break_lines("one\n\ntwo", style, 20.0, 1_000.0),
        ["one", "", "two"]
    );
    assert_eq!(
        break_lines("trailing   ", style, 20.0, 1_000.0),
        ["trailing"]
    );
    let narrow = measure_text("abc", style, 20.0);
    assert_eq!(
        break_lines("abcdefgh", style, 20.0, narrow),
        ["abc", "def", "gh"]
    );
    // A hyphen ends a word.
    let hyphen = measure_text("well-", style, 20.0).max(measure_text("known", style, 20.0));
    assert_eq!(
        break_lines("well-known", style, 20.0, hyphen),
        ["well-", "known"]
    );
    // Every line fits its width.
    for line in break_lines(
        "the quick brown fox jumps over the lazy dog",
        style,
        20.0,
        90.0,
    ) {
        assert!(measure_text(&line, style, 20.0) <= 90.0 || line.chars().count() == 1);
    }
}

#[test]
fn a_short_note_keeps_its_size_and_a_long_one_shrinks() {
    let short = note("n1", bounds(0.0, 0.0, 200.0, 200.0), "Newsletter");
    let layout = object_text_layout(&short.kind).unwrap();
    assert!((layout.font_size - 24.0).abs() < 1e-9);
    assert_eq!(layout.lines.len(), 1);
    // Centred both ways inside the padding.
    let line = &layout.lines[0];
    assert!((line.x + line.width / 2.0 - 100.0).abs() < 1e-9);
    assert!((line.y + layout.line_height / 2.0 - 100.0).abs() < 1e-9);
    assert!(line.baseline > line.y && line.baseline < line.y + layout.line_height);

    let long = note("n2", bounds(0.0, 0.0, 200.0, 200.0), &"parola ".repeat(80));
    let layout = object_text_layout(&long.kind).unwrap();
    assert!(layout.font_size < 24.0);
    assert!(!layout.overflows);
    let area = 200.0 - 2.0 * NOTE_PADDING;
    for line in &layout.lines {
        assert!(line.width <= area + 1e-9);
        assert!(line.x >= NOTE_PADDING - 1e-9);
    }
    let height = f64::from(u32::try_from(layout.lines.len()).unwrap()) * layout.line_height;
    assert!(height <= area + 1e-9);
    // On the step grid, and the next step up does not fit.
    assert!((layout.font_size / FONT_SIZE_STEP).fract().abs() < 1e-9);
    let bigger = fit_text(
        &"parola ".repeat(80),
        TextStyle::PLAIN,
        layout.font_size + FONT_SIZE_STEP,
        bounds(NOTE_PADDING, NOTE_PADDING, area, area),
        TextAlign::Center,
        VerticalAlign::Middle,
    );
    assert!(bigger.font_size < layout.font_size + FONT_SIZE_STEP);
}

#[test]
fn text_that_cannot_fit_is_marked_rather_than_clipped() {
    let tiny = note("n", bounds(0.0, 0.0, 1.0, 1.0), &"W".repeat(5_000));
    let layout = object_text_layout(&tiny.kind).unwrap();
    assert!(layout.overflows);
    assert!((layout.font_size - FONT_SIZE_STEP).abs() < 1e-9);
    // Nothing is dropped.
    let kept: usize = layout.lines.iter().map(|line| line.text.len()).sum();
    assert_eq!(kept, 5_000);
}

#[test]
fn shape_text_sits_inside_its_outline() {
    for geometry in [
        ShapeGeometry::Rectangle,
        ShapeGeometry::RoundedRectangle,
        ShapeGeometry::Ellipse,
        ShapeGeometry::Diamond,
        ShapeGeometry::Triangle,
    ] {
        let area = shape_text_area(geometry, 200.0, 100.0);
        assert!(area.x >= 0.0 && area.y >= 0.0);
        assert!(area.x + area.width <= 200.0 && area.y + area.height <= 100.0);
    }
    let diamond = shape_text_area(ShapeGeometry::Diamond, 200.0, 100.0);
    assert!((diamond.width - (100.0 - 2.0 * SHAPE_PADDING)).abs() < 1e-9);
}

#[test]
fn text_height_grows_with_the_lines() {
    let style = TextStyle::PLAIN;
    let one = text_height("a", style, 20.0, 500.0);
    let three = text_height("a\nb\nc", style, 20.0, 500.0);
    assert!((one - 20.0 * LINE_HEIGHT).abs() < 1e-9);
    assert!((three - 3.0 * one).abs() < 1e-9);
}

#[test]
fn anchors_turn_with_the_object() {
    let area = bounds(0.0, 0.0, 100.0, 50.0);
    assert_eq!(anchor_point(area, 0.0, Anchor::Right), point(100.0, 25.0));
    assert_eq!(anchor_point(area, 0.0, Anchor::Top), point(50.0, 0.0));
    let turned = anchor_point(area, 90.0, Anchor::Right);
    assert!((turned.x - 50.0).abs() < 1e-9 && (turned.y - 75.0).abs() < 1e-9);
    assert_eq!(nearest_anchor(area, 0.0, point(130.0, 30.0)), Anchor::Right);
    assert_eq!(nearest_anchor(area, 0.0, point(40.0, 80.0)), Anchor::Bottom);
}

#[test]
fn routes_have_the_shape_of_their_kind() {
    let start = attached_end(
        bounds(0.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Right,
        point(0.0, 0.0),
    );
    let end = attached_end(
        bounds(300.0, 200.0, 100.0, 100.0),
        0.0,
        Anchor::Left,
        point(0.0, 0.0),
    );

    assert_eq!(
        route_connector(start, end, Route::Straight),
        [point(100.0, 50.0), point(300.0, 250.0)]
    );

    let elbow = route_connector(start, end, Route::Elbow);
    assert_eq!(elbow.first(), Some(&point(100.0, 50.0)));
    assert_eq!(elbow.last(), Some(&point(300.0, 250.0)));
    for pair in elbow.windows(2) {
        assert!(
            pair[0].x == pair[1].x || pair[0].y == pair[1].y,
            "{elbow:?}"
        );
    }
    // It leaves rightwards and arrives from the left.
    assert!(elbow[1].x > elbow[0].x && elbow[1].y == elbow[0].y);
    let last = elbow.len() - 1;
    assert!(elbow[last - 1].x < elbow[last].x && elbow[last - 1].y == elbow[last].y);

    let curved = route_connector(start, end, Route::Curved);
    assert_eq!(curved.len(), 4);
    assert!(curved[1].x > curved[0].x && curved[1].y == curved[0].y);
    assert!(curved[2].x < curved[3].x && curved[2].y == curved[3].y);
}

#[test]
fn an_elbow_between_facing_sides_on_one_line_is_straight() {
    let start = attached_end(
        bounds(0.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Right,
        point(0.0, 0.0),
    );
    let end = attached_end(
        bounds(300.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Left,
        point(0.0, 0.0),
    );
    assert_eq!(
        route_connector(start, end, Route::Elbow),
        [point(100.0, 50.0), point(300.0, 50.0)]
    );
}

#[test]
fn a_centre_end_starts_on_the_outline() {
    let end = attached_end(
        bounds(0.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Center,
        point(500.0, 50.0),
    );
    assert_eq!(end.point, point(100.0, 50.0));
    assert_eq!(end.direction, None);
    let inside = attached_end(
        bounds(0.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Center,
        point(60.0, 60.0),
    );
    assert_eq!(inside.point, point(50.0, 50.0));
}

#[test]
fn connectors_follow_the_objects_they_join() {
    let mut board = board(vec![
        note("a", bounds(0.0, 0.0, 100.0, 100.0), "A"),
        note("b", bounds(300.0, 0.0, 100.0, 100.0), "B"),
        connector(
            "c",
            attached("a", Anchor::Right),
            attached("b", Anchor::Left),
            Route::Straight,
        ),
        connector(
            "gone",
            attached("missing", Anchor::Right),
            Endpoint::Free(point(0.0, 0.0)),
            Route::Straight,
        ),
    ]);
    assert_eq!(reroute_connectors(&mut board), ["c"]);
    assert_eq!(reroute_connectors(&mut board), Vec::<String>::new());
    if let ObjectKind::Note { bounds, .. } = &mut board.objects[1].kind {
        bounds.y = 200.0;
    }
    assert_eq!(reroute_connectors(&mut board), ["c"]);
    let ObjectKind::Connector { points, .. } = &board.objects[2].kind else {
        unreachable!()
    };
    assert_eq!(points, &[point(100.0, 50.0), point(300.0, 250.0)]);
    let ObjectKind::Connector { points, .. } = &board.objects[3].kind else {
        unreachable!()
    };
    assert_eq!(points.len(), 0);
}

#[test]
fn strokes_are_simplified_within_the_cap() {
    let line: Vec<Point> = (0..100).map(|step| point(f64::from(step), 0.0)).collect();
    assert_eq!(
        simplify_stroke(&line, INK_TOLERANCE),
        [point(0.0, 0.0), point(99.0, 0.0)]
    );
    let corner = [
        point(0.0, 0.0),
        point(5.0, 0.1),
        point(10.0, 0.0),
        point(10.0, 10.0),
    ];
    assert_eq!(
        simplify_stroke(&corner, INK_TOLERANCE),
        [point(0.0, 0.0), point(10.0, 0.0), point(10.0, 10.0)]
    );
    // A zigzag of 10,000 points comes down to the cap.
    let zigzag: Vec<Point> = (0..10_000)
        .map(|step| point(f64::from(step), f64::from(step % 2) * 5.0))
        .collect();
    let simplified = simplify_stroke(&zigzag, 0.0);
    assert!(simplified.len() <= MAX_INK_POINTS);
    assert_eq!(simplified.first(), Some(&point(0.0, 0.0)));
    assert_eq!(simplified.last(), Some(&point(9_999.0, 5.0)));

    let bounds = stroke_bounds(&corner, 4.0).unwrap();
    assert_eq!(bounds, self::bounds(-2.0, -2.0, 14.0, 14.0));
}

#[test]
fn extents_cover_rotation_routes_and_titles() {
    let mut turned = note("n", bounds(0.0, 0.0, 100.0, 100.0), "");
    if let ObjectKind::Note { rotation, .. } = &mut turned.kind {
        *rotation = 45.0;
    }
    let extent = object_extent(&turned.kind).unwrap();
    let half_diagonal = 50.0 * std::f64::consts::SQRT_2;
    assert!((extent.x - (50.0 - half_diagonal)).abs() < 1e-9);
    assert!((extent.width - 2.0 * half_diagonal).abs() < 1e-9);

    let frame = BoardObject {
        id: "f".to_owned(),
        frame_id: None,
        kind: ObjectKind::Frame {
            bounds: bounds(0.0, 100.0, 500.0, 300.0),
            title: "Idee".to_owned(),
            fill: None,
        },
    };
    let extent = object_extent(&frame.kind).unwrap();
    assert!(extent.y < 100.0);
    let all = objects_extent([&turned, &frame]).unwrap();
    assert!(all.x < 0.0 && all.y < 0.0 && all.x + all.width >= 500.0);
    assert!(objects_extent(std::iter::empty()).is_none());
}

#[test]
fn a_dropped_centre_finds_the_frontmost_frame() {
    let frame = |id: &str, at: Bounds| BoardObject {
        id: id.to_owned(),
        frame_id: None,
        kind: ObjectKind::Frame {
            bounds: at,
            title: String::new(),
            fill: None,
        },
    };
    let board = board(vec![
        frame("back", bounds(0.0, 0.0, 500.0, 500.0)),
        frame("front", bounds(100.0, 100.0, 100.0, 100.0)),
    ]);
    assert_eq!(frame_at(&board, point(150.0, 150.0), None), Some("front"));
    assert_eq!(
        frame_at(&board, point(150.0, 150.0), Some("front")),
        Some("back")
    );
    assert_eq!(frame_at(&board, point(600.0, 150.0), None), None);
}

#[test]
fn labels_and_titles_sit_where_the_format_says() {
    let points = [point(0.0, 0.0), point(100.0, 0.0), point(100.0, 100.0)];
    assert_eq!(route_middle(Route::Elbow, &points), Some(point(100.0, 0.0)));
    let label = connector_label_layout("Sì", Route::Elbow, &points).unwrap();
    let line = &label.lines[0];
    assert!((line.x + line.width / 2.0 - 100.0).abs() < 1e-9);
    assert!((line.y + label.line_height / 2.0).abs() < 1e-9);
    assert!(connector_label_layout("  ", Route::Elbow, &points).is_none());

    let title = frame_title_layout("Idee", bounds(10.0, 100.0, 50.0, 50.0)).unwrap();
    assert!((title.lines[0].x - 10.0).abs() < 1e-9);
    assert!((title.lines[0].y + title.line_height - (100.0 - FRAME_TITLE_GAP)).abs() < 1e-9);
    assert!(title.style.bold);
}

#[test]
fn routes_stay_on_the_board() {
    let edge = bounds(1_000_000.0, 1_000_000.0, 100_000.0, 100_000.0);
    let start = attached_end(edge, 0.0, Anchor::Right, point(0.0, 0.0));
    let end = RouteEnd::free(point(-1_000_000.0, -1_000_000.0));
    for route in [Route::Straight, Route::Elbow, Route::Curved] {
        for routed in route_connector(start, end, route) {
            assert!(routed.x.abs() <= 1_000_000.0 && routed.y.abs() <= 1_000_000.0);
        }
    }
}

fn elbow_between(from: (Bounds, f64, Anchor), to: (Bounds, f64, Anchor)) -> Vec<Point> {
    let start = attached_end(from.0, from.1, from.2, anchor_point(to.0, to.1, to.2));
    let end = attached_end(to.0, to.1, to.2, anchor_point(from.0, from.1, from.2));
    route_connector(start, end, Route::Elbow)
}

#[test]
fn an_elbow_centre_end_switches_sides_at_45_degrees() {
    let source = bounds(0.0, 0.0, 100.0, 100.0);
    // Exactly diagonal: across wins.
    let diagonal = elbow_between(
        (source, 0.0, Anchor::Center),
        (bounds(300.0, 300.0, 100.0, 100.0), 0.0, Anchor::Center),
    );
    assert_eq!(diagonal.first(), Some(&point(100.0, 50.0)));
    assert_eq!(diagonal.last(), Some(&point(300.0, 350.0)));
    // A little steeper: down.
    let steeper = elbow_between(
        (source, 0.0, Anchor::Center),
        (bounds(300.0, 310.0, 100.0, 100.0), 0.0, Anchor::Center),
    );
    assert_eq!(steeper.first(), Some(&point(50.0, 100.0)));
    assert_eq!(steeper.last(), Some(&point(350.0, 310.0)));
}

#[test]
fn an_elbow_leaves_a_turned_object_from_the_side_facing_the_other() {
    // Turned a quarter, the object's left side faces up.
    let turned = elbow_between(
        (bounds(0.0, 0.0, 100.0, 50.0), 90.0, Anchor::Center),
        (bounds(0.0, -300.0, 100.0, 50.0), 0.0, Anchor::Bottom),
    );
    assert_eq!(turned.first(), Some(&point(50.0, -25.0)));
    assert_eq!(turned.last(), Some(&point(50.0, -250.0)));
    assert_eq!(turned.len(), 2, "{turned:?}");
}

#[test]
fn an_elbow_between_touching_or_overlapping_objects_still_routes() {
    let source = bounds(0.0, 0.0, 100.0, 100.0);
    for target in [
        bounds(100.0, 0.0, 100.0, 100.0),
        bounds(50.0, 50.0, 100.0, 100.0),
        bounds(0.0, 0.0, 100.0, 100.0),
    ] {
        for (from, to) in [
            (Anchor::Right, Anchor::Left),
            (Anchor::Left, Anchor::Right),
            (Anchor::Top, Anchor::Bottom),
            (Anchor::Center, Anchor::Center),
        ] {
            let routed = elbow_between((source, 0.0, from), (target, 0.0, to));
            assert!(routed.len() >= 2, "{routed:?}");
            for pair in routed.windows(2) {
                assert!(
                    pair[0].x == pair[1].x || pair[0].y == pair[1].y,
                    "{routed:?}"
                );
            }
        }
    }
}

#[test]
fn an_elbow_from_a_free_point_goes_around_its_target() {
    // A free start straight behind the target's left side.
    let end = attached_end(
        bounds(0.0, 0.0, 100.0, 100.0),
        0.0,
        Anchor::Left,
        point(300.0, 50.0),
    );
    let routed = route_connector(RouteEnd::free(point(300.0, 50.0)), end, Route::Elbow);
    assert_eq!(routed.first(), Some(&point(300.0, 50.0)));
    assert_eq!(routed.last(), Some(&point(0.0, 50.0)));
    assert!(routed.len() <= 6, "{routed:?}");
    for pair in routed.windows(2) {
        let (low, high) = (pair[0].y.min(pair[1].y), pair[0].y.max(pair[1].y));
        let (left, right) = (pair[0].x.min(pair[1].x), pair[0].x.max(pair[1].x));
        let inside = right > 0.0 && left < 100.0 && high > 0.0 && low < 100.0;
        let along_edge = (low == high && (low == 0.0 || low == 100.0))
            || (left == right && (left == 0.0 || left == 100.0));
        assert!(!inside || along_edge, "{routed:?} runs through its target");
    }
    let last = routed.len() - 1;
    assert!(routed[last - 1].x < routed[last].x && routed[last - 1].y == routed[last].y);
}
