import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { productionSigningInputDigest } from '../ios-production-signing-inputs.mjs';

test('generated Pods project IDs can change while signing inputs and graph edges remain binding', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'signing-graph-')));
  const ios = join(root, 'apps/mobile/ios');
  const project = join(ios, 'Pods/Pods.xcodeproj/project.pbxproj');
  function graph(ids, reverse = false) {
    const [main, group, config, list, first, second] = ids;
    const objects = [
      [main, { isa: 'PBXProject', mainGroup: group, buildConfigurationList: list }],
      [group, { isa: 'PBXGroup', children: [first, second] }],
      [
        config,
        {
          isa: 'XCBuildConfiguration',
          baseConfigurationReference: first,
          buildSettings: { DEVELOPMENT_TEAM: 'A'.repeat(24) },
        },
      ],
      [list, { isa: 'XCConfigurationList', buildConfigurations: [config] }],
      [first, { isa: 'PBXFileReference', path: 'Release.xcconfig' }],
      [second, { isa: 'PBXFileReference', path: 'Other.xcconfig' }],
    ];
    return { objects: Object.fromEntries(reverse ? objects.reverse() : objects), rootObject: main };
  }
  try {
    execFileSync('git', ['init', '-q', root]);
    for (const file of [
      'Podfile.lock',
      'Pods/Manifest.lock',
      'OrotMobile.xcodeproj/project.pbxproj',
      'OrotMobile.xcworkspace/contents.xcworkspacedata',
    ]) {
      const path = join(ios, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, 'original');
    }
    mkdirSync(dirname(project));
    const ids = 'ABCDEF'.split('').map((char) => char.repeat(24));
    const otherIds = '987654'.split('').map((char) => char.repeat(24));
    const digest = (value) => {
      writeFileSync(project, JSON.stringify(value));
      return productionSigningInputDigest(root, JSON.parse);
    };
    const expected = digest(graph(ids));
    const equivalent = graph(otherIds, true);
    assert.equal(digest(equivalent), expected);

    const config = equivalent.objects[otherIds[2]];
    config.baseConfigurationReference = otherIds[5];
    assert.notEqual(digest(equivalent), expected, 'base config reference');
    config.baseConfigurationReference = otherIds[4];
    config.buildSettings.DEVELOPMENT_TEAM = otherIds[0];
    assert.notEqual(digest(equivalent), expected, 'UUID-shaped signing setting');
    config.buildSettings.DEVELOPMENT_TEAM = ids[0];
    equivalent.objects[otherIds[1]].children.reverse();
    assert.notEqual(digest(equivalent), expected, 'ordered graph edge');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('actual generated settings and tracked entitlements bind hosts despite equal HEAD inputs', () => {
  const digest = (root) =>
    productionSigningInputDigest(root, (content) => ({
      rootObject: 'root',
      objects: { root: { isa: 'PBXProject', fixtureContent: content } },
    }));
  // macOS tmpdir can be a symlink; fixture contents must use the resolved checkout path.
  const roots = [
    realpathSync(mkdtempSync(join(tmpdir(), 'signing-a-'))),
    realpathSync(mkdtempSync(join(tmpdir(), 'signing-b-'))),
  ];
  const files = [
    'Podfile.lock',
    'Pods/Manifest.lock',
    'OrotMobile.xcodeproj/project.pbxproj',
    'OrotMobile.xcworkspace/contents.xcworkspacedata',
    'Pods/Pods.xcodeproj/project.pbxproj',
    'Pods/Target Support Files/Pods-OrotMobile/Pods-OrotMobile.debug.xcconfig',
    'OrotMobile/default.entitlements',
  ];
  const write = (root, file, value) => {
    const path = join(root, 'apps/mobile/ios', file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  };
  try {
    for (const root of roots) {
      execFileSync('git', ['init', '-q', root]);
      for (const file of files) write(root, file, 'CHECKOUT=' + root + '\nSIGNING=original');
      execFileSync('git', ['-C', root, 'add', '.']);
    }
    const expected = digest(roots[0]);
    assert.equal(digest(roots[1]), expected);
    for (const file of files) {
      write(roots[1], file, 'changed actual signing settings');
      assert.notEqual(digest(roots[1]), expected, file);
      write(roots[1], file, 'CHECKOUT=' + roots[1] + '\nSIGNING=original');
    }
    // A root-like prefix outside the checkout must not become the same placeholder.
    for (const root of roots) write(root, files[0], 'PATH="' + root + '-other/config"');
    assert.notEqual(digest(roots[0]), digest(roots[1]));
    for (const root of roots) write(root, files[0], 'PATH="' + root + '/config"');
    assert.equal(digest(roots[0]), digest(roots[1]));
    for (const root of roots) {
      const target = join(root, 'generated-settings');
      mkdirSync(target);
      writeFileSync(join(target, 'signing.xcconfig'), 'TEAM=original');
      symlinkSync(target, join(root, 'apps/mobile/ios/Pods/Configuration Alias'), 'dir');
    }
    const aliased = digest(roots[0]);
    assert.equal(digest(roots[1]), aliased);
    writeFileSync(join(roots[1], 'generated-settings/signing.xcconfig'), 'TEAM=changed');
    assert.notEqual(digest(roots[1]), aliased);
    symlinkSync(
      join(roots[1], 'generated-settings'),
      join(roots[1], 'generated-settings/cycle'),
      'dir',
    );
    assert.throws(() => digest(roots[1]), /cycle/);
    rmSync(join(roots[1], 'generated-settings/cycle'));
    symlinkSync(roots[0], join(roots[1], 'apps/mobile/ios/Pods/outside'), 'dir');
    assert.throws(() => digest(roots[1]), /escapes checkout/);
    rmSync(join(roots[1], 'apps/mobile/ios/Pods/outside'));
    rmSync(join(roots[1], 'apps/mobile/ios/Pods/Manifest.lock'));
    assert.throws(() => digest(roots[1]));
  } finally {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  }
});
