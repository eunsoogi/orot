import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  griplessHome,
  landscapeHome,
  openQuestion,
  portraitHome,
} from './ui-test-recorded-screens-fixture.mjs';

const uiTests = 'apps/mobile/ios/OrotUITests';
const read = (name) => readFileSync(`${uiTests}/${name}.swift`, 'utf8');

// Only XCTest types, CGVector and one CGRect check, which Foundation lacks or rounds on Linux, are doubled; the shipped
// helpers compile unchanged. Linux answers `contains(rect)` with `union(rect) == self`, so a rounded sum rejects a rect
// that is inside.
const scenario =
  String.raw`
struct CGVector: Equatable { var dx: CGFloat, dy: CGFloat }
#if !canImport(CoreGraphics)
extension CGRect {
  func contains(_ rect: CGRect) -> Bool {
    rect.isNull || (!isNull && minX <= rect.minX && minY <= rect.minY && rect.maxX <= maxX && rect.maxY <= maxY)
  }
}
#endif
enum XCUIElement {
  enum ElementType: String {
    case other = "Other", button = "Button", scrollView = "ScrollView", staticText = "StaticText", textView = "TextView"
    case link, textField, secureTextField, searchField, ` +
  '`switch`' +
  String.raw`, toggle, checkBox, slider, stepper, segmentedControl
    case picker, pickerWheel, datePicker
  }
}
protocol XCUIElementSnapshot {
  var identifier: String { get }
  var label: String { get }
  var elementType: XCUIElement.ElementType { get }
  var frame: CGRect { get }
  var children: [any XCUIElementSnapshot] { get }
}
final class Node: XCUIElementSnapshot {
  let identifier: String, elementType: XCUIElement.ElementType, frame: CGRect
  var children: [any XCUIElementSnapshot] = []
  var label: String { elementType == .staticText ? identifier : "" }
  init(_ identifier: String, _ type: XCUIElement.ElementType, _ frame: CGRect) { self.identifier = identifier; elementType = type; self.frame = frame }
}
func tree(_ recorded: String) -> Node {
  let root = Node("window", .other, .null)
  var path = [root]
  for line in recorded.split(separator: "\n") {
    let part = line.split(separator: " ").map(String.init), number = part.dropFirst(3).map { Double($0)! }
    let frame = number.isEmpty ? .null : CGRect(x: number[0], y: number[1], width: number[2], height: number[3])
    let node = Node(part[2] == "-" ? "" : part[2], XCUIElement.ElementType(rawValue: part[1])!, frame)
    path = Array(path.prefix(Int(part[0])! + 1))
    path.last!.children.append(node)
    path.append(node)
  }
  return root
}
func find(_ id: String, in node: any XCUIElementSnapshot) -> (any XCUIElementSnapshot)? {
  if node.identifier == id { return node }
  for child in node.children { if let found = find(id, in: child) { return found } }
  return nil
}
func expect<T: Equatable>(_ actual: T, _ expected: T, _ message: String) {
  if actual != expected { fatalError("\(message): \(actual) is not \(expected)") }
  print("ok - \(message)")
}
@main enum Regression {
  @MainActor static func order(_ root: any XCUIElementSnapshot, _ ids: [String]) -> [String] {
    AccessibilityReadingOrder.elements(in: root, matching: ids).map(\.identifier)
  }
  @MainActor static func start(_ geometry: FormScrollGeometry, _ screen: Node, target: CGRect, x: CGFloat = 0.5, editor: CGRect? = nil) -> CGPoint? {
    let drag = geometry.gesture(target: target, towardTop: true, horizontalPosition: x, maximumScrollFraction: 0.7)
    return FormDragStart.clear(drag, in: geometry, of: screen, outside: editor).map { CGPoint(x: $0.start.dx, y: $0.start.dy) }
  }
  @MainActor static func main() {
    let ids = ["next-visit-question-text-0", "next-visit-question-priority-0", "next-visit-question-rationale-0",
               "next-visit-question-details-0", "inline-visit-select-0", "inline-visit-save"]
    let transcript = find("rag-conversation-history", in: tree(recordedQuestion))!
    expect(order(transcript, ids), ids, "the transcript lists every control in the promised order")
    expect(AccessibilityReadingOrder.miscounted(ids, in: order(transcript, ids)), [], "every control is found once")
    // The tagged review view is flattened, so it holds none of its controls.
    let review = order(find("inline-visit-review", in: transcript)!, ids)
    expect(AccessibilityReadingOrder.miscounted(ids, in: review), ids.map { $0 + " x0" }, "a childless root is named as incomplete")
    let moved = tree(recordedQuestion.replacingOccurrences(of: "6 Button next-visit-question-priority-0\n", with: "").replacingOccurrences(
      of: "6 Button inline-visit-save", with: "6 Button inline-visit-save\n6 Button next-visit-question-priority-0"))
    expect(order(moved, ids).last, ids[1], "a control moved after Save is still seen as out of order")

    let screen = tree(recordedLandscape), window = CGRect(x: 0, y: 0, width: 874, height: 402)
    let assistant = find("assistant-floating-identity", in: screen)!.frame
    let visit = find("overview-artifact-visit-questions-create", in: screen)!.frame
    let landscape = FormScrollGeometry(application: window, scroll: CGRect(x: 62, y: 0, width: 750, height: 228), keyboard: nil)!
    let planned = landscape.gesture(target: visit, towardTop: true, horizontalPosition: 0.5, maximumScrollFraction: 0.7)!
    expect(CGPoint(x: planned.start.dx, y: planned.start.dy), CGPoint(x: 437, y: 57), "the recorded drag start is reproduced")
    expect(assistant.contains(CGPoint(x: 437, y: 57)), true, "the recorded drag started on the assistant")
    expect(start(landscape, screen, target: visit), CGPoint(x: 78, y: 57), "the drag moves to the blank margin of the list")
    let clear = FormDragStart.clear(planned, in: landscape, of: screen)!
    expect(clear.end.dy - clear.start.dy, planned.end.dy - planned.start.dy, "the drag keeps its travel")
    // This start scrolled the same screen in the same run, so it must not change.
    let below = CGRect(x: 86, y: 300, width: 344, height: 166)
    expect(start(landscape, screen, target: below, x: (621 - 62) / 750), CGPoint(x: 621, y: 171), "a clear start stays")
    // Two controls and an editor share the row; only the gap is left.
    let margin = CGRect(x: 62, y: 0, width: 24, height: 228)
    expect(start(landscape, screen, target: visit, editor: margin), CGPoint(x: 796, y: 57), "the caller's editor stays excluded")
    let wall = CGRect(x: 62, y: 0, width: 750, height: 228)
    expect(start(landscape, screen, target: visit, editor: wall), nil, "no start is invented when nothing is free")

    let upright = tree(recordedPortrait)
    let portrait = FormScrollGeometry(application: CGRect(x: 0, y: 0, width: 402, height: 874), scroll: CGRect(x: 0, y: 62, width: 402, height: 658), keyboard: nil)!
    let above = CGRect(x: 20, y: -300, width: 362, height: 44)
    expect(start(portrait, upright, target: above), CGPoint(x: 201, y: 226.5), "a portrait drag below the assistant stays")
    // A row that fills the list still passes the drag on, but the assistant above it does not.
    let rows = tree("0 Button row-under-start 0 0 402 874")
    expect(start(portrait, rows, target: above), CGPoint(x: 201, y: 226.5), "a full-width row keeps the start")

    let list = CGRect(x: 0, y: 62, width: 402, height: 658), heart = "overview-heart-panel"
    func touch(_ recorded: String, _ viewport: CGRect? = nil) -> String {
      OverviewCardTouchPoint.resolve(card: heart, in: viewport ?? list, of: tree(recorded))
        .map { "\($0.reading.identifier) \(Int($0.point.x)) \(Int($0.point.y))" } ?? "covered"
    }
    expect(touch(recordedGripless), "walking-title 85 659", "a card without a grip is held on its body")
    // Real screens nest a card far deeper than the recorded lines; a search that doubles per level never returns here.
    let depth = 40, wrappers = (0..<depth).map { "\($0) Other - 0 0 402 874" }
    let nested = recordedGripless.split(separator: "\n").map { line -> String in
      let part = line.split(separator: " ", maxSplits: 1)
      return "\(Int(part[0])! + depth) \(part[1])"
    }
    expect(touch((wrappers + nested).joined(separator: "\n")), "walking-title 85 659", "a deeply nested card is found in time")
    let lane = CGRect(x: 62, y: 0, width: 750, height: 228)
    let point = OverviewCardTouchPoint.bodyPoint(of: find(heart, in: screen)!.frame, in: lane)!
    expect("\(Int(point.x)) \(Int(point.y)) \(assistant.contains(point))", "505 154 false", "a card with a grip is held beside the assistant")
    let assistantOver = recordedGripless.replacingOccurrences(of: "identity 153 62", with: "identity 40 600")
    expect(touch(assistantOver), "covered", "the assistant over the body fails")
    let composerOver = recordedGripless.replacingOccurrences(of: "overlay 0 720 402 154", with: "overlay 0 640 402 234")
    expect(touch(composerOver), "covered", "the composer over the body fails")
    let foreign = recordedGripless.split(separator: "\n").filter { !$0.contains("-title") }.joined(separator: "\n")
      .replacingOccurrences(of: "placeholder 74 748", with: "placeholder 74 675")
    expect(touch(foreign), "covered", "text that floats over the card is not its reading")
    expect(touch(recordedGripless, .null), "covered", "a card that never entered the list fails")

    // The read-only transcript that failed in landscape: its route starts at the safe area, its stack fills the window.
    let route = CGRect(x: 62, y: 0, width: 750, height: 402)
    func back(_ stack: CGRect, _ route: CGRect, in window: CGRect) -> String {
      CompactBackSwipe.path(window: window, stack: stack, route: route).map { "\(Int($0.start.x)) \(Int($0.end.x)) \(Int($0.end.y))" } ?? "none"
    }
    expect(back(window, route, in: window), "8 795 201", "Back starts at the landscape window edge")
    expect(back(.null, route, in: window), "none", "a route away from the edge without its stack fails")
    expect(back(route, route, in: window), "none", "a stack that does not reach the edge fails")
    expect(back(window, CGRect(x: 760, y: 0, width: 52, height: 402), in: window), "none", "a drag that barely crosses the route fails")
    let phone = CGRect(x: 0, y: 0, width: 402, height: 874)
    expect(back(.null, phone, in: phone), "4 365 437", "Back keeps its portrait path")
    print("recorded-screens-pass")
  }
}
`;

