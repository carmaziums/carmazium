"""Read bounded main-executable entitlement blobs; never validate an Apple trust chain.

Format references: Apple's xnu EXTERNAL_HEADERS/mach-o/loader.h and
osfmk/kern/cs_blobs.h; TN3125 (claimed entitlements versus profile allowlists)
and TN3126 (CodeDirectory special-slot hashes). No signing keys are used.
"""
import hashlib
import plistlib
import struct

APPLE_PAY_ENTITLEMENT = "com.apple.developer.in-app-payments"
MAX_ENTITLEMENTS = 1024 * 1024
MAX_SIGNATURE = 16 * 1024 * 1024
MAX_EXECUTABLE = 512 * 1024 * 1024
THIN_MAGICS = {
    b"\xce\xfa\xed\xfe": ("<", 28), b"\xfe\xed\xfa\xce": (">", 28),
    b"\xcf\xfa\xed\xfe": ("<", 32), b"\xfe\xed\xfa\xcf": (">", 32),
}
FAT_MAGICS = {
    b"\xca\xfe\xba\xbe": (">", 20), b"\xbe\xba\xfe\xca": ("<", 20),
    b"\xca\xfe\xba\xbf": (">", 32), b"\xbf\xba\xfe\xca": ("<", 32),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


class UniqueDict(dict):
    def __setitem__(self, key, value):
        require(key not in self, "Duplicate entitlement dictionary key")
        super().__setitem__(key, value)


def xml_entitlements(data):
    require(0 < len(data) <= MAX_ENTITLEMENTS, "XML entitlements exceed their size bound")
    try:
        text = data.decode("utf-8-sig")
        require("<!ENTITY" not in text.upper(), "XML entitlement entities are unsupported")
        value = plistlib.loads(text.encode("utf-8"), dict_type=UniqueDict)
    except Exception as error:
        raise ValueError("Malformed XML entitlement dictionary") from error
    require(isinstance(value, dict), "XML entitlements must be a dictionary")
    return value


def der_entitlements(data):
    """Decode the bounded legacy SET or version-1 application-16 dictionary.

    Unknown encodings fail closed. Both representations are checked because
    current Apple systems consume DER, not merely the legacy XML dictionary.
    """
    require(0 < len(data) <= MAX_ENTITLEMENTS, "DER entitlements exceed their size bound")
    nodes = 0

    def element(offset, limit):
        nonlocal nodes
        nodes += 1
        require(nodes <= 4096 and offset + 2 <= limit, "Truncated or excessive DER elements")
        tag, first = data[offset], data[offset + 1]
        require(tag & 31 != 31, "Unsupported DER high-tag form")
        start = offset + 2
        if first < 128:
            length = first
        else:
            count = first & 127
            require(1 <= count <= 4 and start + count <= limit, "Invalid DER length")
            require(data[start] != 0, "Noncanonical DER length")
            length = int.from_bytes(data[start:start + count], "big")
            require(length >= 128, "Noncanonical DER length")
            start += count
        end = start + length
        require(end <= limit, "DER value crosses its parent boundary")
        return tag, start, end

    def dictionary(start, end, depth):
        result = {}
        while start < end:
            tag, entry, stop = element(start, end)
            require(tag == 0x30, "DER dictionary entry must be a sequence")
            key_tag, key_start, key_end = element(entry, stop)
            require(key_tag == 0x0C, "DER entitlement keys must be UTF-8 strings")
            key = data[key_start:key_end].decode("utf-8")
            require(key and "\0" not in key and key not in result, "Invalid or duplicate DER entitlement key")
            item, item_end = value(key_end, stop, depth + 1)
            require(item_end == stop, "DER dictionary entry has extra values")
            result[key] = item
            start = stop
        return result

    def value(offset, limit, depth):
        require(depth <= 32, "DER entitlement nesting exceeds its bound")
        tag, start, end = element(offset, limit)
        payload = data[start:end]
        if tag == 0x0C:
            return payload.decode("utf-8"), end
        if tag == 0x01:
            require(payload in (b"\x00", b"\xff"), "Invalid DER boolean")
            return payload == b"\xff", end
        if tag == 0x02:
            require(1 <= len(payload) <= 8, "Unsupported DER integer")
            require(len(payload) == 1 or not (
                payload[0] == 0 and payload[1] < 128 or
                payload[0] == 255 and payload[1] >= 128
            ), "Noncanonical DER integer")
            return int.from_bytes(payload, "big", signed=True), end
        if tag == 0x04:
            return payload, end
        if tag in (0x31, 0xB0):
            return dictionary(start, end, depth), end
        if tag == 0x30:
            items = []
            while start < end:
                item, start = value(start, end, depth + 1)
                items.append(item)
            return items, end
        raise ValueError("Unsupported DER entitlement value type")

    tag, start, end = element(0, len(data))
    require(end == len(data), "DER entitlements contain trailing data")
    if tag == 0x70:
        version, version_end = value(start, end, 0)
        require(type(version) is int and version == 1, "Unsupported DER entitlement version")
        dictionary_tag, dictionary_start, dictionary_end = element(version_end, end)
        require(dictionary_tag == 0xB0 and dictionary_end == end, "Invalid version-1 DER dictionary")
        return dictionary(dictionary_start, dictionary_end, 0)
    require(tag == 0x31, "Unsupported DER entitlement dictionary encoding")
    return dictionary(start, end, 0)


def same_values(left, right, depth=0):
    require(depth <= 32, "Entitlement nesting exceeds its bound")
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(same_values(left[k], right[k], depth + 1) for k in left)
    if isinstance(left, list) and isinstance(right, list):
        return len(left) == len(right) and all(same_values(a, b, depth + 1) for a, b in zip(left, right))
    return type(left) is type(right) and left == right


def signature_entitlements(signature, bundle_id):
    require(12 <= len(signature) <= MAX_SIGNATURE, "Embedded signature exceeds its size bound")
    magic, length, count = struct.unpack_from(">III", signature)
    require(magic == 0xFADE0CC0 and 12 <= length <= len(signature), "Invalid signature SuperBlob")
    require(not any(signature[length:]), "Unexpected data after signature SuperBlob")
    require(1 <= count <= 64 and 12 + count * 8 <= length, "Invalid signature index")
    blobs, ranges = {}, []
    for index in range(count):
        slot, offset = struct.unpack_from(">II", signature, 12 + 8 * index)
        require(slot not in blobs and 12 + count * 8 <= offset <= length - 8, "Invalid or duplicate signature slot")
        blob_magic, size = struct.unpack_from(">II", signature, offset)
        require(8 <= size <= length - offset, "Signature blob crosses its boundary")
        require(all(offset + size <= a or offset >= b for a, b in ranges), "Overlapping signature blobs")
        ranges.append((offset, offset + size))
        blobs[slot] = (blob_magic, bytes(signature[offset:offset + size]))
    require(5 in blobs and 7 in blobs, "Both XML and DER signed entitlement slots are required")
    require(blobs[5][0] == 0xFADE7171 and blobs[7][0] == 0xFADE7172, "Invalid entitlement blob magic")
    xml, der = xml_entitlements(blobs[5][1][8:]), der_entitlements(blobs[7][1][8:])
    require(APPLE_PAY_ENTITLEMENT not in xml and APPLE_PAY_ENTITLEMENT not in der,
            "Unused Apple Pay entitlement com.apple.developer.in-app-payments is present")
    require(same_values(xml, der), "XML and DER entitlements disagree")
    app_id = der.get("application-identifier")
    require(isinstance(app_id, str) and app_id.endswith("." + bundle_id)
            and len(app_id) > len(bundle_id) + 1 and "*" not in app_id,
            "Signed entitlement application identifier differs from the reviewed app")
    require(0 in blobs and 0x10000 in blobs and blobs[0x10000][0] == 0xFADE0B01
            and len(blobs[0x10000][1]) > 8, "Main executable lacks a CodeDirectory or CMS signature blob")
    directories = [blob for slot, blob in blobs.items() if slot == 0 or 0x1000 <= slot < 0x1005]
    algorithms = set()
    for blob_magic, directory in directories:
        require(blob_magic == 0xFADE0C02 and len(directory) >= 44, "Invalid CodeDirectory")
        version, flags, hash_offset, _, special_count, code_count = struct.unpack_from(">6I", directory, 8)
        require(0x20400 <= version <= 0x20600 and not flags & 2,
                "Unsupported or ad-hoc CodeDirectory is not a store candidate")
        header_size = 108 if version >= 0x20600 else 96 if version >= 0x20500 else 88
        hash_size, hash_type = directory[36], directory[37]
        known = {1: ("sha1", 20), 2: ("sha256", 32), 3: ("sha256", 20), 4: ("sha384", 48)}
        require(hash_type in known, "Unsupported CodeDirectory hash algorithm")
        algorithm, size = known[hash_type]
        require(hash_size == size and 7 <= special_count <= 64 and code_count >= 1
                and hash_offset >= header_size + special_count * size
                and hash_offset + code_count * size <= len(directory), "Invalid CodeDirectory hash table")
        for slot in (5, 7):
            expected = directory[hash_offset - slot * size:hash_offset - (slot - 1) * size]
            actual = hashlib.new(algorithm, blobs[slot][1]).digest()[:size]
            require(actual == expected, "Entitlement blob differs from its CodeDirectory hash")
        algorithms.add(algorithm if hash_type != 3 else "sha256-truncated")
    return {"entitlement_keys": sorted(der), "code_directory_hash_algorithms": sorted(algorithms)}


def thin_entitlements(data, bundle_id, expected_cpu=None):
    magic = bytes(data[:4])
    require(magic in THIN_MAGICS, "Main executable slice is not a supported Mach-O")
    endian, header = THIN_MAGICS[magic]
    require(len(data) >= header, "Truncated Mach-O header")
    cpu, subtype, file_type, commands, command_bytes = struct.unpack_from(endian + "5I", data, 4)
    require(expected_cpu is None or expected_cpu == (cpu, subtype), "Fat architecture does not match its Mach-O slice")
    require(file_type == 2 and 1 <= commands <= 4096 and command_bytes <= 1024 * 1024
            and header + command_bytes <= len(data), "Invalid main-executable load-command table")
    offset, signature = header, None
    for _ in range(commands):
        require(offset + 8 <= header + command_bytes, "Truncated Mach-O load command")
        command, size = struct.unpack_from(endian + "II", data, offset)
        require(size >= 8 and size % (8 if header == 32 else 4) == 0
                and offset + size <= header + command_bytes, "Invalid Mach-O load-command length")
        if command == 0x1D:  # LC_CODE_SIGNATURE / linkedit_data_command
            require(size == 16 and signature is None, "Ambiguous Mach-O code-signature command")
            start, length = struct.unpack_from(endian + "II", data, offset + 8)
            require(start >= header + command_bytes and 12 <= length <= MAX_SIGNATURE
                    and start + length <= len(data), "Code signature is outside its Mach-O slice")
            signature = data[start:start + length]
        offset += size
    require(offset == header + command_bytes and signature is not None, "Missing or malformed code-signature load command")
    evidence = signature_entitlements(signature, bundle_id)
    return {"cpu_type": cpu, "cpu_subtype": subtype, **evidence}


def inspect_main_executable(data, bundle_id):
    require(28 <= len(data) <= MAX_EXECUTABLE, "Main executable exceeds its size bound")
    data = memoryview(data)
    magic = bytes(data[:4])
    if magic in THIN_MAGICS:
        slices = [thin_entitlements(data, bundle_id)]
    else:
        require(magic in FAT_MAGICS and len(data) >= 8, "Main executable is not a supported Mach-O")
        endian, entry_size = FAT_MAGICS[magic]
        count = struct.unpack_from(endian + "I", data, 4)[0]
        header = 8 + count * entry_size
        require(1 <= count <= 16 and header <= len(data), "Invalid fat Mach-O architecture table")
        slices, ranges, cpus = [], [], set()
        for index in range(count):
            entry = 8 + index * entry_size
            if entry_size == 20:
                cpu, subtype, start, length, align = struct.unpack_from(endian + "5I", data, entry)
            else:
                cpu, subtype, start, length, align, reserved = struct.unpack_from(endian + "IIQQII", data, entry)
                require(reserved == 0, "Invalid fat64 reserved field")
            require((cpu, subtype) not in cpus and align <= 31 and start % (1 << align) == 0
                    and start >= header and length >= 28 and start + length <= len(data), "Invalid fat Mach-O slice")
            require(all(start + length <= a or start >= b for a, b in ranges), "Overlapping fat Mach-O slices")
            cpus.add((cpu, subtype))
            ranges.append((start, start + length))
            slices.append(thin_entitlements(data[start:start + length], bundle_id, (cpu, subtype)))
    return {
        "apple_pay_entitlement_absent": True,
        "xml_and_der_entitlements_agree": True,
        "code_directory_entitlement_hashes_verified": True,
        "architectures": slices,
        "cms_signature_verified": False,
        "apple_certificate_chain_verified": False,
        "other_executables_inspected": False,
    }
