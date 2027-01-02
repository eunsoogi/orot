import Foundation

@main
enum ColdOverviewHost {
    static func main() throws {
        let folder = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("support")
        try ColdOverviewRecordHost.run(folder.appendingPathComponent("history"))
        ColdOverviewDrawingHost.run()
        try ColdOverviewFlowHost.run(folder.appendingPathComponent("flow"))
        print("Cold overview record: all host checks passed")
    }
}

func expect(_ condition: Bool, _ message: String, line: UInt = #line) {
    guard !condition else { return }
    fatalError("\(message) (line \(line))")
}

func mark(_ lane: String, _ stage: String, _ outcome: String, _ ms: Double) -> ColdOverviewReceipt {
    guard let receipt = ColdOverviewReceipt.accepted(
        lane: lane, payload: #"{"lane":"\#(lane)","stage":"\#(stage)","outcome":"\#(outcome)","attempt":1,"elapsedMs":\#(ms)}"#,
    ) else { fatalError("The synthetic mark \(lane) \(stage) \(outcome) was refused") }
    return receipt
}

enum ColdOverviewRecordHost {
    static let commit = String(repeating: "a1", count: 20)

    static func run(_ folder: URL) throws {
        oneStartHoldsEveryItem()
        firstUsableFollowsTheAnswer()
        onlyClosedNamesAreAccepted()
        try fileHoldsOnlyClosedNamesAndNumbers(folder.appendingPathComponent("names"))
        try aRecordOfAnEarlierVersionStays(folder.appendingPathComponent("earlier"))
        try fileKeepsTheLatestTwenty(folder.appendingPathComponent("limit"))
        try firstStartAfterAnInstallationOrRestart(folder.appendingPathComponent("first"))
        launchFacts(folder)
    }

    static func syntheticStart() -> ColdOverviewStart {
        var record = ColdOverviewRecord(commit: commit, launch: .cold)
        record.reach(.appLaunched, at: 210)
        record.reach(.sceneConnected, at: 240)
        // Marks arrive 3, 1 and 2 ms after they were made: JavaScript began at 901.
        record.receive(mark("database", "owner", "started", 100), at: 1003)
        record.receive(mark("database", "owner", "completed", 300), at: 1201)
        record.receive(mark("ordinary", "read", "completed", 450), at: 1352)
        record.receive(mark("workoutHeart", "read", "completed", 700), at: 1602)
        record.receive(mark("entry", "reveal", "completed", 720), at: 1622)
        record.receive(mark("nextVisit", "read", "completed", 900), at: 1802)
        record.reveal(.storedValues)
        record.reach(.firstDisplay, at: 1640)
        record.show([.sleep, .steps])
        record.answered(at: 1900)
        record.change(.steps, [.value], at: 2000)
        record.change(.steps, [.value], at: 2400)
        record.spend(1.5)
        record.finish(.watched, at: 11640)
        return record.snapshot()
    }

    private static func oneStartHoldsEveryItem() {
        let start = syntheticStart()
        expect(start.commit == commit && start.launch == .cold && !start.inMemoryBefore, "The build or launch is wrong")
        let moments: [ColdOverviewStart.Moment: Double] = [
            .appLaunched: 210, .sceneConnected: 240, .javaScriptStart: 901, .storedRecordsOpen: 1201,
            .storedValuesRead: 1351, .firstDisplay: 1640, .firstUsable: 1800, .settled: 2400,
        ]
        expect(start.momentsMs == moments, "Moments from process start: \(start.momentsMs)")
        expect(start.stages.count == 6 && start.stages[1].ms == 1201, "The stages between the moments are missing")
        expect(start.widgets == [.sleep, .steps], "The shown widgets are missing")
        expect(start.changes == [.init(widget: .steps, kind: .value, firstMs: 2000, lastMs: 2400)], "The change is wrong")
        expect(start.reveal == .storedValues && start.end == .watched && start.watchedUntilMs == 11640, "The end is wrong")
    }

    private static func firstUsableFollowsTheAnswer() {
        for (answer, usable) in [(1010.0, 1000.0), (1100, 1000), (1350, 1250)] {
            var record = ColdOverviewRecord(commit: commit, launch: .cold)
            record.answered(at: 990)
            record.reach(.firstDisplay, at: 1000)
            record.answered(at: answer)
            expect(record.start.momentsMs[.firstUsable] == usable, "Answer at \(answer) must be usable at \(usable)")
        }
        var left = ColdOverviewRecord(commit: commit, launch: .cold)
        left.reach(.firstDisplay, at: 1000)
        left.finish(.left, at: 1200)
        left.answered(at: 60000)
        expect(left.start.momentsMs[.firstUsable] == nil, "An answer after leaving is not a start time")
        expect(left.start.momentsMs[.settled] == 1000, "A start without a change settles at its first display")
    }

