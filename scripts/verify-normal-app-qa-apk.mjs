import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NORMAL_QA_API, NORMAL_QA_PACKAGE, NORMAL_QA_SUPABASE } from './prepare-normal-app-qa.mjs';

// Parse aapt's compiled XML tree by indentation so a sibling's value cannot satisfy another node.
function xmlTree(text) {
    const root = { name: '', attrs: {}, children: [], texts: [] }, stack = [{ indent: -1, node: root }];
    for (const line of text.split(/\r?\n/)) {
        const element = /^(\s*)E: ([\w-]+)(?:\s|$)/.exec(line);
        if (element) {
            const indent = element[1].length, node = { name: element[2], attrs: {}, children: [], texts: [] };
            while (stack.at(-1).indent >= indent) stack.pop();
            stack.at(-1).node.children.push(node); stack.push({ indent, node });
        } else {
            const attribute = /^\s*A: ([\w:]+)(?:\([^)]*\))?=(.*)$/.exec(line);
            if (attribute) {
                if (Object.hasOwn(stack.at(-1).node.attrs, attribute[1])) throw Error('Duplicate compiled XML attribute.');
                // aapt may retain a diagnostic raw spelling; Android uses the compiled value.
                stack.at(-1).node.attrs[attribute[1]] = attribute[2].replace(/ \(Raw: "(?:[^"\\]|\\.)*"\)$/, '');
            }
            const content = /^\s*C: "(.*)"$/.exec(line);
            if (content) stack.at(-1).node.texts.push(content[1]);
        }
    }
    return root;
}
const walk = node => [node, ...node.children.flatMap(walk)];
const stringValue = value => /^"([^"]*)"/.exec(value || '')?.[1];
const booleanValue = (value, enabled) => new RegExp('^\\(type 0x12\\)0x' + (enabled ? 'ffffffff' : '0') + '$').test(value || '');
const only = (nodes, message) => { if (nodes.length !== 1) throw Error(message); return nodes[0]; };

// Failure evidence deliberately omits arbitrary metadata/resource values and all bundle bytes.
export function normalQaFailureDiagnostics({ manifestXml, networkXml, resourceTable, badging, sourceSha, networkEntry }) {
    const safeName = value => typeof value === 'string' && /^[A-Za-z0-9_.$:/+-]{1,240}$/.test(value) ? value : '[redacted]';
    const structure = node => {
        const attrs = {}, omittedAttributes = [];
        for (const [key, value] of Object.entries(node.attrs)) {
            if (['android:name', 'android:scheme', 'android:host', 'android:port', 'package', 'src'].includes(key)) attrs[key] = safeName(stringValue(value));
            else if (['android:exported', 'android:autoVerify', 'android:networkSecurityConfig', 'android:usesCleartextTraffic', 'cleartextTrafficPermitted', 'includeSubdomains'].includes(key) && /^(?:@0x[0-9a-f]+|\(type 0x12\)0x(?:ffffffff|0))$/i.test(value)) attrs[key] = value;
            else if (key === 'android:value' && stringValue(node.attrs['android:name']) === 'expo.modules.updates.ENABLED' && /^(?:\(type 0x12\)0x(?:ffffffff|0))$/i.test(value)) attrs[key] = value;
            else omittedAttributes.push(key);
        }
        return { element: node.name, attributes: attrs, ...(omittedAttributes.length ? { omittedAttributes } : {}),
            ...(node.texts.length ? { text: node.texts.map(text => text === '127.0.0.1' ? text : '[redacted]') } : {}), children: node.children.map(structure) };
    };
    const policyResourceTable = [];
    let pendingPolicy = false;
    for (const line of String(resourceTable || '').split(/\r?\n/)) {
        if (/^\s*config [A-Za-z0-9_() .\[\]=:-]+:$/.test(line)) { policyResourceTable.push(line.trim()); pendingPolicy = false; }
        else if (/^\s*(?:spec )?resource 0x[0-9a-f]+ uk\.carmazium\.qa:xml\/normal_qa_network_security: [A-Za-z0-9_() .\[\]=:-]*$/i.test(line)) { policyResourceTable.push(line.trim()); pendingPolicy = true; }
        else if (pendingPolicy && line.trim()) { const value = /^\s*\(string(?:8|16)\) "(res\/[A-Za-z0-9_./-]+\.xml)"\s*$/.exec(line); policyResourceTable.push(value ? value[1] : '[unrecognized policy value omitted]'); pendingPolicy = false; }
    }
    return { formatVersion: 1, sourceSha: /^[a-f0-9]{40}$/.test(sourceSha || '') ? sourceSha : null,
        status: 'APK verification failed; this diagnostic is not an approved artifact',
        badging: { package: safeName(/package: name='([^']+)'/.exec(badging || '')?.[1]), versionCode: /versionCode='(\d+)'/.exec(badging || '')?.[1] || null,
            launchableActivity: safeName(/launchable-activity: name='([^']+)'/.exec(badging || '')?.[1]) },
        compiledManifestStructure: structure(xmlTree(manifestXml || '')),
        compiledNetworkPolicyStructure: networkXml ? structure(xmlTree(networkXml)) : null,
        networkEntry: /^res\/[A-Za-z0-9_./-]+\.xml$/.test(networkEntry || '') ? networkEntry : null,
        policyResourceTable, omitted: ['arbitrary metadata values', 'unrelated resource strings', 'bundled JavaScript', 'APK bytes', 'credentials'] };
}

