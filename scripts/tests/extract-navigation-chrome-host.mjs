import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

// Compile the shipping Back and root-tab controls without the React surface that owns
// them. Each marker must appear once, so moving production code fails this step.
const root = 'apps/mobile/ios';
const read = (file) => readFileSync(`${root}/${file}`, 'utf8');
function split(source, marker) {
  const parts = source.split(marker);
  assert.equal(parts.length, 2, `Expected one "${marker}"`);
  return parts;
}

const surface = '\nextension NavigationGlassSurfaceView {\n';
const [button] = split(read('Navigation/NavigationGlassButton.swift'), surface);
const [bar] = split(read('Navigation/NavigationRootGlassBar.swift'), surface);
const content = '\nenum NavigationRootTabContent {\n';
const [, tab] = split(read('Navigation/NavigationGlassComponents.swift'), content);
const material = '\nfinal class NavigationCompactBottomMaterial: UIVisualEffectView {\n';
const [, compact] = split(read('Navigation/NavigationGlassSurfacePresentation.swift'), material);
assert.ok(button.includes('enum NavigationGlassButton {'));
assert.ok(bar.includes('final class NavigationRootGlassBar: UIVisualEffectView {'));
assert.ok(!tab.includes(material.trim()), 'Compact material must have one shipping owner');
const pagerSource = read('Navigation/NavigationShortRailScrollView.swift');
const [pager] = split(
  pagerSource,
  '\n/// Reports actual mounted portal outcomes once per current request.',
);
assert.ok(pager.startsWith('import React\nimport UIKit\n'));
assert.ok(pager.includes('final class NavigationShortRailScrollView: UIScrollView'));
assert.ok(
  !pager.includes('RCTDirectEventBlock'),
  'Pager must remain independent of the React mount reporter',
);

// Keep the shipping UIKit button; only its React manager and callback type are
// unavailable in the standalone Catalyst host. Do not substitute a view double.
const [glassIcon] = split(
  read('Navigation/GlassIconButton.swift'),
  '\n@objc(GlassIconButtonManager)',
);
assert.ok(glassIcon.startsWith('import React\nimport UIKit\n'));
assert.ok(glassIcon.includes('final class GlassIconButton: UIButton'));
const hostGlassIcon = glassIcon.replace(
  'import React\nimport UIKit\n',
  'import UIKit\n\ntypealias RCTDirectEventBlock = @convention(block) ([String: Any]?) -> Void\n',
);

const output = process.argv[2];
writeFileSync(`${output}/GlassIconButton.swift`, hostGlassIcon);
writeFileSync(`${output}/NavigationGlassButton.swift`, button);
writeFileSync(`${output}/NavigationRootGlassBar.swift`, bar);
writeFileSync(`${output}/NavigationShortRailScrollView.swift`, pager.replace('import React\n', ''));
writeFileSync(
  `${output}/NavigationRootTabContent.swift`,
  `import UIKit\n${content}${tab}${material}${compact}`,
);
