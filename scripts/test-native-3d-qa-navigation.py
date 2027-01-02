#!/usr/bin/env python3
"""Exercise the Android runner's actual navigation helpers without a device.

Function definitions and an isolated surface-tap loop are compiled from the
runner. Its environment checks, APK installation, subprocess implementation and
full scenario never run. The Android boundary supplies synthetic accessibility
trees and records input.
"""
import ast
from copy import deepcopy
import json
from pathlib import Path
import re
import tempfile
import unittest
import xml.etree.ElementTree as ET


RUNNER = Path(__file__).parent / "ci/android-qa-3d-fixture-smoke.py"
SOURCE = RUNNER.read_text()
TREE = ast.parse(SOURCE, filename=str(RUNNER))
WIDTH, HEIGHT, DENSITY = 1080, 2400, 2.625
SCROLL_BOUNDS = (0, 745, WIDTH, 2340)
GROUP_LABEL = "100 overlapping damage marks. Open grouped damage records."


def rect(value):
    return f"[{value[0]},{value[1]}][{value[2]},{value[3]}]"


def child(parent, label="", box=(40, 800, 1020, 920), **attributes):
    values = {
        "class": "android.widget.Button", "content-desc": label,
        "bounds": rect(box), "enabled": "true", "clickable": "true",
        "visible-to-user": "true", "scrollable": "false",
    }
    values.update(attributes)
    return ET.SubElement(parent, "node", values)


def ui(numbers=(), *, group=False, buyer=False, scroll_box=SCROLL_BOUNDS,
       selected=0):
    tree = ET.Element("hierarchy")
    frame = child(tree, box=(0, 0, WIDTH, HEIGHT), **{
        "class": "android.widget.FrameLayout", "clickable": "false",
    })
    child(frame, f"QA selected damage {selected}", (20, 650, 700, 720))
    child(frame, "QA record count 100", (20, 600, 700, 650))
    scroll = child(frame, box=scroll_box, **{
        "class": "android.widget.ScrollView", "clickable": "false",
        "scrollable": "true", "resource-id": "synthetic-scroll-container",
    })
    if group:
        child(scroll, GROUP_LABEL, (44, scroll_box[1] + 30, 160, scroll_box[1] + 146))
    for index, number in enumerate(numbers):
        label = (f"QA buyer record {number}" if buyer else
                 f"Select damage {number}. Front cab panel. DENT. No photo attached.")
        y = scroll_box[1] + 180 + index * 130
        child(scroll, label, (64, y, WIDTH - 64, y + 116))
    return tree


def canvas_ui(box=(32, 800, 1048, 1535), *, exposed=True):
    tree = ui()
    scroll = next(node for node in tree.iter("node") if node.get("scrollable") == "true")
    frame = child(scroll, box=(32, 800, 1048, 2000), **{
        "class": "android.view.View", "clickable": "false",
        "resource-id": "synthetic/qa-viewer-frame",
    })
    if exposed:
        child(frame, box=box, **{"class": "android.webkit.WebView", "clickable": "false"})
    child(frame, "Fit the whole vehicle in view", (32, 1556, 532, 1672))
    return tree


class Clock:
    def __init__(self):
        self.now = 0
        self.sleeps = []

    def monotonic(self):
        self.now += 0.1
        return self.now

    def sleep(self, duration):
        self.sleeps.append(duration)
        self.now += duration