// AAPT/AGP may shorten the packaged path while retaining the resource name/ID.
// Resolve its single default string value rather than guessing a source-tree ZIP path.
export function resolveNormalQaNetworkPolicy({ manifestXml, resourceTable, entries }) {
    const application = only(walk(xmlTree(manifestXml)).filter(node => node.name === 'application'), 'Expected one Android application.');
    const reference = /^@(0x[0-9a-f]+)$/i.exec(application.attrs['android:networkSecurityConfig'] || '');
    const named = /^\s*(spec )?resource (0x[0-9a-f]+) uk\.carmazium\.qa:xml\/normal_qa_network_security:\s*(.*)$/i;
    const declarations = new Set(), values = [];
    let config = null, pending = null;
    for (const line of String(resourceTable || '').split(/\r?\n/)) {
        const configuration = /^\s*config (\S+)(?: flags=0x[0-9a-f]+(?: \[[^\]]+\])*)?:\s*$/i.exec(line);
        if (configuration) { config = configuration[1]; pending = null; continue; }
        if (/^\s*(?:type |Package )/.test(line)) { config = null; pending = null; continue; }
        const resource = named.exec(line);
        if (resource) {
            const id = Number.parseInt(resource[2], 16);
            declarations.add(id); pending = null;
            if (!resource[1]) {
                const value = { id, config, path: null };
                if (!/^t=0x03\b/.test(resource[3])) throw Error('QA network resource must be a direct file string, never an alias.');
                values.push(value); pending = value;
            }
            continue;
        }
        if (/^\s*(?:spec )?resource\b/.test(line)) { pending = null; continue; }
        if (pending && line.trim()) {
            const string = /^\s*\(string(?:8|16)\) "([^"]+)"\s*$/.exec(line);
            if (!string) throw Error('Missing compiled QA network file value; aapt --values output is required.');
            pending.path = string[1]; pending = null;
        }
    }
    if (!reference || declarations.size !== 1 || values.length !== 1 || values[0].config !== '(default)' ||
        values[0].id !== Number.parseInt(reference[1], 16) || !declarations.has(values[0].id)) throw Error('Compiled application must reference one named default QA network policy.');
    const entry = values[0].path;
    if (typeof entry !== 'string' || !/^res\/[A-Za-z0-9_./-]+\.xml$/.test(entry) ||
        entry.split('/').some(part => !part || part === '.' || part === '..') ||
        entries.filter(candidate => candidate === entry).length !== 1) throw Error('Compiled QA network file is missing or ambiguous in the APK.');
    return { resourceId: reference[1].toLowerCase(), entry };
}

