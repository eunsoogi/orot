import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const uiTests = 'apps/mobile/ios/OrotUITests';
const read = (name) => readFileSync(`${uiTests}/${name}.swift`, 'utf8');

// Only the XCTest snapshot is doubled. The tree repeats the nesting of the open visit question on iOS.
const scenario = String.raw`
protocol XCUIElementSnapshot { var identifier: String { get }; var children: [any XCUIElementSnapshot] { get } }
struct Node: XCUIElementSnapshot {
  let identifier: String
  let children: [any XCUIElementSnapshot]
  init(_ identifier: String, _ children: [any XCUIElementSnapshot] = []) { self.identifier = identifier; self.children = children }
}
@main enum Regression {
  @MainActor static func main() {
    let review = Node("review", [
      Node("card", [
        Node("editor", [Node("field", [Node("question")]), Node("priority")]),
        Node("footer"), Node("edit"), Node("select"),
      ]),
      Node("save"),
    ])
    let expected = ["question", "priority", "edit", "select", "save"]
    let observed = AccessibilityReadingOrder.elements(in: review, matching: expected).map(\.identifier)
    precondition(observed == expected, "\(observed)")
    // A control moved after Save must still be seen as out of order.
    let moved = Node("review", [Node("save"), review.children[0]])
    let wrong = AccessibilityReadingOrder.elements(in: moved, matching: expected).map(\.identifier)
    precondition(wrong == ["save", "question", "priority", "edit", "select"], "\(wrong)")
    print("reading-order-pass")
  }
}
`;

test('the reading order helper finishes each container before its next sibling', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-reading-order-'));
  try {
    const source = join(directory, 'regression.swift');
    const binary = join(directory, 'regression');
    writeFileSync(
      source,
      `${read('AccessibilityReadingOrder').replace('import XCTest', '')}\n${scenario}`,
    );
    execFileSync('swiftc', ['-swift-version', '5', '-parse-as-library', source, '-o', binary], {
      timeout: 60000,
    });
    assert.match(
      execFileSync(binary, [], { encoding: 'utf8', timeout: 10000 }),
      /reading-order-pass/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the prepared question journey reads its order from the accessibility tree', () => {
  const journey = read('ConversationVisitPreparationUITests');
  assert.ok(journey.includes('AccessibilityReadingOrder.elements(in: review.snapshot()'));
  // Index-bound queries list shallow elements first, so they cannot prove a reading order.
  assert.doesNotMatch(journey, /allElementsBoundByIndex/u);
});