class Harness:
    def __init__(self, frames, *, tap_frames=None):
        self.frames = [deepcopy(frame) for frame in frames]
        self.position = 0
        self.tap_frames = tap_frames
        self.actions = []
        self.screens = []
        self.clock = Clock()
        self.temporary = tempfile.TemporaryDirectory(prefix="carmazium-qa-navigation-")
        self.directory = Path(self.temporary.name)
        self.env = {
            "__name__": "navigation_helpers_under_test", "re": re, "ET": ET,
            "Path": Path, "json": json, "time": self.clock, "screen_width": WIDTH,
            "screen_height": HEIGHT, "density": DENSITY,
            "RESULTS": self.directory, "SOURCE": "a" * 40,
            "navigation_actions": [],
            "evidence": {"checks": [], "status": "running"},
        }
        definitions = [node for node in TREE.body if isinstance(node, ast.FunctionDef)]
        exec(compile(ast.Module(body=definitions, type_ignores=[]), str(RUNNER), "exec"), self.env)
        self.actual_hierarchy = self.env["hierarchy"]
        self.env.update({
            "adb": self.adb, "hierarchy": self.hierarchy,
            "screen": self.screens.append,
        })

    def close(self):
        self.temporary.cleanup()

    def hierarchy(self):
        return deepcopy(self.frames[self.position])

    def adb(self, *arguments, **options):
        if options or arguments[:2] != ("shell", "input") or arguments[2] not in {"tap", "swipe"}:
            raise AssertionError(f"Unexpected device operation: {arguments!r}")
        self.actions.append(arguments)
        if arguments[2] == "swipe":
            self.position = min(self.position + 1, len(self.frames) - 1)
        elif self.tap_frames is not None:
            self.frames = [deepcopy(frame) for frame in self.tap_frames]
            self.position = 0
            self.tap_frames = None
        return ""

    def call(self, name, *arguments, **options):
        return self.env[name](*arguments, **options)


