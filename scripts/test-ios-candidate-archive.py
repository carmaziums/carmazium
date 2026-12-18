#!/usr/bin/env python3
"""Synthetic IPA rejection tests; never contacts Expo or Apple."""
import hashlib
import importlib.util
import json
import plistlib
import stat
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
import ios_archive_entitlements as entitlement_reader

SCRIPT = Path(__file__).with_name("verify-ios-candidate-archive.py")
spec = importlib.util.spec_from_file_location("ios_archive", SCRIPT)
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)

FIXTURE_ENTITLEMENTS = {
    "application-identifier": "FIXTUREPREFIX.uk.carmazium.app",
    "com.apple.developer.team-identifier": "FIXTUREPREFIX",
    "get-task-allow": False,
    "keychain-access-groups": ["FIXTUREPREFIX.uk.carmazium.app"],
}

# Independently encoded with OpenSSL ASN1_generate_nconf from the DECODED
# version-1 example in Apple's TN3125. These are a reconstruction, NOT bytes
# obtained from an Apple-signed app/profile. This fixed fixture never invokes
# the test encoder below. The example's public prefix is not CarMazium's team.
# https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles
TN3125_V1_RECONSTRUCTION = bytes.fromhex(
    "7081dd020101b081d730520c166170706c69636174696f6e2d6964656e746966696572"
    "0c38534b4d4d4539453259382e636f6d2e6578616d706c652e6170706c652d73616d"
    "706c65636f64652e50726f66696c654578706c61696e657230310c23636f6d2e6170"
    "706c652e646576656c6f7065722e7465616d2d6964656e7469666965720c0a534b4d"
    "4d45394532593830130c0e6765742d7461736b2d616c6c6f770101ff30390c166b65"
    "79636861696e2d6163636573732d67726f757073301f0c0c534b4d4d453945325938"
    "2e2a0c0f636f6d2e6170706c652e746f6b656e"
)


