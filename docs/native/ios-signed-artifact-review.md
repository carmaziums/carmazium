# iOS candidate: packaged entitlement evidence

The existing reviewed-upload workflow verifies the exact source revision, EAS
production build identity, independently supplied IPA SHA-256, original app ID,
version and build number before sending the existing IPA for Apple processing.
The archive verifier now also checks that the **main executable** does not claim
`com.apple.developer.in-app-payments`. This check supports the removal of unused
Apple Pay configuration; it does not establish that PassKit is absent from the
binary or that Apple has accepted the explanation.

Run the existing command against the exact candidate bytes and reviewed metadata:

```sh
python3 scripts/verify-ios-candidate-archive.py candidate.ipa reviewed-metadata.json evidence.json
```

The metadata must contain the expected IPA checksum and the identity fields
validated by `verify-ios-release-candidate.mjs`. Existing output is never
overwritten. A failed or unsupported parse blocks the command; it must not be
treated as evidence that an entitlement is absent.

## What the archive check establishes

The verifier locates the single main app's `Info.plist`, obtains its actual
`CFBundleExecutable`, and reads that exact regular ZIP member. Member paths must
be canonical relative paths, with exactly one top-level payload app root. Dot
segments, repeated separators, backslash aliases, ambiguous main-member names
and file/directory collisions are rejected rather than normalized or extracted.
It follows each
Mach-O architecture's `LC_CODE_SIGNATURE` into the embedded signature structure.
It requires bounded, unambiguous XML and DER entitlement slots, rejects the Apple
Pay key in either representation, checks the dictionaries agree, and checks their
hashes in every supported CodeDirectory. An entitlement file elsewhere in the
archive cannot substitute for these embedded blobs.

The parser supports 32/64-bit thin and fat Mach-O containers, legacy DER SET
dictionaries and the version-1 application-16/context-16 dictionary. Unknown
versions, malformed lengths, duplicate entries, overlapping slices or blobs,
missing required signature components, hash mismatches and inconsistent XML/DER
are rejected. Resource limits bound archive-member size, signature size, load
commands, architectures, entitlement size, DER nesting and element count.

Evidence records the observed `DTSDKName`, `DTXcode`, `DTXcodeBuild` and
`MinimumOSVersion` from `Info.plist` when present. These observations introduce no
new SDK/version acceptance rule. The output identifies inspected architectures
and explicitly records that CMS signature verification, Apple certificate-chain
verification, other executables and physical-device testing were not performed.

## Limits and independent inspection

Hashing entitlement blobs against an embedded CodeDirectory is an internal
consistency check. It is not a validation of the CMS signature, the signing
certificate's trust or expiry, the provisioning profile's authorization, every
code page, nested frameworks/extensions, App Store approval or device behavior.
Existing EAS provenance and IPA checksum gates remain necessary. The parser uses
the app identifier found in the signed blobs and checks the known bundle suffix;
it does not guess or pin an unknown Apple Team ID.

A provisioning profile describes which entitlements an app **may** claim. The
claims themselves are in the code signature, so checking only
`embedded.mobileprovision` cannot prove absence. A profile may legitimately allow
a capability that the executable does not claim. On a Mac, an independent
inspection can additionally use Apple's `codesign --display --entitlements -
--xml` on the extracted reviewed app; this is separate from full platform
signature verification and must use the same IPA hash.

## Test provenance

`scripts/test-ios-candidate-archive.py` uses synthetic archives and executable
structures, including an explicitly fake CMS placeholder. They test rejection and
internal parsing only; they are not signed CarMazium artifacts. A fixed DER fixture
is independently encoded with OpenSSL from Apple's published decoded TN3125
example using `IMPLICIT:16A,SEQUENCE` and `IMPLICIT:16C,SEQUENCE`. It is labeled a
reconstruction, not bytes obtained from Apple. Its test does not call the suite's
synthetic DER encoder. The example's public prefix is not a CarMazium Team ID.

Primary format references:

- [Apple TN3125: Provisioning profiles, including the decoded version-1 DER example](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles).
- [Apple TN3126: Code signing hashes and entitlement slots](https://developer.apple.com/documentation/technotes/tn3126-inside-code-signing-hashes).
- [Apple Mach-O loader definitions](https://github.com/apple-oss-distributions/xnu/blob/main/EXTERNAL_HEADERS/mach-o/loader.h) and [code-signature blob definitions](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/kern/cs_blobs.h).
- [Google Project Zero's original DER entitlement parser research](https://projectzero.google/2023/01/der-entitlements-brief-return-of.html), which explains why key/value sequence boundaries must be enforced.

The existing upload workflow executes this test file before verification. The
release-certification path filter includes the new parser helper so later parser
changes also run the existing archive regression gate.