class NavigationTests(unittest.TestCase):
    def harness(self, frames, **options):
        value = Harness(frames, **options)
        self.addCleanup(value.close)
        return value

    def test_signed_bounds_do_not_turn_negative_coordinates_into_positive_targets(self):
        h = self.harness([ui()])
        node = ET.Element("node", {"bounds": "[-10,-120][1060,-4]"})
        self.assertEqual(h.call("bounds", node), (-10, -120, 1060, -4))
        self.assertEqual(h.call("bounds", ET.Element("node", {"bounds": "invalid"})), (0, 0, 0, 0))

    def test_actual_hierarchy_retains_the_observed_xml_for_failure_diagnostics(self):
        h = self.harness([ui()])
        xml = ET.tostring(ui(range(60, 66)), encoding="unicode")
        calls = []

        def adb(*arguments):
            calls.append(arguments)
            if arguments == ("shell", "uiautomator", "dump", "/sdcard/carmazium-qa-ui.xml"):
                return "UI hierarchy dumped"
            self.assertEqual(arguments, ("shell", "cat", "/sdcard/carmazium-qa-ui.xml"))
            return xml

        h.env["adb"] = adb
        observed = h.actual_hierarchy()
        self.assertEqual(len(calls), 2)
        self.assertEqual(h.env["last_hierarchy_xml"], xml)
        self.assertEqual((h.directory / "native-3d-ui-latest.xml").read_text(), xml)
        self.assertEqual(h.call("visible_damage_numbers", observed, (0, 0, WIDTH, HEIGHT)), list(range(60, 66)))

    def test_targets_must_be_inside_screen_and_every_scroll_ancestor(self):
        h = self.harness([ui()])
        tree = ui()
        scroll = next(node for node in tree.iter("node") if node.get("scrollable") == "true")
        inner = child(scroll, box=(20, 900, 1060, 1400), **{
            "class": "android.widget.ScrollView", "scrollable": "true",
        })
        clipped = child(inner, "partly clipped", (40, 1350, 1040, 1466))
        hidden = child(inner, "offscreen", (40, -200, 1040, -84))
        header_covered = child(scroll, "covered by fixed header", (40, 650, 1040, 766))
        valid = child(inner, "visible target", (40, 1000, 1040, 1116))
        small = child(inner, "undersized target", (40, 1150, 1040, 1190))
        screen_rect = (0, 0, WIDTH, HEIGHT)
        self.assertEqual(h.call("visible_bounds", tree, clipped, screen_rect), (40, 1350, 1040, 1400))
        for target in [clipped, hidden, header_covered]:
            with self.subTest(label=target.get("content-desc")):
                self.assertFalse(h.call("fully_visible", tree, target, screen_rect))
        self.assertTrue(h.call("fully_visible", tree, valid, screen_rect, min_size=44 * DENSITY))
        self.assertFalse(h.call("fully_visible", tree, small, screen_rect, min_size=44 * DENSITY))

    def test_visible_number_range_uses_chooser_entries_only_and_excludes_clipping(self):
        h = self.harness([ui()])
        tree = ui([50, 48, 52])
        scroll = next(node for node in tree.iter("node") if node.get("scrollable") == "true")
        child(scroll, "QA buyer record 100", (64, 1350, WIDTH - 64, 1466))
        child(scroll, "Select damage 99. Front cab panel.", (64, 680, WIDTH - 64, 796))
        self.assertEqual(h.call("visible_damage_numbers", tree, (0, 0, WIDTH, HEIGHT)), [48, 50, 52])

    def test_scroll_direction_reverses_after_passing_target_and_preserves_unknown_range(self):
        h = self.harness([ui()])
        cases = [
            (50, [1, 2, 3], "up", "down"),
            (50, [56, 57, 58], "down", "up"),
            (50, [48, 49, 50, 51], "down", "down"),
            (50, [], "up", "up"),
            (100, [1, 50, 99], "up", "down"),
        ]
        for number, visible, current, expected in cases:
            with self.subTest(number=number, visible=visible, current=current):
                self.assertEqual(h.call("choose_scroll_direction", number, visible, current), expected)

    def test_swipes_are_slow_overlapping_and_inside_observed_scroll_bounds(self):
        h = self.harness([ui()])
        for viewport in [SCROLL_BOUNDS, (30, 1500, 1050, 1900)]:
            for direction in ["down", "up"]:
                with self.subTest(viewport=viewport, direction=direction):
                    x1, start, x2, end, duration = h.call("swipe_segment", viewport, DENSITY, direction)
                    self.assertEqual(x1, x2)
                    self.assertTrue(viewport[0] < x1 < viewport[0] + 12 * DENSITY)
                    self.assertTrue(viewport[1] < start < viewport[3])
                    self.assertTrue(viewport[1] < end < viewport[3])
                    self.assertGreater(duration, 600, "Do not restore the fast 260ms fling.")
                    self.assertGreater(abs(start - end), 0)
                    self.assertLess(abs(start - end), (viewport[3] - viewport[1]) / 2,
                                    "Successive observations must have overlapping content.")
                    self.assertEqual(start > end, direction == "down")

    def test_scroll_search_reverses_an_observed_overshoot_and_finds_damage_fifty(self):
        h = self.harness([ui(range(40, 45)), ui(range(56, 61)), ui(range(48, 54))])
        target = h.call("scroll_find", "Select damage 50.", prefix=True)
        self.assertTrue(target.get("content-desc").startswith("Select damage 50."))
        swipes = [action for action in h.actions if action[2] == "swipe"]
        self.assertEqual(len(swipes), 2)
        self.assertGreater(swipes[0][4], swipes[0][6])
        self.assertLess(swipes[1][4], swipes[1][6])

    def test_scroll_search_never_returns_a_clipped_target(self):
        clipped = ui()
        scroll = next(node for node in clipped.iter("node") if node.get("scrollable") == "true")
        child(scroll, "Select damage 50. Front cab panel.", (64, 690, WIDTH - 64, 806))
        h = self.harness([clipped, ui([50])])
        target = h.call("scroll_find", "Select damage 50.", prefix=True)
        self.assertTrue(target.get("content-desc").startswith("Select damage 50."))
        self.assertEqual(len([action for action in h.actions if action[2] == "swipe"]), 1)

    def test_actual_tap_reobserves_a_stable_visible_target_instead_of_using_stale_bounds(self):
        initial = ui(group=True)
        changed = deepcopy(initial)
        live_group = next(node for node in changed.iter("node") if node.get("content-desc") == GROUP_LABEL)
        live_group.set("bounds", rect((44, 1000, 160, 1116)))
        h = self.harness([initial])
        snapshots = iter([initial, changed, changed])
        reads = []

        def hierarchy():
            snapshot = next(snapshots, changed)
            reads.append(snapshot)
            return deepcopy(snapshot)

        h.env["hierarchy"] = hierarchy
        old_group = next(node for node in initial.iter("node") if node.get("content-desc") == GROUP_LABEL)
        h.call("tap", old_group)
        self.assertGreaterEqual(len(reads), 3, "Movement requires a new pair of matching observations.")
        self.assertEqual(h.actions, [("shell", "input", "tap", 102, 1058)])

    def test_group_open_requires_observed_chooser_entries_after_actual_tap(self):
        h = self.harness([ui(group=True)], tap_frames=[ui(range(1, 7))])
        h.call("open_damage_group")
        taps = [action for action in h.actions if action[2] == "tap"]
        self.assertEqual(len(taps), 1)
        self.assertEqual(h.call("visible_damage_numbers", h.hierarchy(), (0, 0, WIDTH, HEIGHT)), list(range(1, 7)))

    def test_group_open_does_not_accept_the_ordinary_buyer_report(self):
        h = self.harness([ui(group=True)], tap_frames=[ui(range(1, 7), buyer=True)])
        with self.assertRaises(AssertionError):
            h.call("open_damage_group")
        self.assertEqual(len([action for action in h.actions if action[2] == "tap"]), 1)
        self.assertLessEqual(len([action for action in h.actions if action[2] == "swipe"]), 8)

    def test_unchanged_position_stops_early_and_records_target_range_and_viewport(self):
        h = self.harness([ui(range(60, 66))])
        with self.assertRaises(AssertionError) as raised:
            h.call("scroll_find", "Select damage 50.", prefix=True, attempts=45)
        self.assertRegex(str(raised.exception).lower(), r"unchanged|stalled|no.progress|did.not.change")
        swipes = [action for action in h.actions if action[2] == "swipe"]
        self.assertGreater(len(swipes), 0)
        self.assertLessEqual(len(swipes), 5, "Do not repeat all45 gestures at a fixed position.")
        diagnostics = json.dumps(h.env["navigation_actions"])
        self.assertIn("Select damage 50.", diagnostics)
        self.assertIn("60", diagnostics)
        self.assertIn("65", diagnostics)
        self.assertIn("745", diagnostics)
        self.assertTrue(any(h.directory.iterdir()), "Navigation failure diagnostics must be written for CI artifacts.")

    def test_observed_canvas_rejects_clipped_webview_even_when_fallback_would_appear_valid(self):
        h = self.harness([ui()])
        screen_rect = (0, 0, WIDTH, HEIGHT)
        self.assertEqual(h.call("observed_canvas_bounds", canvas_ui(), screen_rect, DENSITY),
                         (32, 800, 1048, 1535))
        for box in [(32, 700, 1048, 1435), (32, 800, 1048, 1100), (32, -900, 1048, -165)]:
            with self.subTest(box=box):
                self.assertIsNone(h.call("observed_canvas_bounds", canvas_ui(box), screen_rect, DENSITY))

    def test_canvas_fallback_requires_actual_frame_enabled_fit_and_fully_visible_derived_rect(self):
        h = self.harness([ui()])
        screen_rect = (0, 0, WIDTH, HEIGHT)
        tree = canvas_ui(exposed=False)
        self.assertEqual(h.call("observed_canvas_bounds", tree, screen_rect, DENSITY), (32, 800, 1048, 1535))
        for mutation in ["missing-frame", "disabled-fit", "missing-fit", "clipped-frame", "clipped-derived-canvas"]:
            with self.subTest(mutation=mutation):
                changed = deepcopy(tree)
                frame = next(node for node in changed.iter("node")
                             if node.get("resource-id", "").endswith("qa-viewer-frame"))
                fit = next(node for node in changed.iter("node")
                           if node.get("content-desc") == "Fit the whole vehicle in view")
                if mutation == "missing-frame":
                    frame.attrib.pop("resource-id")
                elif mutation == "disabled-fit":
                    fit.set("enabled", "false")
                elif mutation == "missing-fit":
                    frame.remove(fit)
                elif mutation == "clipped-frame":
                    frame.set("bounds", rect((32, 900, 1048, 2000)))
                else:
                    fit.set("bounds", rect((32, 780, 532, 896)))
                self.assertIsNone(h.call("observed_canvas_bounds", changed, screen_rect, DENSITY))

    def test_canvas_bounds_wait_for_two_settled_reads_and_never_accept_stable_clipping(self):
        initial = canvas_ui()
        moved = canvas_ui((32, 900, 1048, 1635))
        h = self.harness([initial])
        snapshots = iter([initial, moved, moved])
        reads = []

        def hierarchy():
            snapshot = next(snapshots, moved)
            reads.append(snapshot)
            return deepcopy(snapshot)

        h.env["hierarchy"] = hierarchy
        self.assertEqual(h.call("canvas_bounds"), (32, 900, 1048, 1635))
        self.assertGreaterEqual(len(reads), 3)
        self.assertEqual(h.actions, [])
        h.env["hierarchy"] = lambda: canvas_ui((32, 700, 1048, 1435))
        with self.assertRaisesRegex(AssertionError, "not fully visible and stable"):
            h.call("canvas_bounds", timeout=1)
        self.assertEqual(h.actions, [])

    def test_actual_surface_tap_loop_reacquires_settled_canvas_after_movement_for_each_attempt(self):
        loops = [node for node in ast.walk(TREE) if isinstance(node, ast.For)
                 and isinstance(node.target, ast.Tuple)
                 and [item.id if isinstance(item, ast.Name) else None for item in node.target.elts] == ["fx", "fy"]]
        self.assertEqual(len(loops), 1)
        h = self.harness([ui()])
        rectangles = [(32, 800, 1048, 1535), (32, 900, 1048, 1635), (32, 1000, 1048, 1735)]
        observations = []

        def hierarchy():
            index = min(len(h.actions), len(rectangles) - 1)
            observations.append(index)
            tree = canvas_ui(rectangles[index])
            frame = next(tree.iter("node"))
            child(frame, "QA surface taps 0", (720, 650, 1040, 720))
            return tree

        h.env.update({"hierarchy": hierarchy, "x1": -999, "y1": -999, "x2": -900, "y2": -900})
        exec(compile(ast.Module(body=[deepcopy(loops[0])], type_ignores=[]), str(RUNNER), "exec"), h.env)
        self.assertEqual(h.actions, [
            ("shell", "input", "tap", 540, 1168),
            ("shell", "input", "tap", 540, 1341),
            ("shell", "input", "tap", 489, 1331),
        ])
        for index in range(3):
            self.assertGreaterEqual(observations.count(index), 2, "Each tap needs fresh settled bounds.")

    def test_real_scenario_retains_all_one_hundred_and_first_middle_last_selections(self):
        candidates = [node for node in ast.walk(TREE) if isinstance(node, ast.For)
                      and isinstance(node.iter, (ast.List, ast.Tuple))
                      and all(isinstance(item, ast.Constant) for item in node.iter.elts)
                      and [item.value for item in node.iter.elts] == [1, 50, 100]]
        self.assertEqual(len(candidates), 1, "The actual dense-selection scenario must keep 1, 50 and 100.")
        loop = candidates[0]
        calls = [node for node in ast.walk(loop) if isinstance(node, ast.Call)
                 and isinstance(node.func, ast.Name)]
        self.assertIn("open_damage_group", [node.func.id for node in calls],
                      "Each actual selection must verify the group reopened before searching.")
        checks = [node for node in ast.walk(loop) if isinstance(node, ast.Call)
                  and isinstance(node.func, ast.Name) and node.func.id == "check"]
        self.assertTrue(any(any(keyword.arg == "count" and isinstance(keyword.value, ast.Constant)
                                and keyword.value.value == 100 for keyword in node.keywords)
                            for node in checks), "The real dense-selection evidence must retain count=100.")


if __name__ == "__main__":
    unittest.main(verbosity=2)
