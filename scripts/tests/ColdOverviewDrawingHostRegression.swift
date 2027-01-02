import UIKit

/// The same first-party drawing contract used by native app charts.
final class SyntheticChartMark: UIView, OrotColdOverviewDrawingSource {
    var chartValue: CGFloat = 4
    var fill = UIColor.red
    var axisLabel = "synthetic axis"
    var extraMark = false

    func coldOverviewDrawingSnapshot() -> [String: [Any]] {
        var marks: [[String: Any]] = [["x1": chartValue, "fill": fill, "opacity": CGFloat(1)]]
        if extraMark {
            marks.append(["x1": CGFloat(10), "fill": fill])
        }
        return ["labels": [axisLabel], "marks": marks as [Any]]
    }
}

/// At a Glance as plain views: a scroll view with two widgets, one of them with every part.
private final class Screen {
    let window = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
    let scroll = UIScrollView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
    let content = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 2000))
    let steps = UIView(frame: CGRect(x: 0, y: 0, width: 200, height: 100))
    let sleep = UIView(frame: CGRect(x: 0, y: 110, width: 200, height: 100))
    let text = UILabel(frame: CGRect(x: 0, y: 0, width: 100, height: 20))
    let mark = SyntheticChartMark()
    var now = 1000.0
    var frame: (() -> Void)?
    var limit: (() -> Void)?
    var displays = 0
    var record = ColdOverviewRecord(commit: "", launch: .cold)
    private(set) var display: ColdOverviewDisplay!

    init() {
        content.accessibilityIdentifier = ColdOverviewDrawing.screen
        steps.accessibilityIdentifier = "overview-metric-tile-steps"
        sleep.accessibilityIdentifier = "overview-metric-tile-sleep"
        text.text = "synthetic one"
        mark.chartValue = 4
        mark.fill = .red
        window.addSubview(scroll)
        scroll.addSubview(content)
        [steps, sleep].forEach(content.addSubview)
        [text, mark].forEach(steps.addSubview)
        display = ColdOverviewDisplay(
            root: window,
            clock: .init(now: { [unowned self] in now }, nextFrame: { [unowned self] in frame = $0 }, after: { [unowned self] in
                expect($0 == 10, "The watch has another length")
                limit = $1
            }),
            update: { [unowned self] in $0(&record) }, displayed: { [unowned self] in displays += 1 }, ended: {},
        )
    }

    func show() {
        display.reveal()
        frame?()
    }

    /// The kinds that one change of `steps` leaves in the record; `sleep` must stay out of it.
    func kinds(_ change: () -> Void) -> [ColdOverviewChangeKind] {
        now += 100
        change()
        display.mounted()
        expect(!record.start.changes.contains { $0.widget == .sleep }, "A widget that did not change is named")
        return record.start.changes.filter { $0.widget == .steps && $0.lastMs == now }.map(\.kind)
    }
}

enum ColdOverviewDrawingHost {
    static func run() {
        eachKindIsNamed()
        nothingIsNamedWithoutAChange()
        wholeWidgetsAndTheirNeighbors()
        theWatchEnds()
    }

    private static func eachKindIsNamed() {
        let screen = Screen()
        screen.show()
        expect(screen.displays == 1 && screen.record.start.momentsMs[.firstDisplay] == 1000, "The first display is missing")
        expect(screen.record.start.widgets == [.sleep, .steps], "The widgets are not found")
        let (steps, text, mark) = (screen.steps, screen.text, screen.mark)
        expect(screen.kinds { text.text = "synthetic two" } == [.value], "Another text")
        let firstValue = screen.record.start.changes.first { $0.kind == .value }
        expect(firstValue == .init(widget: .steps, kind: .value, firstMs: 1100, lastMs: 1100), "The first text change time is wrong")
        expect(screen.kinds { text.textColor = .red } == [.look], "Another color")
        expect(screen.kinds { text.alpha = 0.5 } == [.look], "Another opacity")
        expect(screen.kinds { mark.chartValue = 9 } == [.look], "Another chart value")
        expect(screen.kinds { mark.fill = .blue } == [.look], "Another chart color")
        expect(screen.kinds { mark.axisLabel = "different axis" } == [.value], "Another chart label")
        expect(screen.kinds { mark.extraMark = true } == [.partAppeared], "Another chart mark")
        expect(screen.kinds { mark.extraMark = false } == [.partDisappeared], "A chart mark goes")
        expect(screen.kinds { text.frame.origin.y = 30 } == [.position], "A move inside the widget")
        expect(screen.kinds { steps.frame.size.height = 104 } == [.size], "Another size")
        let bar = UIView(), spinner = UIActivityIndicatorView(), button = UILabel()
        bar.accessibilityIdentifier = "overview-widget-skeleton-steps"
        expect(screen.kinds { steps.addSubview(bar) } == [.loadingLine], "A placeholder")
        expect(screen.kinds { bar.alpha = 0.6 }.isEmpty, "A placeholder pulses by itself")
        expect(screen.kinds { bar.removeFromSuperview() } == [.loadingLine], "A placeholder goes")
        expect(screen.kinds { steps.addSubview(spinner); spinner.startAnimating() } == [.loadingLine], "A spinner")
        expect(screen.kinds { spinner.stopAnimating() } == [.loadingLine], "A spinner stops")
        button.text = "synthetic button"
        expect(screen.kinds { steps.addSubview(button) } == [.partAppeared], "A part appears")
        expect(screen.kinds { button.isHidden = true } == [.partDisappeared], "A part goes")
        let value = screen.record.start.changes.first { $0.kind == .value }
        expect(value == .init(widget: .steps, kind: .value, firstMs: 1100, lastMs: 1600), "The first and latest value change times are wrong")
    }