export function verifyNormalQaApkEvidence({ badging, manifestXml, networkXml, networkEntry, resourceTable, signerText, expectedCertificateSha256, sourceSha, entries, bundle }) {
    if (!badging.includes("package: name='" + NORMAL_QA_PACKAGE + "'")) throw Error('APK is not the separate QA package.');
    if (!/CN=Android Debug(?:,|$)/m.test(signerText)) throw Error('Expected Android debug signing, never production credentials.');
    const certificates = [...signerText.matchAll(/certificate SHA-256 digest: ([a-fA-F0-9]{64})/g)];
    if (certificates.length !== 1 || !/^[a-f0-9]{64}$/.test(expectedCertificateSha256 || '') || certificates[0][1].toLowerCase() !== expectedCertificateSha256) throw Error('APK signing certificate must match the generated Android debug keystore.');
    const manifest = xmlTree(manifestXml), all = walk(manifest);
    const application = only(all.filter(node => node.name === 'application'), 'Expected one Android application.');
    const enabled = only(application.children.filter(node => node.name === 'meta-data' && stringValue(node.attrs['android:name']) === 'expo.modules.updates.ENABLED'), 'Expected one explicit OTA setting.');
    if (!booleanValue(enabled.attrs['android:value'], false) || all.some(node => stringValue(node.attrs['android:name']) === 'expo.modules.updates.EXPO_UPDATE_URL') || /https:\/\/u\.expo\.dev/.test(manifestXml)) throw Error('APK OTA metadata is not disabled and isolated.');
    const linkData = walk(application).filter(node => node.name === 'data' && node.attrs['android:scheme']);
    if (!linkData.some(node => stringValue(node.attrs['android:scheme']) === 'carmazium-qa') ||
        linkData.some(node => !['carmazium-qa', NORMAL_QA_PACKAGE].includes(stringValue(node.attrs['android:scheme'])) || node.attrs['android:host'])) throw Error('APK contains missing QA scheme or unexpected app links.');
    const network = only(xmlTree(networkXml).children.filter(node => node.name === 'network-security-config'), 'Expected one network security policy.');
    const base = only(network.children.filter(node => node.name === 'base-config'), 'Expected one default network policy.');
    const scoped = only(network.children.filter(node => node.name === 'domain-config'), 'Expected one loopback exception.');
    const domain = only(scoped.children.filter(node => node.name === 'domain'), 'Expected one loopback domain.');
    const anchors = only(base.children.filter(node => node.name === 'trust-anchors'), 'Expected system-only trust anchors.');
    const certificatesNode = only(anchors.children.filter(node => node.name === 'certificates'), 'Expected system-only certificates.');
    const policy = resolveNormalQaNetworkPolicy({ manifestXml, resourceTable, entries });
    if (networkEntry !== policy.entry) throw Error('Inspected network XML does not match the application resource bytes.');
    if (base.children.length !== 1 || anchors.children.length !== 1 || certificatesNode.children.length ||
        Object.keys(anchors.attrs).length || Object.keys(certificatesNode.attrs).length !== 1 || stringValue(certificatesNode.attrs.src) !== 'system' ||
        Object.keys(base.attrs).length !== 1 || Object.keys(scoped.attrs).length !== 1 || Object.keys(domain.attrs).length !== 1) throw Error('Expected the exact system-only QA network policy.');
    if (!application.attrs['android:networkSecurityConfig'] || !booleanValue(application.attrs['android:usesCleartextTraffic'], false) ||
        network.children.length !== 2 || scoped.children.length !== 1 ||
        !booleanValue(base.attrs.cleartextTrafficPermitted, false) || !booleanValue(scoped.attrs.cleartextTrafficPermitted, true) ||
        !booleanValue(domain.attrs.includeSubdomains, false) || domain.texts.length !== 1 || domain.texts[0] !== '127.0.0.1') throw Error('APK cleartext policy is not limited to 127.0.0.1.');
    if (!entries.includes('assets/index.android.bundle') || !entries.some(entry => /^lib\/x86_64\/.+\.so$/.test(entry)) ||
        !entries.some(entry => /^lib\/arm64-v8a\/.+\.so$/.test(entry))) throw Error('APK must contain bundled JavaScript and both QA architectures.');
    const strings = bundle.toString('latin1');
    if (typeof sourceSha !== 'string' || !/^[a-f0-9]{40}$/.test(sourceSha) || bundle.length < 1024 ||
        ![sourceSha, NORMAL_QA_API, NORMAL_QA_SUPABASE, 'pk_test_synthetic_normal_app_qa_no_payments'].every(value => strings.includes(value))) throw Error('Bundled JavaScript does not contain the exact source SHA and fixed isolated public environment.');
    return { package: NORMAL_QA_PACKAGE, signingCertificateSha256: certificates[0][1].toLowerCase(),
        bundledJavaScriptBytes: bundle.length, architectures: ['arm64-v8a', 'x86_64'], otaEnabled: false,
        productionAppLinks: false, cleartextHosts: ['127.0.0.1'], apiOrigin: NORMAL_QA_API,
        networkSecurityResourceId: policy.resourceId, networkSecurityEntry: policy.entry };
}

