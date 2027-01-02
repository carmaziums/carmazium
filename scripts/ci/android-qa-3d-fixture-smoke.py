#!/usr/bin/env python3
"""Actual Android RN/WebView fixture exercise. No browser, account or live API.

Runs only in the explicitly selected QA emulator job after the APK's lack of
INTERNET permission has been checked. UI events use ADB; bridge success is
observed through the real component's enabled controls and callback readout.
This is emulator evidence, never physical-device FPS or signed-release proof.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

ROOT = Path(os.environ["GITHUB_WORKSPACE"])
APK = ROOT / "qa-apk/CarMazium-QA-Android.apk"
RESULTS = ROOT / "qa-emulator-results"
PACKAGE = "uk.carmazium.qa"
SOURCE = os.environ["GITHUB_SHA"]
RESULTS.mkdir(exist_ok=True)
evidence = {"schemaVersion": 1, "sourceSha": SOURCE, "packageName": PACKAGE,
            "runtime": "Android emulator React Native WebView", "physicalDevice": False,
            "productionSigning": False, "customerDelivery": False, "checks": [], "status": "running"}


def adb(*args, binary=False):
    result = subprocess.run(["adb", *map(str, args)], check=True, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=40)
    return result.stdout if binary else result.stdout.decode("utf-8", errors="replace").strip()


def save_evidence():
    (RESULTS / "native-3d-fixture-evidence.json").write_text(json.dumps(evidence, indent=2) + "\n")


def check(name, **details):
    evidence["checks"].append({"name": name, "passed": True, **details})
    save_evidence()


def hierarchy():
    adb("shell", "uiautomator", "dump", "/sdcard/carmazium-qa-ui.xml")
    return ET.fromstring(adb("shell", "cat", "/sdcard/carmazium-qa-ui.xml"))


def bounds(node):
    numbers = list(map(int, re.findall(r"\d+", node.get("bounds", ""))))
    return tuple(numbers) if len(numbers) == 4 else (0, 0, 0, 0)


def labelled(tree, label, prefix=False):
    for node in tree.iter("node"):
        value = node.get("content-desc", "")
        if (value.startswith(label) if prefix else value == label):
            x1, y1, x2, y2 = bounds(node)
            if x2 > x1 and y2 > y1:
                return node
    return None


def wait_for(predicate, message, timeout=45):
    until = time.monotonic() + timeout
    while time.monotonic() < until:
        tree = hierarchy()
        if labelled(tree, "QA fixture configuration blocked") is not None:
            raise AssertionError("Fixture gate failed closed; normal App did not start.")
        if labelled(tree, "Retry loading the 3D vehicle reference") is not None:
            raise AssertionError("Actual native reference failed to load.")
        found = predicate(tree)
        if found is not None and found is not False:
            return found
        time.sleep(0.5)
    raise AssertionError(message)


def tap(node):
    if node.get("enabled") == "false":
        raise AssertionError("Attempted disabled control: " + node.get("content-desc", ""))
    x1, y1, x2, y2 = bounds(node)
    adb("shell", "input", "tap", (x1 + x2) // 2, (y1 + y2) // 2)


def press(label):
    tap(wait_for(lambda tree: labelled(tree, label), "Missing control: " + label))


def ready(model_id):
    def condition(tree):
        fit = labelled(tree, "Fit the whole vehicle in view")
        return fit if labelled(tree, "QA model " + model_id) is not None and fit is not None and fit.get("enabled") == "true" else None
    return wait_for(condition, "Native GLB did not reach ready state: " + model_id)


def screen(name):
    png = adb("exec-out", "screencap", "-p", binary=True)
    if not png.startswith(bytes.fromhex("89504e470d0a1a0a")) or len(png) < 6000:
        raise AssertionError("Missing actual Android screenshot: " + name)
    (RESULTS / (name + ".png")).write_bytes(png)


def scroll_find(label, prefix=False, direction="down", attempts=45):
    for _ in range(attempts):
        tree = hierarchy()
        node = labelled(tree, label, prefix)
        if node is not None:
            return node
        # Swipe in the scroll container's 12dp padding, outside the WebView.
        # Swiping across its canvas would rotate the model instead.
        x = max(3, round(4 * density))
        bottom, top = round(screen_height * 0.88), round(screen_height * 0.42)
        start, end = (bottom, top) if direction == "down" else (top, bottom)
        adb("shell", "input", "swipe", x, start, x, end, 260)
    raise AssertionError("Could not scroll to actual control: " + label)


def canvas_bounds():
    tree = hierarchy()
    for node in tree.iter("node"):
        if node.get("class") == "android.webkit.WebView":
            rect = bounds(node)
            if rect[2] > rect[0] and rect[3] > rect[1]:
                return rect
    # Some Android accessibility providers omit the non-accessible canvas.
    # Its actual adjacent Fit control and native frame locate the 280dp view.
    frame = next((node for node in tree.iter("node") if node.get("resource-id", "").endswith("qa-viewer-frame")), None)
    fit = labelled(tree, "Fit the whole vehicle in view")
    if frame is None or fit is None:
        raise AssertionError("Actual WebView bounds are not observable; no synthetic tap will be claimed.")
    x1, _, x2, _ = bounds(frame)
    bottom = bounds(fit)[1] - round(8 * density)
    return x1, bottom - round(280 * density), x2, bottom


try:
    if os.environ.get("CARMAZIUM_QA_MODE") != "3d-reference":
        raise AssertionError("This runner is only for the explicitly selected 3d-reference mode.")
    metadata = json.loads((ROOT / "qa-apk/qa-build-metadata.json").read_text())
    if (metadata.get("sourceSha") != SOURCE or metadata.get("mode") != "3d-reference"
            or metadata.get("packageName") != PACKAGE or metadata.get("fixtureFlag") is not True
            or metadata.get("qaReadOnly") is not True or metadata.get("internetPermissionExpected") is not False):
        raise AssertionError("QA artifact/source/isolation metadata mismatch.")
    manifest = json.loads((ROOT / "public/assets/3D/v2/manifest.json").read_text())
    models = {model["id"]: model for model in manifest["models"]}
    if len(models) != 20:
        raise AssertionError("Expected the frozen twenty-model catalogue.")
    evidence["apkSha256"] = hashlib.sha256(APK.read_bytes()).hexdigest()
    adb("wait-for-device")
    if adb("shell", "getprop", "sys.boot_completed") != "1":
        raise AssertionError("Android emulator did not complete boot.")
    adb("install", "-r", APK)
    installed = adb("shell", "dumpsys", "package", PACKAGE)
    if "android.permission.INTERNET" in installed:
        raise AssertionError("Installed fixture unexpectedly has INTERNET permission.")
    # Only the separate synthetic QA package is cleared; never a production app.
    adb("shell", "pm", "clear", PACKAGE)
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    evidence["androidVersion"] = adb("shell", "getprop", "ro.build.version.release")
    evidence["versionCode"] = re.search(r"versionCode=(\d+)", installed).group(1)
    evidence["versionName"] = re.search(r"versionName=([^\s]+)", installed).group(1)
    provider = adb("shell", "dumpsys", "webviewupdate")
    evidence["webViewProvider"] = next((line.strip() for line in provider.splitlines() if "Current WebView package" in line), "unavailable")
    size = re.findall(r"(\d+)x(\d+)", adb("shell", "wm", "size"))[-1]
    screen_width, screen_height = map(int, size)
    density = int(re.findall(r"(\d+)", adb("shell", "wm", "density"))[-1]) / 160
    check("installed isolated offline QA APK", internetPermission=False)
    wait_for(lambda tree: labelled(tree, "QA source " + SOURCE), "Wrong source bundle installed.")

    seen = set()
    for _ in range(20):
        model_node = wait_for(lambda tree: labelled(tree, "QA model ", prefix=True), "Model selector unavailable.")
        model_id = model_node.get("content-desc").removeprefix("QA model ")
        if model_id not in models or model_id in seen:
            raise AssertionError("Unexpected/repeated bundled model: " + model_id)
        ready(model_id)
        screen(model_id + "-native-overview")
        check("actual native WebView model ready", modelId=model_id, expectedAssetSha256=models[model_id]["sha256"])
        seen.add(model_id)
        if len(seen) < 20:
            press("QA next model")
            wait_for(lambda tree: labelled(tree, "QA model " + model_id) is None, "Next model did not change.")
    if seen != set(models):
        raise AssertionError("Not all twenty bundled models were exercised.")

    press("QA 100 coincident transporter records")
    ready("hgv-transporter-v1")
    wait_for(lambda tree: labelled(tree, "QA record count 100"), "Dense fixture did not load.")
    press("Show the front of the vehicle")
    for number in [1, 50, 100]:
        group = scroll_find("100 overlapping damage marks.", prefix=True, direction="up")
        tap(group)
        tap(scroll_find(f"Select damage {number}.", prefix=True))
        wait_for(lambda tree: labelled(tree, f"QA selected damage {number}"), "Grouped native selection failed.")
        check("actual native grouped selection", recordNumber=number, count=100)
    selected_group = scroll_find("100 overlapping damage marks.", prefix=True, direction="up")
    gx1, gy1, gx2, gy2 = bounds(selected_group)
    if (selected_group.get("selected") != "true" or not (0 <= gx1 < gx2 <= screen_width and 0 <= gy1 < gy2 <= screen_height)
            or min(gx2 - gx1, gy2 - gy1) < 43.5 * density):
        raise AssertionError("The selected grouped target is clipped, undersized, or lost its selection.")
    check("selected native dense marker remains bounded with a 44dp target", bounds=[gx1, gy1, gx2, gy2])
    screen("transporter-100-native-selected")

    press("QA reset fixture")
    ready("sedan-v1")
    press("Show the front of the vehicle")
    x1, y1, x2, y2 = canvas_bounds()
    adb("shell", "input", "tap", (x1 + x2) // 2, (y1 + y2) // 2)
    wait_for(lambda tree: labelled(tree, "QA surface taps 0"), "Buyer fixture allowed a surface edit.")
    check("buyer surface is read-only")
    press("QA surface tap mode")
    ready("sedan-v1")
    press("Show the front of the vehicle")
    x1, y1, x2, y2 = canvas_bounds()
    cy = round(y1 + (y2 - y1) * 0.55)
    adb("shell", "input", "swipe", round(x1 + (x2 - x1) * 0.4), cy, round(x1 + (x2 - x1) * 0.6), cy, 450)
    wait_for(lambda tree: labelled(tree, "QA surface taps 0"), "Rotation drag created an exact damage point.")
    press("Show the front of the vehicle")
    for fx, fy in [(0.5, 0.5), (0.5, 0.6), (0.45, 0.45)]:
        adb("shell", "input", "tap", round(x1 + (x2 - x1) * fx), round(y1 + (y2 - y1) * fy))
        time.sleep(0.4)
        tree = hierarchy()
        value = labelled(tree, "QA surface taps ", prefix=True)
        if value is not None and value.get("content-desc") != "QA surface taps 0":
            break
    tap_node = scroll_find("QA last surface tap ", prefix=True)
    hit = json.loads(tap_node.get("content-desc").removeprefix("QA last surface tap "))
    panel = next((item for item in models["sedan-v1"]["panels"] if item["id"] == hit.get("zoneId")), None)
    if (hit.get("referenceSchemaVersion") != 2 or hit.get("referenceModelId") != "sedan-v1" or panel is None
            or hit.get("view") != panel["view"] or any(type(hit.get("point", {}).get(axis)) not in (int, float)
            or not 0 <= hit["point"][axis] <= 1 for axis in ["fx", "fy", "fz"])):
        raise AssertionError("Actual semantic bridge callback did not match the saved model/panel contract.")
    check("actual native exact surface tap and drag rejection", tap=hit)
    screen("sedan-native-exact-tap")

    press("QA seller editor mode")
    ready("sedan-v1")
    tap(scroll_find("Select a damage area manually"))
    front = next(panel for panel in models["sedan-v1"]["panels"] if panel["view"] == "FRONT")
    tap(scroll_find("Select " + front["label"], prefix=True))
    wait_for(lambda tree: labelled(tree, "QA pending damage true"), "Actual seller editor did not start a local pending entry.")
    tap(scroll_find("Add damage report"))
    wait_for(lambda tree: labelled(tree, "QA record count 4"), "Actual seller editor did not save the in-memory entry.")
    wait_for(lambda tree: labelled(tree, "QA pending damage false"), "Local seller pending state was not cleared.")
    check("actual seller editor local manual area and add", count=4, apiMutations=0)
    screen("sedan-native-seller-local-add")
    press("QA reset fixture")
    ready("sedan-v1")
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
    ready("sedan-v1")
    check("actual native background and foreground resume")
    evidence["status"] = "passed"
except Exception as error:
    evidence["status"] = "failed"
    evidence["failure"] = str(error)
    try:
        screen("fixture-failure")
    except Exception:
        pass
    raise
finally:
    save_evidence()
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a") as stream:
            stream.write(f"### Isolated Android 3D fixture: {evidence['status']}\n"
                         f"- Source: `{SOURCE}`\n- Actual passed checks: {len(evidence['checks'])}\n"
                         "- Actual RN/WebView with bundled assets; no INTERNET permission or authenticated app bootstrap.\n"
                         "- Synthetic local evidence only. Emulator GPU/controls are not physical Android/iOS, production signing, or customer delivery proof.\n")
