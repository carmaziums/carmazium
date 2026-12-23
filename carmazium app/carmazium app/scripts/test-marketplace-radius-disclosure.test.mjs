import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function load(source, modules = {}) {
    const exports = {};
    const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 } }).outputText;
    runInNewContext(code, { exports, React, process: { env: {} }, URLSearchParams,
        require: name => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
    return exports;
}
const trade = load(read('../../../src/lib/tradeMarketplace.ts'), { './apiClient': { apiClient() { throw Error('No network'); } } });
const web = load(read('../../../src/components/tradexchange/marketplace/ProviderCard.tsx'), {
    './ProviderSaveButton': { ProviderSaveButton: () => null },
    'next/link': { default: props => React.createElement('a', props), __esModule: true },
    'lucide-react': { Building2: 'Icon', ShieldCheck: 'Icon', ArrowRight: 'Icon', MapPin: 'Icon', Star: 'Icon', Truck: 'Icon', ClipboardCheck: 'Icon', Clock3: 'Icon' },
    '@/lib/profileImagePresentation': { profileImageStyle: () => ({}) }, '@/lib/tradeMarketplace': trade,
}).ProviderCard;
const native = load(read('../src/components/marketplace/NativeMarketplace.tsx') + '\nexport { ProviderSummary };', {
    '../../lib/useSavedProviders': {}, './NativeSavedProviders': {},
    react: React, 'react-native': { Text: 'Text', View: 'View', ScrollView: 'ScrollView' },
    './NativePriceBreakdown': { NativePriceBreakdown: 'Price' }, './NativeRoutingAttribution': { NativeRoutingAttribution: () => null }, '../ProfileImagePresentation': { PresentedProfileImage: 'Image' },
    '../profile/ProfileReviewForm': { ProfileReviewForm: 'Reviews' }, '../../lib/apiClient': {},
    '../../lib/tradeMarketplace': trade, './ProviderLocationFilters': {}, './NativeQuotation': {},
    './MarketplaceFields': { marketStyles: { body: {}, title: {} } },
}).ProviderSummary;
const provider = { id: 'provider', businessUserId: 'owner', businessName: 'Synthetic radius provider',
    category: 'delivery', logo: null, operatingArea: 'B19', description: 'Synthetic service',
    collectionCoverage: { kind: 'BASE_RADIUS', miles: 10 }, destinationCoverage: { kind: 'UK_NATIONWIDE' },
    pricing: { model: { kind: 'FIXED', pricePence: 5000 }, minimumPence: 5000, basePence: 0, tax: { mode: 'NONE' } },
    inspectionPackages: [], verified: true };
for (const [name, Component] of [['web result card', web], ['native result summary', native]]) {
    for (const coverageRequiresAddress of [true, false, undefined]) {
        test(name + ' discloses provisional radius only when required: ' + coverageRequiresAddress, async () => {
            let renderer;
            await act(async () => { renderer = create(React.createElement(Component, { provider: { ...provider, coverageRequiresAddress } })); });
            const text = JSON.stringify(renderer.toJSON());
            if (coverageRequiresAddress) assert.match(text, /Radius coverage is provisional until the full service addresses are checked/);
            else assert.doesNotMatch(text, /Radius coverage is provisional/);
            assert.doesNotMatch(text, /operatingBaseAuthority|submissionId|latitude|longitude|evidencePath/);
            await act(async () => renderer.unmount());
        });
    }
}