function main() {
    const apk = process.argv[2], sdk = process.env.ANDROID_HOME, configFile = path.join(process.env.RUNNER_TEMP || '', 'normal-app-qa-config.json');
    if (!apk || !sdk || !process.env.GITHUB_WORKSPACE || !process.env.GITHUB_SHA) throw Error('Expected APK and GitHub runner context.');
    const buildTools = path.join(sdk, 'build-tools', '36.0.0'), aapt = path.join(buildTools, 'aapt'), signer = path.join(buildTools, 'apksigner');
    const execute = (file, args) => execFileSync(file, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    const debugCertificate = execute('keytool', ['-list', '-v', '-keystore', path.join(process.env.GITHUB_WORKSPACE, 'carmazium app/carmazium app/android/app/debug.keystore'), '-alias', 'androiddebugkey', '-storepass', 'android', '-keypass', 'android']);
    const expectedCertificateSha256 = /SHA256:\s*([A-Fa-f0-9:]+)/.exec(debugCertificate)?.[1].replaceAll(':', '').toLowerCase();
    const signerText = execute(signer, ['verify', '--verbose', '--print-certs', apk]);
    const manifestXml = execute(aapt, ['dump', 'xmltree', apk, 'AndroidManifest.xml']);
    const resourceTable = execute(aapt, ['dump', '--values', 'resources', apk]);
    const entries = execute('unzip', ['-Z1', apk]).trim().split(/\r?\n/);
    const badging = execute(aapt, ['dump', 'badging', apk]);
    let policy, networkXml, evidence;
    try {
        policy = resolveNormalQaNetworkPolicy({ manifestXml, resourceTable, entries });
        console.log('Resolved compiled QA network policy: ' + policy.resourceId + ' -> ' + policy.entry);
        networkXml = execute(aapt, ['dump', 'xmltree', apk, policy.entry]);
        evidence = verifyNormalQaApkEvidence({ badging, manifestXml, resourceTable, entries, networkEntry: policy.entry,
            networkXml, signerText, expectedCertificateSha256, sourceSha: process.env.GITHUB_SHA,
            bundle: execFileSync('unzip', ['-p', apk, 'assets/index.android.bundle'], { maxBuffer: 100 * 1024 * 1024 }) });
    } catch (error) {
        let diagnostics;
        try { diagnostics = normalQaFailureDiagnostics({ badging, manifestXml, resourceTable, networkXml, networkEntry: policy?.entry, sourceSha: process.env.GITHUB_SHA }); }
        catch { diagnostics = { formatVersion: 1, status: 'APK verification failed; compiled diagnostic parsing failed', sourceSha: /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA || '') ? process.env.GITHUB_SHA : null }; }
        fs.writeFileSync(path.join(path.dirname(apk), 'normal-app-qa-diagnostics.json'), JSON.stringify(diagnostics, null, 2) + '\n');
        console.error('Sanitized normal-app-qa-diagnostics.json written; rejected APK is not approved.');
        throw error;
    }
    const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    if (config.sourceSha !== process.env.GITHUB_SHA || config.package !== NORMAL_QA_PACKAGE) throw Error('APK source evidence does not match this run.');
    const nativePath = path.join(process.env.GITHUB_WORKSPACE, 'carmazium app/carmazium app');
    if (config.generatedEntry?.filename !== 'normal-qa-entry.js' || config.generatedEntry.originalMain !== 'index.js' ||
        config.generatedEntry.sha256 !== crypto.createHash('sha256').update(fs.readFileSync(path.join(nativePath, 'normal-qa-entry.js'))).digest('hex') ||
        config.generatedEntry.originalEntrySha256 !== crypto.createHash('sha256').update(fs.readFileSync(path.join(nativePath, 'index.js'))).digest('hex') ||
        JSON.parse(fs.readFileSync(path.join(nativePath, 'package.json'), 'utf8')).main !== 'normal-qa-entry.js') throw Error('Generated QA entry evidence or unchanged normal entry does not match this build.');
    const report = { ...config, ...evidence, apkSha256: crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex'), signedApkVerified: true, runtimeAcceptance: 'Not yet installed or exercised.' };
    fs.writeFileSync(path.join(path.dirname(apk), 'normal-app-qa-evidence.json'), JSON.stringify(report, null, 2) + '\n');
    console.log('Signed isolated QA APK, bundled JS, loopback policy and disabled OTA verified. Runtime acceptance remains pending.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();