    private static func onlyClosedNamesAreAccepted() {
        func accepts(_ body: String, lane: String = "entry") -> Bool {
            ColdOverviewReceipt.accepted(lane: lane, payload: body) != nil
        }
        let good = #"{"lane":"entry","stage":"reveal","outcome":"completed","attempt":0,"elapsedMs":1}"#
        expect(accepts(good), "A closed mark is refused")
        for (name, other) in [("\"entry\"", "\"synthetic text\""), ("\"reveal\"", "\"120 mmHg\""), ("\"completed\"", "\"person-1\""),
                              ("\"elapsedMs\":1", "\"elapsedMs\":-1"), ("\"elapsedMs\":1", "\"elapsedMs\":1798556400000")]
        {
            expect(!accepts(good.replacingOccurrences(of: name, with: other)), "\(other) was accepted")
        }
        expect(!accepts(good, lane: "database"), "A lane that differs from its call was accepted")
        expect(ColdOverviewRecord(commit: "main of someone", launch: .cold).start.commit == "unknown", "Text was kept as a commit")
    }

    /// The starts written before the statement groups, the wait and the busy time had names.
    private static func aRecordOfAnEarlierVersionStays(_ folder: URL) throws {
        let history = ColdOverviewHistory(applicationSupport: folder)
        try FileManager.default.createDirectory(at: history.directory, withIntermediateDirectories: true)
        let earlier = #"{"format":1,"starts":[{"commit":"\#(commit)","launch":"cold","inMemoryBefore":false,"firstAfterInstall":false,"# +
            #""firstAfterRestart":true,"momentsMs":{"firstDisplay":5417},"stages":[{"lane":"ordinary","stage":"projection","# +
            #""outcome":"completed","attempt":4,"ms":5210.5}],"widgets":["steps"],"changes":[],"recorderMs":21.4}]}"#
        try Data(earlier.utf8).write(to: history.directory.appendingPathComponent(ColdOverviewHistory.file))
        var record = ColdOverviewRecord(commit: commit, launch: .cold)
        for (lane, stage) in [("ordinary", "steps"), ("savedReports", "wait"), ("savedReports", "run"), ("entry", "blocked")] {
            record.receive(mark(lane, stage, "completed", 10), at: 20)
        }
        try history.save(record.snapshot(), replacing: false)
        let starts = history.read().starts
        expect(starts.count == 2 && starts[0].momentsMs[.firstDisplay] == 5417, "The earlier start is lost")
        expect(starts[0].stages.first?.ms == 5210.5 && starts[0].recorderMs == 21.4, "The earlier start has changed")
        expect(starts[1].stages.map(\.stage) == ["steps", "wait", "run", "blocked"], "The new names are not kept")
        expect(starts[1].momentsMs[.storedValuesRead] == nil, "A group is not the end of the stored read")
    }

    private static func fileHoldsOnlyClosedNamesAndNumbers(_ folder: URL) throws {
        let history = ColdOverviewHistory(applicationSupport: folder)
        // An additional field of a mark has no place in the record.
        var record = ColdOverviewRecord(commit: commit, launch: .background)
        let extra = #"{"lane":"entry","stage":"owner","outcome":"started","attempt":0,"elapsedMs":1,"note":"synthetic note"}"#
        record.receive(ColdOverviewReceipt.accepted(lane: "entry", payload: extra)!, at: 5)
        try history.save(record.snapshot(), replacing: false)
        try history.save(syntheticStart(), replacing: false)
        let file = folder.appendingPathComponent("ColdOverviewTrace/starts.json")
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: file))
        var names = ColdOverviewReceipt.lanes.union(ColdOverviewReceipt.stages).union(ColdOverviewReceipt.outcomes)
        names.formUnion(ColdOverviewWidget.allCases.map(\.rawValue))
        names.formUnion(ColdOverviewChangeKind.allCases.map(\.rawValue))
        names.formUnion(ColdOverviewStart.Launch.allCases.map(\.rawValue))
        names.formUnion(ColdOverviewStart.Reveal.allCases.map(\.rawValue))
        names.formUnion(ColdOverviewStart.End.allCases.map(\.rawValue))
        let fields = Set(ColdOverviewStart.Moment.allCases.map(\.rawValue)).union([
            "format", "starts", "commit", "launch", "inMemoryBefore", "firstAfterInstall", "firstAfterRestart", "momentsMs",
            "stages", "reveal", "widgets", "changes", "end", "watchedUntilMs", "recorderMs",
            "lane", "stage", "outcome", "attempt", "ms", "widget", "kind", "firstMs", "lastMs",
        ])
        var strings = 0
        func check(_ value: Any, _ key: String) {
            switch value {
            case let object as [String: Any]:
                for (name, child) in object {
                    expect(fields.contains(name), "Unknown field \(name)")
                    check(child, name)
                }
            case let list as [Any]: list.forEach { check($0, key) }
            case let text as String:
                strings += 1
                expect(names.contains(text) || (key == "commit" && text == commit), "Open text \(text) in \(key)")
            case let number as NSNumber:
                // Seconds or milliseconds since 1970 or 2001 are far above any time of a start.
                expect((0 ... 600_000).contains(number.doubleValue), "\(key) may be a clock time")
            default: expect(false, "Unexpected value in \(key)")
            }
        }
        check(root, "root")
        expect(strings > 20, "The check has not seen the names of the record")
    }
}
