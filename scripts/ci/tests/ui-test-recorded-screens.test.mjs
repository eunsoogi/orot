import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const uiTests = 'apps/mobile/ios/OrotUITests';
const read = (name) => readFileSync(`${uiTests}/${name}.swift`, 'utf8');

// Real accessibility trees that XCTest logged for the open visit question at the largest text size, reduced to depth,
// type and identifier. The log loaded identifiers lazily: rationale, Edit, selection and Save were named from an earlier
// run whose card had the same element sequence. That run also supplies the rationale text view.
const openQuestion = `
0 Other rag-conversation-history
1 ScrollView -
2 Other -
3 Button conversation-visit-prepare
3 Other conversation-assistant-message
4 Other conversation-message-body
5 Other conversation-message-body
6 StaticText rag-conversation-answer-body
6 Other next-visit-question-0
6 Other inline-visit-review
6 Other conversation-question-region
6 Other next-visit-question-text-0-field
6 Other -
7 TextView next-visit-question-text-0
6 Button next-visit-question-priority-0
6 Button next-visit-question-up-0
6 Button next-visit-question-down-0
6 Button next-visit-question-remove-0
6 StaticText -
6 Other next-visit-question-rationale-0-field
6 Other -
7 TextView next-visit-question-rationale-0
6 StaticText -
6 Other visit-question-footer-0
6 Button next-visit-question-details-0
6 Other inline-visit-select-0
6 Button inline-visit-save
6 Button inline-visit-regenerate
3 StaticText conversation-answer-timestamp`;

// Real frames from Home in landscape (874 x 402) while the visit action stood above the list and 16 drags moved nothing.
const landscapeHome = `
0 Other navigation-route-scroll 62 0 750 368
1 ScrollView - 62 0 750 368
2 Other overview-overview-sections 86 -470.3 702 808.3
2 Button overview-artifact-visit-questions-create 656 -94.7 132 44
2 Other overview-health-overview-section 86 -12.3 702 222.3
2 Other overview-metric-grid 86 43.7 702 166.3
2 Other overview-metric-summary-sleep 86 43.7 300 32.3
2 Other overview-metric-sleep 86 43.7 344 166.3
2 Other overview-widget-drag-sleep 386 43.7 44 44
2 Other overview-heart-panel 444 43.7 344 162.3
2 Other overview-widget-drag-heartRate 744 43.7 44 44
0 Button assistant-floating-identity 389 8 96 100
0 Other conversation-floating-composer-overlay 62 228 750 140`;

const portraitHome = `
0 Other navigation-route-scroll 0 62 402 812
1 Other overview-metric-sleep 20 535 362 166.3
1 Other overview-widget-drag-sleep 338 535 44 44
0 Button assistant-floating-identity 153 62 96 100
0 Other conversation-floating-composer-overlay 0 720 402 154`;

// The heart card without a reorder grip, from the run whose reveal still asked for one. Its texts were measured on that
// run's screenshot, where the readings themselves were blank.
const griplessHome = `
0 Other navigation-route-scroll 0 62 402 812
1 Other tile-heart 20 571.3 362 130.3
2 StaticText heart-title 20 571.3 31 12
2 Other overview-heart-panel 20 571.3 362 130.3
2 StaticText resting-title 20 625 69 16
2 StaticText walking-title 20 656 79 16
2 StaticText workout-title 20 686 55 15
0 Button assistant-floating-identity 153 62 96 100
0 Other conversation-floating-composer-overlay 0 720 402 154
1 StaticText composer-placeholder 74 748 110 16`;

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
  node.identifier == id ? node : node.children.lazy.compactMap { find(id, in: $0) }.first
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
    print("recorded-screens-pass")
  }
}
`;

test('the shipped helpers read the recorded question order and start drags beside the floating assistant', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-recorded-screens-'));
  try {
    const helpers = [
      'AccessibilityReadingOrder',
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
