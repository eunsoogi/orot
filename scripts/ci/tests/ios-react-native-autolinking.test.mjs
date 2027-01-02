import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import { includeCoreCodegenMetadata } from '../react-native-autolinking.mjs';
import { fabricRegistrationReceipt } from '../verify-ios-fabric-registrations.mjs';

const stock = {
  reactNativePath: '/resolved/react-native',
  dependencies: {
    others: {
      root: '/resolved/other',
      platforms: { ios: { podspecPath: 'other.podspec' } },
    },
  },
  project: { ios: { sourceDir: '/app/ios' } },
};

test('adds only stock-resolved core metadata, without a native link contribution', () => {
  const result = includeCoreCodegenMetadata(stock);
  assert.deepEqual(result, {
    ...stock,
    dependencies: {
      ...stock.dependencies,
      'react-native': {
        name: 'react-native',
        root: stock.reactNativePath,
        platforms: {},
      },
    },
  });
  assert.equal(Object.hasOwn(stock.dependencies, 'react-native'), false);
});

test('preserves an already supplied core metadata entry without duplication', () => {
  const upstream = includeCoreCodegenMetadata(stock);
  assert.equal(includeCoreCodegenMetadata(upstream), upstream);
});

test('preserves stock project and unrelated dependency objects', () => {
  const result = includeCoreCodegenMetadata(stock);
  assert.equal(result.project, stock.project);
  assert.equal(result.dependencies.others, stock.dependencies.others);
});

const appRoot = resolve('apps/mobile');
const appRequire = createRequire(join(appRoot, 'package.json'));

test('actual stock CLI output remains identical except the sole core metadata entry', () => {
  const cliPackage = appRequire.resolve('@react-native-community/cli/package.json');
  const cli = appRequire(cliPackage).bin['rnc-cli'];
  const read = (args) =>
    JSON.parse(
      execFileSync(process.execPath, args, {
        cwd: appRoot,
        encoding: 'utf8',
        maxBuffer: Infinity,
      }),
    );
  const stock = read([join(dirname(cliPackage), cli), 'config']);
  const actual = read([resolve('scripts/ci/react-native-autolinking.mjs')]);
  assert.deepEqual(actual, includeCoreCodegenMetadata(stock));
  const iosLinks = (config) =>
    Object.values(config.dependencies).filter((dep) => dep.platforms?.ios);
  assert.deepEqual(iosLinks(actual), iosLinks(stock));
});

// The exact 30 registrations emitted by the official RN 0.89.1 Codegen on the
// current two-module iOS graph. Reuse the installed generator's template.
const actualFabricMapping = `		@"OrotScheduleAnchorCommit": @"OrotScheduleAnchorCommitMarker", // @orot/mobile
		@"OrotScheduleTimeline": @"OrotScheduleTimelineComponent", // @orot/mobile
		@"OrotColdOverviewMount": @"OrotColdOverviewMountMarker", // @orot/mobile
		@"RNSFullWindowOverlay": @"RNSFullWindowOverlay", // react-native-screens
		@"RNSModalScreen": @"RNSModalScreen", // react-native-screens
		@"RNSScreenContainer": @"RNSScreenContainerView", // react-native-screens
		@"RNSScreenContentWrapper": @"RNSScreenContentWrapper", // react-native-screens
		@"RNSScreenFooter": @"RNSScreenFooter", // react-native-screens
		@"RNSScrollToTopGuard": @"RNSScrollToTopGuard", // react-native-screens
		@"RNSScreen": @"RNSScreenView", // react-native-screens
		@"RNSScreenNavigationContainer": @"RNSScreenNavigationContainerView", // react-native-screens
		@"RNSScreenStackHeaderConfig": @"RNSScreenStackHeaderConfig", // react-native-screens
		@"RNSScreenStackHeaderSubview": @"RNSScreenStackHeaderSubview", // react-native-screens
		@"RNSScreenStack": @"RNSScreenStackView", // react-native-screens
		@"RNSSearchBar": @"RNSSearchBar", // react-native-screens
		@"RNSStackScreen": @"RNSStackScreenComponentView", // react-native-screens
		@"RNSStackHost": @"RNSStackHostComponentView", // react-native-screens
		@"RNSStackHeaderConfigIOS": @"RNSStackHeaderConfigComponentView", // react-native-screens
		@"RNSStackHeaderItemIOS": @"RNSStackHeaderItemComponentView", // react-native-screens
		@"RNSStackHeaderItemSpacerIOS": @"RNSStackHeaderItemSpacerComponentView", // react-native-screens
		@"RNSTabsScreenIOS": @"RNSTabsScreenComponentView", // react-native-screens
		@"RNSTabsHostIOS": @"RNSTabsHostComponentView", // react-native-screens
		@"RNSTabsBottomAccessory": @"RNSTabsBottomAccessoryComponentView", // react-native-screens
		@"RNSTabsBottomAccessoryContent": @"RNSTabsBottomAccessoryContentComponentView", // react-native-screens
		@"RNSSplitHost": @"RNSSplitHostComponentView", // react-native-screens
		@"RNSSplitScreen": @"RNSSplitScreenComponentView", // react-native-screens
		@"RNSSafeAreaView": @"RNSSafeAreaViewComponentView", // react-native-screens
		@"RNSScrollViewMarker": @"RNSScrollViewMarkerComponentView", // react-native-screens
		@"RNSFormSheetHost": @"RNSFormSheetHostComponentView", // react-native-screens
		@"RNSFormSheetContentWrapper": @"RNSFormSheetContentWrapperComponentView", // react-native-screens`;