    private static func nothingIsNamedWithoutAChange() {
        let screen = Screen()
        let blank = UILabel()
        blank.text = " "
        screen.show()
        expect(screen.kinds {}.isEmpty, "The same screen")
        expect(screen.kinds { screen.scroll.contentOffset.y = 300 }.isEmpty, "Scrolling")
        expect(screen.kinds { screen.text.text = "synthetic one" }.isEmpty, "The same text again")
        expect(screen.kinds { screen.mark.chartValue = 4 }.isEmpty, "The same chart value again")
        expect(screen.kinds { screen.steps.addSubview(blank) }.isEmpty, "A line that only reserves its height")
        expect(screen.kinds { screen.steps.accessibilityLabel = "synthetic label" }.isEmpty, "A label that is not drawn")
        screen.limit?()
        let start = screen.record.start
        expect(start.changes.isEmpty && start.end == .watched && start.momentsMs[.settled] == 1000, "An unchanged start is named")
    }

    private static func wholeWidgetsAndTheirNeighbors() {
        let screen = Screen()
        // A widget inside another one counts for itself only.
        let visit = UIView(), questions = UIView(), text = UILabel()
        visit.accessibilityIdentifier = "overview-next-visit-panel"
        questions.accessibilityIdentifier = "overview-artifact-visit-questions"
        text.text = "synthetic"
        questions.addSubview(text)
        visit.addSubview(questions)
        screen.content.addSubview(visit)
        screen.show()
        func named(_ change: () -> Void) -> [String] {
            screen.now += 100
            change()
            screen.display.mounted()
            return screen.record.start.changes.filter { $0.lastMs == screen.now }.map { "\($0.widget) \($0.kind)" }
        }
        expect(named { text.text = "other" } == ["visitQuestions value"], "The inner widget is not told apart")
        expect(named { questions.removeFromSuperview() } == ["visitQuestions disappeared"], "A widget goes")
        expect(named { visit.addSubview(questions) } == ["visitQuestions appeared"], "A widget appears")
        expect(named { screen.sleep.frame.origin.y += 40 } == ["sleep position"], "A widget is pushed down")
    }

    private static func theWatchEnds() {
        let touched = Screen()
        touched.show()
        let gesture = touched.window.gestureRecognizers?.compactMap { $0 as? ColdOverviewTouch }.first
        expect(gesture?.cancelsTouchesInView == false && gesture?.delaysTouchesEnded == false, "A touch would be held back")
        gesture?.touchesBegan([], with: UIEvent())
        expect(touched.record.start.end == .touched && gesture?.view == nil, "A touch does not end the watch")
        expect(touched.kinds { touched.text.text = "opened by the person" }.isEmpty, "The person's change is named")

        // A loaded image brings no React update; the end of the watch still finds it.
        let late = Screen()
        late.show()
        late.now = 11000
        late.text.text = "late"
        late.limit?()
        expect(late.record.start.momentsMs[.settled] == 11000, "A late change is lost")

        let other = Screen()
        other.show()
        other.content.removeFromSuperview()
        other.display.mounted()
        expect(other.record.start.end == .left && other.record.start.changes.isEmpty, "Another screen is not a change")
    }
}