def tlv(tag, payload):
    size = len(payload)
    length = bytes([size]) if size < 128 else bytes([128 + (size.bit_length() + 7) // 8]) + size.to_bytes((size.bit_length() + 7) // 8, "big")
    return bytes([tag]) + length + payload


def der_value(value, dictionary_tag=0xB0):
    if isinstance(value, dict):
        return tlv(dictionary_tag, b"".join(tlv(0x30, der_value(k) + der_value(v, dictionary_tag)) for k, v in sorted(value.items())))
    if isinstance(value, list):
        return tlv(0x30, b"".join(der_value(v, dictionary_tag) for v in value))
    if isinstance(value, bool):
        return tlv(1, b"\xff" if value else b"\0")
    if isinstance(value, str):
        return tlv(0x0C, value.encode("utf-8"))
    if isinstance(value, bytes):
        return tlv(4, value)
    if isinstance(value, int):
        size = max(1, (value.bit_length() + 8) // 8)
        return tlv(2, value.to_bytes(size, "big", signed=True))
    raise ValueError("Unsupported synthetic fixture value")


def der_dictionary(value, modern=True):
    payload = der_value(value, 0xB0 if modern else 0x31)
    return tlv(0x70, tlv(2, b"\x01") + payload) if modern else payload


def blob(magic, payload):
    return struct.pack(">II", magic, len(payload) + 8) + payload


def code_directory(xml, der, hash_type=2):
    algorithm, size = {1: ("sha1", 20), 2: ("sha256", 32), 3: ("sha256", 20), 4: ("sha384", 48)}[hash_type]
    identifier = b"uk.carmazium.app\0"
    hash_offset = 88 + len(identifier) + 7 * size
    result = bytearray(hash_offset + size)
    struct.pack_into(">9I", result, 0, 0xFADE0C02, len(result), 0x20400, 0, hash_offset, 88, 7, 1, 64)
    result[36:40] = bytes([size, hash_type, 0, 12])
    result[88:88 + len(identifier)] = identifier
    for slot, payload in [(5, xml), (7, der)]:
        result[hash_offset - slot * size:hash_offset - (slot - 1) * size] = hashlib.new(algorithm, payload).digest()[:size]
    return bytes(result)


def superblob(items):
    offset = 12 + len(items) * 8
    entries, values = [], []
    for slot, data in items:
        entries.append(struct.pack(">II", slot, offset))
        values.append(data)
        offset += len(data)
    return struct.pack(">III", 0xFADE0CC0, offset, len(items)) + b"".join(entries + values)


def signature(xml=None, der=None, *, omit=(), duplicate=None, alternate=False):
    xml = blob(0xFADE7171, plistlib.dumps(FIXTURE_ENTITLEMENTS) if xml is None else xml)
    der = blob(0xFADE7172, der_dictionary(FIXTURE_ENTITLEMENTS) if der is None else der)
    items = [(0, code_directory(xml, der)), (5, xml), (7, der),
             (0x10000, blob(0xFADE0B01, b"SYNTHETIC CMS PLACEHOLDER; NOT AN APPLE SIGNATURE"))]
    if alternate:
        items.append((0x1000, code_directory(xml, der, hash_type=4)))
    if duplicate is not None:
        items.append(next(item for item in items if item[0] == duplicate))
    return superblob([item for item in items if item[0] not in omit])


def macho(signature_bytes=None, *, endian="<", bits=64, subtype=0):
    signature_bytes = signature() if signature_bytes is None else signature_bytes
    magic, cpu = (0xFEEDFACF, 0x0100000C) if bits == 64 else (0xFEEDFACE, 12)
    header = struct.pack(endian + ("8I" if bits == 64 else "7I"), magic, cpu, subtype, 2, 1, 16, 0, *([0] if bits == 64 else []))
    command = struct.pack(endian + "4I", 0x1D, 16, 64, len(signature_bytes))
    return (header + command).ljust(64, b"\0") + signature_bytes


def fat_macho(slices, *, wide=False, endian=">"):
    entry_size = 32 if wide else 20
    start = (8 + len(slices) * entry_size + 15) & ~15
    result = bytearray(start)
    struct.pack_into(endian + "II", result, 0, 0xCAFEBABF if wide else 0xCAFEBABE, len(slices))
    for index, data in enumerate(slices):
        cpu, subtype = struct.unpack_from("<II", data, 4)
        entry = (cpu, subtype, start, len(data), 4)
        struct.pack_into(endian + ("IIQQII" if wide else "5I"), result, 8 + index * entry_size, *entry, *([0] if wide else []))
        result.extend(data)
        start = (len(result) + 15) & ~15
        result.extend(b"\0" * (start - len(result)))
    return bytes(result)


class ReviewedIpaTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="ios-archive-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def ipa(self, changes=None, *, binary=False, names=None, raw_plist=None, executable=None, executable_names=None, executable_mode=None):
        info = {
            "CFBundleIdentifier": "uk.carmazium.app",
            "CFBundleShortVersionString": "1.0.2",
            "CFBundleVersion": "127",
            "CFBundleSupportedPlatforms": ["iPhoneOS"],
            "CFBundleExecutable": "CarMazium",
        }
        info.update(changes or {})
        path = self.root / "candidate.ipa"
        data = raw_plist if raw_plist is not None else plistlib.dumps(
            info, fmt=plistlib.FMT_BINARY if binary else plistlib.FMT_XML
        )
        with zipfile.ZipFile(path, "w") as archive:
            for name in names if names is not None else ["Payload/CarMazium.app/Info.plist"]:
                archive.writestr(name, data)
            for name in executable_names if executable_names is not None else ["Payload/CarMazium.app/CarMazium"]:
                entry = zipfile.ZipInfo(name)
                if executable_mode is not None:
                    entry.create_system = 3
                    entry.external_attr = executable_mode << 16
                archive.writestr(entry, macho() if executable is None else executable)
            archive.writestr("Payload/CarMazium.app/FixtureBytes", b"x" * 2048)
        metadata = {
            "expected_ipa_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "bundle_identifier": "uk.carmazium.app",
            "app_version": "1.0.2",
            "app_build_version": "127",
        }
        return path, metadata

    def test_accepts_xml_and_binary_plist_without_claiming_device_qa(self):
        for binary in [False, True]:
            with self.subTest(binary=binary):
                path, metadata = self.ipa(binary=binary)
                result = validator.verify_archive(path, metadata)
                self.assertEqual(result["ipa_sha256"], metadata["expected_ipa_sha256"])
                self.assertEqual(result["packaged_bundle_identifier"], "uk.carmazium.app")
                self.assertFalse(result["physical_device_tested"])
                self.assertFalse(result["approved_for_customer_distribution"])
                self.assertTrue(result["main_executable_entitlements"]["apple_pay_entitlement_absent"])
                self.assertFalse(result["main_executable_entitlements"]["cms_signature_verified"])
                self.assertFalse(result["main_executable_entitlements"]["apple_certificate_chain_verified"])

    def test_rejects_wrong_and_missing_reviewed_checksum(self):
        path, metadata = self.ipa()
        for digest in ["0" * 64, "", "a" * 63, "not-a-checksum"]:
            with self.subTest(digest=digest):
                with self.assertRaises(ValueError):
                    validator.verify_archive(path, {**metadata, "expected_ipa_sha256": digest})

    def test_rejects_changed_download_bytes(self):
        path, metadata = self.ipa()
        with path.open("ab") as output:
            output.write(b"tampered")
        with self.assertRaisesRegex(ValueError, "bytes differ"):
            validator.verify_archive(path, metadata)

    def test_rejects_wrong_metadata_identity(self):
        path, metadata = self.ipa()
        for key, value in [("bundle_identifier", "uk.carmazium.qa"), ("app_version", "1.0.1")]:
            with self.subTest(key=key):
                with self.assertRaisesRegex(ValueError, "original CarMazium"):
                    validator.verify_archive(path, {**metadata, key: value})

    def test_rejects_wrong_packaged_bundle_version_or_build(self):
        for key, value in [
            ("CFBundleIdentifier", "uk.carmazium.qa"),
            ("CFBundleShortVersionString", "1.0.1"),
            ("CFBundleVersion", "126"),
        ]:
            with self.subTest(key=key):
                path, metadata = self.ipa({key: value})
                with self.assertRaisesRegex(ValueError, "Packaged iOS"):
                    validator.verify_archive(path, metadata)

    def test_rejects_simulator_and_malformed_platform_values(self):
        for value in [[], ["iPhoneSimulator"], "iPhoneOS", "not-iPhoneOS", ["iPhoneOS", 123]]:
            with self.subTest(value=value):
                path, metadata = self.ipa({"CFBundleSupportedPlatforms": value})
                with self.assertRaisesRegex(ValueError, "physical iPhone"):
                    validator.verify_archive(path, metadata)

    def test_rejects_missing_or_ambiguous_main_application(self):
        for names in [[], ["Payload/One.app/Info.plist", "Payload/Two.app/Info.plist"]]:
            with self.subTest(names=names):
                path, metadata = self.ipa(names=names)
                with self.assertRaisesRegex(ValueError, "exactly one"):
                    validator.verify_archive(path, metadata)

    def test_rejects_oversized_or_invalid_main_plist(self):
        path, metadata = self.ipa(raw_plist=b"x" * (1024 * 1024 + 1))
        with self.assertRaisesRegex(ValueError, "bounded"):
            validator.verify_archive(path, metadata)
        path, metadata = self.ipa(raw_plist=b"invalid plist")
        with self.assertRaises(Exception):
            validator.verify_archive(path, metadata)

    def test_rejects_small_files_and_symlinks(self):
        path, metadata = self.ipa()
        link = self.root / "linked.ipa"
        link.symlink_to(path)
        with self.assertRaisesRegex(ValueError, "regular file"):
            validator.verify_archive(link, metadata)
        path.write_bytes(b"small")
        with self.assertRaisesRegex(ValueError, "regular file"):
            validator.verify_archive(path, metadata)

    def test_cli_records_verified_bytes_and_refuses_to_overwrite_existing_evidence(self):
        path, metadata = self.ipa()
        input_path, output_path = self.root / "metadata.json", self.root / "verified.json"
        input_path.write_text(json.dumps(metadata), encoding="utf-8")
        args = [sys.executable, str(SCRIPT), str(path), str(input_path), str(output_path)]
        result = subprocess.run(args, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        evidence = json.loads(output_path.read_text(encoding="utf-8"))
        self.assertEqual(evidence["ipa_sha256"], metadata["expected_ipa_sha256"])
        self.assertFalse(evidence["approved_for_customer_distribution"])
        again = subprocess.run(args, capture_output=True, text=True)
        self.assertNotEqual(again.returncode, 0)

    def test_observed_sdk_fields_are_recorded_without_a_speculative_version_gate(self):
        fields = {"DTSDKName": "iphoneos-fixture", "DTXcode": "fixture", "DTXcodeBuild": "fixture-build", "MinimumOSVersion": "fixture-minimum"}
        path, metadata = self.ipa(fields)
        self.assertEqual(validator.verify_archive(path, metadata)["packaged_toolchain"], fields)
        path, metadata = self.ipa()
        self.assertEqual(validator.verify_archive(path, metadata)["packaged_toolchain"], {})

    def test_independent_fixed_reconstruction_of_apple_v1_example(self):
        self.assertEqual(entitlement_reader.der_entitlements(TN3125_V1_RECONSTRUCTION), {
            "application-identifier": "SKMME9E2Y8.com.example.apple-samplecode.ProfileExplainer",
            "com.apple.developer.team-identifier": "SKMME9E2Y8", "get-task-allow": True,
            "keychain-access-groups": ["SKMME9E2Y8.*", "com.apple.token"],
        })

    def test_all_main_executable_slices_and_hash_algorithms_are_checked(self):
        signed = signature(alternate=True)
        variants = [macho(signed, bits=bits, endian=endian) for bits in (32, 64) for endian in ("<", ">")]
        variants += [fat_macho([macho(signed), macho(signed, subtype=2)], wide=wide, endian=endian)
                     for wide in (False, True) for endian in ("<", ">")]
        for executable in variants:
            with self.subTest(magic=executable[:4]):
                path, metadata = self.ipa(executable=executable)
                result = validator.verify_archive(path, metadata)["main_executable_entitlements"]
                self.assertTrue(result["code_directory_entitlement_hashes_verified"])
                self.assertTrue(all(a["code_directory_hash_algorithms"] == ["sha256", "sha384"] for a in result["architectures"]))

    def test_rejects_apple_pay_in_xml_der_or_a_later_architecture(self):
        paid = {**FIXTURE_ENTITLEMENTS, entitlement_reader.APPLE_PAY_ENTITLEMENT: ["merchant.fixture"]}
        for xml, der in [(plistlib.dumps(paid), None), (None, der_dictionary(paid)), (plistlib.dumps(paid), der_dictionary(paid))]:
            with self.subTest(xml=xml is not None, der=der is not None):
                bad = macho(signature(xml=xml, der=der), subtype=2)
                for executable in (bad, fat_macho([macho(), bad])):
                    path, metadata = self.ipa(executable=executable)
                    with self.assertRaisesRegex(ValueError, "Apple Pay entitlement"):
                        validator.verify_archive(path, metadata)

    def test_rejects_xml_der_disagreement_and_changed_entitlement_hashes(self):
        der = der_dictionary({**FIXTURE_ENTITLEMENTS, "get-task-allow": True})
        path, metadata = self.ipa(executable=macho(signature(der=der)))
        with self.assertRaisesRegex(ValueError, "disagree"):
            validator.verify_archive(path, metadata)
        for slot in (5, 7):
            signed = bytearray(signature())
            code_offset = struct.unpack_from(">I", signed, 16)[0]
            hash_offset = struct.unpack_from(">I", signed, code_offset + 16)[0]
            signed[code_offset + hash_offset - slot * 32] ^= 1
            path, metadata = self.ipa(executable=macho(signed))
            with self.assertRaisesRegex(ValueError, "CodeDirectory hash"):
                validator.verify_archive(path, metadata)

    def test_legacy_der_and_common_values_are_supported(self):
        values = {**FIXTURE_ENTITLEMENTS, "fixture-data": b"data", "fixture-number": 2, "fixture-negative": -2,
                  "fixture-dictionary": {"nested": ["one", False]}}
        for modern in (False, True):
            path, metadata = self.ipa(executable=macho(signature(xml=plistlib.dumps(values), der=der_dictionary(values, modern))))
            self.assertTrue(validator.verify_archive(path, metadata)["main_executable_entitlements"]["xml_and_der_entitlements_agree"])

    def test_rejects_missing_duplicate_or_truncated_signature_slots(self):
        for omitted in (0, 5, 7, 0x10000):
            path, metadata = self.ipa(executable=macho(signature(omit=(omitted,))))
            with self.assertRaises(ValueError):
                validator.verify_archive(path, metadata)
        for duplicate in (0, 5, 7, 0x10000):
            path, metadata = self.ipa(executable=macho(signature(duplicate=duplicate)))
            with self.assertRaisesRegex(ValueError, "duplicate signature slot"):
                validator.verify_archive(path, metadata)
        for signed in (signature()[:-1], b"bad", struct.pack(">III", 0xFADE0CC0, 12, 1000)):
            path, metadata = self.ipa(executable=macho(signed))
            with self.assertRaises(ValueError):
                validator.verify_archive(path, metadata)

    def test_rejects_ambiguous_or_unsafe_executable_lookup(self):
        for value in (None, "", "../Elsewhere", "Nested/CarMazium", "Nested\\CarMazium", ".", "..", "bad\0name"):
            path, metadata = self.ipa({"CFBundleExecutable": value}, binary=True)
            with self.assertRaisesRegex(ValueError, "safe executable"):
                validator.verify_archive(path, metadata)
        for names in ([], ["Payload/CarMazium.app/CarMazium"] * 2):
            path, metadata = self.ipa(executable_names=names)
            with self.assertRaisesRegex(ValueError, "exactly one main executable"):
                validator.verify_archive(path, metadata)
        path, metadata = self.ipa(executable_mode=stat.S_IFLNK | 0o777)
        with self.assertRaisesRegex(ValueError, "regular archive member"):
            validator.verify_archive(path, metadata)

    def test_rejects_noncanonical_main_member_aliases_that_can_overwrite_checked_bytes(self):
        paid = {**FIXTURE_ENTITLEMENTS, entitlement_reader.APPLE_PAY_ENTITLEMENT: ["merchant.fixture"]}
        replacement = macho(signature(xml=plistlib.dumps(paid), der=der_dictionary(paid)))
        patterns = [
            "Payload/CarMazium.app/./{}", "Payload/CarMazium.app/Nested/../{}",
            "Payload//CarMazium.app/{}", "Payload/CarMazium.app//{}",
            "./Payload/CarMazium.app/{}", "/Payload/CarMazium.app/{}",
            "Payload\\CarMazium.app\\{}", "C:/Payload/CarMazium.app/{}",
            "Other/../Payload/CarMazium.app/{}",
        ]
        for basename, content in [("CarMazium", replacement), ("Info.plist", b"different Info.plist")]:
            for pattern in patterns:
                with self.subTest(alias=pattern.format(basename)):
                    path, metadata = self.ipa()
                    with zipfile.ZipFile(path, "a") as archive:
                        archive.writestr(pattern.format(basename), content)
                    metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
                    with self.assertRaisesRegex(ValueError, "canonical relative paths"):
                        validator.verify_archive(path, metadata)

    def test_rejects_duplicate_case_and_directory_aliases_of_main_members(self):
        for alias in [
            "Payload/CarMazium.app/Info.plist", "Payload/CarMazium.app/info.plist",
            "Payload/CarMazium.app/CarMazium", "Payload/CarMazium.app/carmazium",
            "Payload/CarMazium.app/Info.plist/", "Payload/CarMazium.app/CarMazium/",
            "Payload/CarMazium.app/Info.plist/child", "Payload/CarMazium.app/CarMazium/child",
        ]:
            with self.subTest(alias=alias):
                path, metadata = self.ipa()
                with zipfile.ZipFile(path, "a") as archive:
                    archive.writestr(alias, b"conflicting main member")
                metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
                with self.assertRaisesRegex(ValueError, "exactly one.*archive aliases"):
                    validator.verify_archive(path, metadata)

    def test_rejects_unicode_alias_of_the_named_executable(self):
        path, metadata = self.ipa({"CFBundleExecutable": "CarM\u00e1zium"}, executable_names=["Payload/CarMazium.app/CarM\u00e1zium"])
        with zipfile.ZipFile(path, "a") as archive:
            archive.writestr("Payload/CarMazium.app/CarMa\u0301zium", macho())
        metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, "exactly one main executable.*archive aliases"):
            validator.verify_archive(path, metadata)

    def test_rejects_extra_main_app_roots_even_without_another_info_plist(self):
        for extra in ["Payload/Other.app/", "Payload/Other.app/FixtureBytes", "Payload/Other.APP/Other",
                      "payload/CarMazium.app/FixtureBytes", "Payload/carmazium.app/CarMazium"]:
            with self.subTest(extra=extra):
                path, metadata = self.ipa()
                with zipfile.ZipFile(path, "a") as archive:
                    archive.writestr(extra, b"unreviewed second main app")
                metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
                with self.assertRaisesRegex(ValueError, "exactly one main-app payload root"):
                    validator.verify_archive(path, metadata)

    def test_rejects_file_or_symlink_main_app_ancestors_but_accepts_directories(self):
        for ancestor in ["Payload", "Payload/CarMazium.app"]:
            for mode in (stat.S_IFREG | 0o644, stat.S_IFLNK | 0o777):
                path, metadata = self.ipa()
                entry = zipfile.ZipInfo(ancestor)
                entry.create_system = 3
                entry.external_attr = mode << 16
                with zipfile.ZipFile(path, "a") as archive:
                    archive.writestr(entry, b"conflicting ancestor")
                metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
                with self.assertRaisesRegex(ValueError, "ancestors must be directories"):
                    validator.verify_archive(path, metadata)
        path, metadata = self.ipa()
        with zipfile.ZipFile(path, "a") as archive:
            archive.writestr("Payload/", b"")
            archive.writestr("Payload/CarMazium.app/", b"")
        metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        self.assertTrue(validator.verify_archive(path, metadata)["main_executable_entitlements"]["apple_pay_entitlement_absent"])

    def test_does_not_trust_entitlement_filenames_or_an_unsigned_executable(self):
        path, metadata = self.ipa(executable=b"not a Mach-O executable" + b"\0" * 100)
        with zipfile.ZipFile(path, "a") as archive:
            archive.writestr("Payload/CarMazium.app/archived-expanded-entitlements.xcent", plistlib.dumps(FIXTURE_ENTITLEMENTS))
            archive.writestr("Payload/CarMazium.app/embedded.mobileprovision", b"synthetic profile allowlist")
        metadata["expected_ipa_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, "Mach-O"):
            validator.verify_archive(path, metadata)

    def test_rejects_load_command_and_fat_slice_bounds(self):
        variants = []
        for field, value in [(16, 0), (20, 1024 * 1024 + 1), (36, 0), (40, 1), (44, 0xFFFFFFF0)]:
            damaged = bytearray(macho())
            struct.pack_into("<I", damaged, field, value)
            variants.append(damaged)
        damaged = bytearray(fat_macho([macho(), macho(subtype=2)]))
        struct.pack_into(">I", damaged, 16, 0xFFFFFFF0)
        variants.append(damaged)
        damaged = bytearray(fat_macho([macho(), macho(subtype=2)]))
        first_offset = struct.unpack_from(">I", damaged, 16)[0]
        struct.pack_into(">I", damaged, 36, first_offset)
        variants.append(damaged)
        for executable in variants:
            with self.subTest(header=executable[:48]):
                path, metadata = self.ipa(executable=executable)
                with self.assertRaises(ValueError):
                    validator.verify_archive(path, metadata)

    def test_rejects_duplicate_xml_and_der_keys_and_hidden_extra_values(self):
        xml = plistlib.dumps(FIXTURE_ENTITLEMENTS).replace(b"<dict>", b"<dict><key>get-task-allow</key><false/>", 1)
        with self.assertRaisesRegex(ValueError, "XML"):
            entitlement_reader.xml_entitlements(xml)
        pair = tlv(0x30, der_value("application-identifier") + der_value("fixture"))
        duplicate = tlv(0x70, tlv(2, b"\x01") + tlv(0xB0, pair + pair))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            entitlement_reader.der_entitlements(duplicate)
        hidden = tlv(0x30, der_value("application-identifier") + der_value("fixture") + pair)
        with self.assertRaisesRegex(ValueError, "extra values"):
            entitlement_reader.der_entitlements(tlv(0x70, tlv(2, b"\x01") + tlv(0xB0, hidden)))

    def test_rejects_noncanonical_unknown_truncated_or_deep_der(self):
        nested = "value"
        for _ in range(40):
            nested = [nested]
        malformed = [b"\x70\x80\0\0", b"\x70\x81\x01\0", b"\x7f\0", b"\x70\x02\x02", b"\x31\0extra",
                     tlv(0x70, tlv(2, b"\x02") + tlv(0xB0, b"")), der_dictionary({"deep": nested})]
        for data in malformed:
            with self.subTest(data=data[:20]):
                with self.assertRaises(ValueError):
                    entitlement_reader.der_entitlements(data)


if __name__ == "__main__":
    unittest.main()