const fabricTemplate = readFileSync(
  join(
    dirname(appRequire.resolve('react-native/package.json')),
    'scripts/codegen/templates/RCTThirdPartyComponentsProviderMM.template',
  ),
  'utf8',
);
const generatedFabricProvider = fabricTemplate.replace(
  '{thirdPartyComponentsMapping}',
  () => actualFabricMapping,
);

test('accepts the actual generated Fabric component mapping and hashes its executable source', () => {
  assert.deepEqual(fabricRegistrationReceipt(generatedFabricProvider), {
    count: 30,
    sha256: createHash('sha256').update(generatedFabricProvider).digest('hex'),
  });
});

test('rejects missing, substituted, duplicate and non-executable Fabric registrations', () => {
  const required = '@"RNSScreen": @"RNSScreenView", // react-native-screens';
  const mutations = [
    [
      generatedFabricProvider.replace(required, ''),
      /Missing or invalid required Fabric registration/,
    ],
    [
      generatedFabricProvider.replace(
        required,
        '@"RNSScreen": @"OtherView", // react-native-screens',
      ),
      /Missing or invalid required Fabric registration/,
    ],
    [
      generatedFabricProvider.replace(required, '@"RNSScreen": @"RNSScreenView", // other-owner'),
      /Missing or invalid required Fabric registration/,
    ],
    [
      generatedFabricProvider.replace(required, `${required}\n${required}`),
      /Duplicate Fabric registration/,
    ],
    [generatedFabricProvider.replace(required, `// ${required}`), /Malformed Fabric registration/],
    [
      generatedFabricProvider.replace(
        required,
        '@"RNSScreen": NSClassFromString(@"RNSScreenView"), // react-native-screens',
      ),
      /Malformed Fabric registration/,
    ],
    [
      generatedFabricProvider.replace('dispatch_once(&nativeComponentsToken, ^{', 'if (false) {'),
      /Unexpected generated Fabric provider structure/,
    ],
    [
      generatedFabricProvider.replace(
        '[dict setObject:klass forKey:key];',
        '// [dict setObject:klass forKey:key];',
      ),
      /Unexpected generated Fabric provider structure/,
    ],
    [
      generatedFabricProvider.replace(
        'Class klass = NSClassFromString(componentMapping[key]);',
        'Class klass = Nil;',
      ),
      /Unexpected generated Fabric provider structure/,
    ],
  ];
  for (const [mutated, error] of mutations) {
    assert.notEqual(mutated, generatedFabricProvider);
    assert.throws(() => fabricRegistrationReceipt(mutated), error);
  }
});

test('requires the Cold Overview window marker in generated Fabric registrations', () => {
  const registration = '@"OrotColdOverviewMount": @"OrotColdOverviewMountMarker", // @orot/mobile';
  for (const replacement of [
    '',
    '@"OrotColdOverviewMount": @"OtherView", // @orot/mobile',
    '@"OrotColdOverviewMount": @"OrotColdOverviewMountMarker", // another-owner',
  ]) {
    const changed = generatedFabricProvider.replace(registration, replacement);
    assert.notEqual(changed, generatedFabricProvider);
    assert.throws(
      () => fabricRegistrationReceipt(changed),
      /Missing or invalid required Fabric registration: OrotColdOverviewMount/,
    );
  }
});
