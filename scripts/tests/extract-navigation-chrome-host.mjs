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
assert.ok(button.includes('enum NavigationGlassButton {'));
assert.ok(bar.includes('final class NavigationRootGlassBar: UIVisualEffectView {'));
assert.ok(tab.includes('final class NavigationCompactBottomMaterial: UIVisualEffectView {'));

const output = process.argv[2];
writeFileSync(`${output}/NavigationGlassButton.swift`, button);
writeFileSync(`${output}/NavigationRootGlassBar.swift`, bar);
writeFileSync(`${output}/NavigationRootTabContent.swift`, `import UIKit\n${content}${tab}`);
