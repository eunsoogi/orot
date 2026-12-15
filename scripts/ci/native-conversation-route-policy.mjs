import { readdirSync, readFileSync } from 'node:fs';

// All native journeys enter Conversation through Overview. Only the shared
// negative assertion may name the removed accessibility identifier.
const tests = new URL('../../apps/mobile/ios/OrotUITests/', import.meta.url);
const staleEntry =
  /(?:openTab|openOverflowTab)\s*\([^)]*"(?:navigation-tab-)?conversation"\s*[,)]/s;
const allowedAbsence =
  'XCTAssertFalse(UITestConditions.element(app, "navigation-tab-conversation").exists, app.debugDescription)';
const failures = [];
for (const entry of readdirSync(tests, { recursive: true }).filter((path) =>
  path.endsWith('.swift'),
)) {
  let source = readFileSync(new URL(entry, tests), 'utf8');
  if (entry === 'NavigationUITestConditions.swift') {
    source = source.replace(allowedAbsence, '');
  }
  if (source.includes('"navigation-tab-conversation"') || staleEntry.test(source)) {
    failures.push(entry);
  }
}
if (failures.length) {
  console.error('Open Conversation through Overview, not the retired root tab:');
  console.error(failures.join('\n'));
  process.exitCode = 1;
}
