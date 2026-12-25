import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const uiTests = 'apps/mobile/ios/OrotUITests';
const read = (name) => readFileSync(`${uiTests}/${name}.swift`, 'utf8');
const between = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `${start} must precede ${end}`);
  return source.slice(from, to);
};

// Only XCTest's observation and scheduling boundary is doubled. Time advances per poll, so nothing sleeps.
const doubles = String.raw`import Foundation
@MainActor enum Host { static var polls = 0; static var failures: [String] = [] }
struct Snapshot { let label: String; let value: Any? }
@MainActor final class XCUIElement {
  let labels: [String?]
  init(_ labels: [String?]) { self.labels = labels }
  var current: String? { labels[min(Host.polls, labels.count - 1)] }
  var exists: Bool { current != nil }
  var description: String { "\"awaited-element\" Any" }
  var debugDescription: String { description }
  func snapshot() throws -> Snapshot {
    guard let current else { throw NSError(domain: "missing", code: 1) }
    return Snapshot(label: current, value: nil)
  }
}
final class NSPredicate {
  let block: (Any?, [String: Any]?) -> Bool
  let format: String
  init(block: @escaping (Any?, [String: Any]?) -> Bool) { self.block = block; format = "" }
  init(format: String, _ arguments: Any...) { block = { _, _ in false }; self.format = format }
  func evaluate(with object: Any?) -> Bool { block(object, nil) }
}
@MainActor struct Query {
  let find: (String) -> XCUIElement
  let firstMatch: XCUIElement
  func matching(identifier: String) -> Query { Query(find: find, firstMatch: find(identifier)) }
  func matching(_ predicate: NSPredicate) -> Query { self }
}
enum ElementType { case any }
@MainActor final class XCUIApplication {
  let probe: XCUIElement
  let marker: XCUIElement
  init(probe: [String?] = [nil], marker: [String?] = [nil]) {
    self.probe = XCUIElement(probe)
    self.marker = XCUIElement(marker)
  }
  func descendants(matching: ElementType) -> Query { Query(find: { _ in self.probe }, firstMatch: probe) }
  var staticTexts: Query { Query(find: { _ in self.marker }, firstMatch: marker) }
}
@MainActor final class XCTNSPredicateExpectation {
  let predicate: NSPredicate
  let object: Any?
  let isInverted = false
  var handler: (() -> Bool)?
  init(predicate: NSPredicate, object: Any?) { self.predicate = predicate; self.object = object }
}
enum XCTWaiter { enum Result { case completed, interrupted, timedOut } }
@MainActor func XCTAssertTrue(_ value: Bool, _ message: @autoclosure () -> String = "", file: StaticString = #filePath, line: UInt = #line) {
  if !value { Host.failures.append(message()) }
}
@MainActor enum UITestWaitEvidence { static func keep() {}; static func endCaseOnFailure() {} }
@MainActor func XCTFail(_ message: String, file: StaticString = #filePath, line: UInt = #line) { Host.failures.append(message) }
@MainActor enum RunLoop {
  static let current = Loop()
  @MainActor struct Loop { func run(until: Date) { Host.polls += 1 } }
}
`;

