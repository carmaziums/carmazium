#!/usr/bin/env python3
"""Verify reviewed IPA bytes, app identity and main-executable entitlements.

This does not claim physical-device QA, validate Apple distribution approval,
submit an app, or change signing credentials.
"""
import hashlib
import json
import re
import stat
import sys
import unicodedata
import zipfile
import plistlib
from pathlib import Path
from ios_archive_entitlements import MAX_EXECUTABLE, UniqueDict, inspect_main_executable


def main_app_members(archive):
    """Reject archive aliases rather than normalizing a different member to trust."""
    members = archive.infolist()
    roots = set()
    for member in members:
        name = member.filename
        parts = name.removesuffix("/").split("/")
        if (member.orig_filename != name or not name or "\\" in name
                or re.match(r"^[A-Za-z]:", name)
                or any(part in ("", ".", "..") for part in parts)):
            raise ValueError("IPA member paths must be canonical relative paths without aliases")
        if len(parts) >= 2 and parts[0].casefold() == "payload" and parts[1].lower().endswith(".app"):
            roots.add("/".join(parts[:2]))
    if len(roots) != 1:
        raise ValueError("IPA must contain exactly one main-app payload root")
    root = roots.pop()
    if not re.fullmatch(r"Payload/[^/]+\.app", root):
        raise ValueError("IPA main-app payload root must use its canonical spelling")
    for member in members:
        if member.filename.removesuffix("/") in ("Payload", root):
            kind = stat.S_IFMT(member.external_attr >> 16)
            if not member.is_dir() or kind not in (0, stat.S_IFDIR):
                raise ValueError("Main-app archive ancestors must be directories")
    return root, members


def unique_main_member(members, name, label):
    # Some extraction filesystems compare names case-insensitively or normalize
    # Unicode. A second alias must never overwrite the exact member inspected.
    def comparable(value):
        return unicodedata.normalize("NFC", value.removesuffix("/")).casefold()

    target = comparable(name)
    matches = [member for member in members if comparable(member.filename) == target]
    if (len(matches) != 1 or matches[0].filename != name
            or any(comparable(member.filename).startswith(target + "/") for member in members)):
        raise ValueError("IPA must contain exactly one " + label + " without archive aliases")
    return matches[0]


def read_member(archive, member, limit, label):
    kind = stat.S_IFMT(member.external_attr >> 16)
    if member.is_dir() or kind not in (0, stat.S_IFREG) or member.flag_bits & 1:
        raise ValueError(label + " must be an unencrypted regular archive member")
    if not 0 < member.file_size <= limit:
        raise ValueError(label + " exceeds its bounded size")
    with archive.open(member) as source:
        data = source.read(limit + 1)
    if len(data) != member.file_size or len(data) > limit:
        raise ValueError(label + " has an inconsistent archive size")
    return data


def verify_archive(ipa_path, metadata):
    path = Path(ipa_path)
    expected = metadata.get("expected_ipa_sha256", "")
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("Reviewed IPA checksum is missing or invalid")
    if metadata.get("bundle_identifier") != "uk.carmazium.app" or metadata.get("app_version") != "1.0.2":
        raise ValueError("Reviewed IPA identity must remain the original CarMazium app")
    if path.is_symlink() or not path.is_file() or not 1024 <= path.stat().st_size <= 1024 ** 3:
        raise ValueError("IPA must be a regular file between 1 KiB and 1 GiB")
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    actual = digest.hexdigest()
    if actual != expected:
        raise ValueError("IPA bytes differ from the explicit reviewed SHA-256")
    with zipfile.ZipFile(path) as archive:
        root, members = main_app_members(archive)
        info_member = unique_main_member(members, root + "/Info.plist", "main-app Info.plist")
        info = plistlib.loads(read_member(archive, info_member, 1024 * 1024, "Main Info.plist"), dict_type=UniqueDict)
        if not isinstance(info, dict) or info.get("CFBundleIdentifier") != metadata["bundle_identifier"]:
            raise ValueError("Packaged iOS bundle identifier differs from the reviewed original app")
        if info.get("CFBundleShortVersionString") != metadata["app_version"]:
            raise ValueError("Packaged iOS app version differs from the reviewed candidate")
        if str(info.get("CFBundleVersion", "")) != metadata.get("app_build_version"):
            raise ValueError("Packaged iOS build number differs from EAS metadata")
        platforms = info.get("CFBundleSupportedPlatforms")
        if not isinstance(platforms, list) or any(not isinstance(value, str) for value in platforms) or "iPhoneOS" not in platforms:
            raise ValueError("IPA is not packaged for a physical iPhone")
        executable = info.get("CFBundleExecutable")
        if (not isinstance(executable, str) or not executable or len(executable.encode("utf-8")) > 255
                or executable in (".", "..") or any(c in executable for c in ("/", "\\", "\0"))):
            raise ValueError("Main Info.plist must name a single safe executable basename")
        executable_path = root + "/" + executable
        executable_member = unique_main_member(members, executable_path, "main executable named by Info.plist")
        entitlements = inspect_main_executable(
            read_member(archive, executable_member, MAX_EXECUTABLE, "Main executable"), metadata["bundle_identifier"]
        )
    return {
        **metadata,
        "ipa_sha256": actual,
        "ipa_size_bytes": path.stat().st_size,
        "packaged_bundle_identifier": info["CFBundleIdentifier"],
        "packaged_app_version": info["CFBundleShortVersionString"],
        "packaged_build_version": str(info["CFBundleVersion"]),
        "packaged_toolchain": {key: info[key] for key in (
            "DTSDKName", "DTXcode", "DTXcodeBuild", "MinimumOSVersion"
        ) if key in info},
        "packaged_main_executable": executable_path,
        "main_executable_entitlements": entitlements,
        "approved_for_customer_distribution": False,
        "physical_device_tested": False,
    }


if __name__ == "__main__":
    try:
        if len(sys.argv) != 4:
            raise ValueError("Usage: verify-ios-candidate-archive.py <ipa> <metadata.json> <verified.json>")
        metadata = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
        evidence = verify_archive(sys.argv[1], metadata)
        with Path(sys.argv[3]).open("x", encoding="utf-8") as output:
            json.dump(evidence, output, indent=2)
            output.write("\n")
        print("Exact reviewed IPA bytes and app identity verified; main executable XML/DER entitlements omit Apple Pay. CMS/certificate trust and device QA are not verified.")
    except Exception as error:
        print("iOS IPA verification blocked: " + str(error), file=sys.stderr)
        sys.exit(1)