test('the shipped helpers read the recorded question order and start drags beside the floating assistant', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-recorded-screens-'));
  try {
    const helpers = [
      'AccessibilityReadingOrder',
      'CompactBackSwipe',
      'FormDragStart',
      'FormScrollGeometry',
      'FormScrollTopOcclusion',
      'OverviewCardTouchPoint',
    ];
    const recorded = Object.entries({
      recordedQuestion: openQuestion,
      recordedLandscape: landscapeHome,
      recordedPortrait: portraitHome,
      recordedGripless: griplessHome,
    }).map(([name, value]) => `let ${name} = ${JSON.stringify(value)}`);
    const sources = helpers.map((name) =>
      read(name).replace(/^import (?:XCTest|CoreGraphics)$/gmu, ''),
    );
    const imports = 'import Foundation\n#if canImport(CoreGraphics)\nimport CoreGraphics\n#endif';
    const source = join(directory, 'regression.swift');
    const binary = join(directory, 'regression');
    writeFileSync(source, [imports, ...sources, ...recorded, scenario].join('\n'));
    execFileSync('swiftc', ['-swift-version', '5', '-parse-as-library', source, '-o', binary], {
      timeout: 60000,
    });
    assert.match(
      execFileSync(binary, [], { encoding: 'utf8', timeout: 10000 }),
      /recorded-screens-pass/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the prepared question journey reads a complete order from the transcript', () => {
  const journey = read('ConversationVisitPreparationUITests');
  assert.equal(journey.match(/of: history, in: app, stage: "/gu)?.length, 2);
  assert.ok(journey.includes('AccessibilityReadingOrder.elements(in: transcript.snapshot()'));
  assert.ok(journey.includes('AccessibilityReadingOrder.miscounted(identifiers, in: order), []'));
  assert.ok(journey.includes('"next-visit-question-rationale-0",'));
  // Index-bound queries list shallow elements first, so they cannot prove a reading order.
  assert.doesNotMatch(journey, /allElementsBoundByIndex/u);
});

test('each measured vertical drag of these journeys asks for a start outside floating controls', () => {
  const uses = (name) =>
    read(name).match(/FormDragStart\.(?:clear|horizontalPosition)\(/gu)?.length;
  assert.equal(uses('FormUITestConditions'), 1);
  assert.equal(uses('OverviewMetricScrollUITestConditions'), 2);
  assert.equal(uses('HealthRecordsBoundaryUITestConditions'), 1);
});