const scenarios = String.raw`
@MainActor func check(_ name: String, polls: Int, failure: String?, _ body: () -> Void) {
  Host.polls = 0
  Host.failures = []
  body()
  precondition(Host.polls == polls, "\(name): \(Host.polls) polls")
  precondition(Host.failures.count == (failure == nil ? 0 : 1), "\(name): \(Host.failures)")
  if let failure { precondition(Host.failures[0].contains(failure), "\(name): \(Host.failures)") }
}
@main enum Regression {
  @MainActor static func main() {
    let detail = "failed; stage=storage-open; category=DATABASE_OPEN_FAILED"
    let loading = [String?](repeating: "loading", count: 500)
    check("review failure is final", polls: 2, failure: detail) {
      FixtureSetupUITestConditions.waitForReview(XCUIApplication(probe: ["loading", "loading", detail]))
    }
    check("slow review preparation keeps waiting", polls: 501, failure: nil) {
      FixtureSetupUITestConditions.waitForReview(XCUIApplication(probe: [nil] + loading + ["ready"]))
    }
    check("rejected cleanup is final", polls: 1, failure: "cleanup-failed") {
      FixtureSetupUITestConditions.waitForReviewReport(XCUIApplication(probe: ["loading", "cleanup-failed"]), equals: "cleaned")
    }
    check("rejected removal is final", polls: 1, failure: "remove-failed") {
      FixtureSetupUITestConditions.waitForReviewReport(XCUIApplication(probe: ["{}", "remove-failed"]), equals: "removed")
    }
    check("completed removal", polls: 1, failure: nil) {
      FixtureSetupUITestConditions.waitForReviewReport(XCUIApplication(probe: ["{}", "removed"]), equals: "removed")
    }
    check("failed probe replaces its screen", polls: 3, failure: "synthetic-preparation-failed") {
      let app = XCUIApplication(marker: [nil, nil, nil, "synthetic-preparation-failed"])
      precondition(!FixtureSetupUITestConditions.appears(XCUIElement([nil]), in: app))
    }
    check("late screen still appears", polls: 500, failure: nil) {
      let screen = XCUIElement([String?](repeating: nil, count: 500) + ["screen"])
      precondition(FixtureSetupUITestConditions.appears(screen, in: XCUIApplication()))
    }
    check("the awaited condition wins", polls: 0, failure: nil) {
      let app = XCUIApplication(marker: ["failed"])
      precondition(FixtureSetupUITestConditions.appears(XCUIElement(["screen"]), in: app))
    }
    check("cancellation is not success", polls: 4, failure: nil) {
      let completed = FixtureSetupUITestConditions.wait(in: XCUIApplication(), on: [], cancelled: { Host.polls >= 4 }) { false }
      precondition(!completed)
    }
    print("fixture-setup-failure-pass")
  }
}
`;

test('failed fixtures end the real waits while unfinished fixtures keep waiting', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-fixture-setup-'));
  try {
    // The whole shipped wait file and the element lookup run unchanged beside the whole shipped helper file.
    const element = between(
      read('UITestConditions'),
      '    static func element(',
      '    /// Read the successful create result',
    );
    const shipped = [
      read('UITestConditionWaits'),
      read('FixtureSetupUITestConditions'),
      readFileSync('apps/mobile/ios/OrotTestSupport/OrotTestWaitLimit.swift', 'utf8'),
    ].map((file) => file.replace('import XCTest', ''));
    const source = join(directory, 'regression.swift');
    writeFileSync(
      source,
      `${doubles}\n@MainActor enum UITestConditions {\n${element}\n}\n${shipped.join('\n')}\n${scenarios}`,
    );
    const binary = join(directory, 'regression');
    execFileSync(
      'swiftc',
      [
        '-swift-version',
        '5',
        '-parse-as-library',
        '-module-name',
        'Regression',
        source,
        '-o',
        binary,
      ],
      { timeout: 60000 },
    );
    assert.match(
      execFileSync(binary, [], { encoding: 'utf8', timeout: 10000 }),
      /fixture-setup-failure-pass/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('every review fixture launch observes the terminal setup label', () => {
  const launches = readdirSync(uiTests)
    .filter((file) => file.endsWith('.swift'))
    .map((file) => [file, readFileSync(join(uiTests, file), 'utf8')])
    .filter(([, source]) =>
      source.includes('"-OROT_TRANSCRIPTION_PROBE_MODE", "encounter-review"'),
    );
  assert.equal(launches.length, 5);
  for (const [file, source] of launches) {
    assert.ok(source.includes('FixtureSetupUITestConditions.waitForReview(app)'), file);
    assert.doesNotMatch(
      source,
      /UITestConditions\.value\([^\n]*(?:encounter-probe-ready|encounter-probe-report|\bready\b,)/u,
      file,
    );
  }
  // The bounded reopen journey and the cleanup relaunch read the label directly.
  assert.match(
    read('RecordingTranscriptEditingUITestConditions'),
    /observed == "ready" \|\| observed\.hasPrefix\("failed"\)[\s\S]*settled && observed == "ready"/u,
  );
  assert.match(
    read('RecordingDuoUITests'),
    /UITestConditions\.text\(setup\)\.hasPrefix\("failed"\)/u,
  );
});

test('each declared failure marker belongs to a synthetic probe', () => {
  const list = between(read('FixtureSetupUITestConditions'), 'markers = [', '    ]');
  const markers = [...list.matchAll(/"([a-z-]+)"/gu)].map((match) => match[1]);
  const probes = readdirSync('apps/mobile/e2e', { recursive: true })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => readFileSync(join('apps/mobile/e2e', file), 'utf8'))
    .join('\n');
  assert.ok(markers.length > 0);
  for (const marker of markers) assert.ok(probes.includes(`testID="${marker}"`), marker);
});
