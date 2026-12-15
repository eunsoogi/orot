import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Runs the shipping Swift resume and first-read paths with deterministic
// doubles for UIKit, EventKit and the file port. Each extracted member is
// bounded by adjacent markers that fail closed if production structure moves.
// Usage: node scripts/tests/native-return-hosts.mjs <scratch-directory>
const scratch = process.argv[2];
assert.ok(scratch, 'scratch directory required');
mkdirSync(scratch, { recursive: true });
const ios = (path) => `apps/mobile/ios/${path}`;
const read = (path) => readFileSync(ios(path), 'utf8');

function member(source, begin, end) {
  const start = source.indexOf(begin);
  assert.ok(start >= 0, `missing marker: ${begin}`);
  assert.equal(source.split(begin).length, 2, `ambiguous marker: ${begin}`);
  const stop = source.indexOf(end, start);
  assert.ok(stop > start, `missing end marker: ${end}`);
  return source.slice(start, stop);
}
function build(name, sources, body) {
  const file = join(scratch, `${name}.swift`);
  writeFileSync(file, body);
  const binary = join(scratch, name);
  const out = spawnSync('xcrun', ['swiftc', '-parse-as-library', ...sources, file, '-o', binary], {
    encoding: 'utf8',
  });
  assert.equal(out.status, 0, out.stderr);
  return (...args) => spawnSync(binary, args, { encoding: 'utf8' });
}

const scheduleStubs =
  '\nimport Foundation\nstruct List { var isScrollEnabled = false }\nstruct Pinch { let isPinching = false }\nstruct Window { let isKeyWindow = true;let windowScene: Scene? = Scene() }\nstruct Scene { let activationState=Phase.foregroundActive }\nenum Phase { case foregroundActive }\nstruct Day { let date:String }\nstruct ScheduleTimelinePresentation { let days:[Day];let sourceReceipts:[String] }\nenum ScheduleTimelineCalendar { static func dayIndex(_ s:String)->Int? { Int(s) } }\nenum EventKitCalendarSnapshot {\n    static var probes=0\n    static func currentAccess()->String { probes+=1; return "fullAccess" }\n}\n@MainActor final class Host {\n    var list=List(),pinch:Pinch?,window:Window?=Window(),sceneParked=true\n    let isCurrentWindow=true\n    var sourceOwner:String?,publishedSourceOwner:String?,presentation:ScheduleTimelinePresentation?\n    func retirePreparedDays(){presentation=nil}\n    func retireDataSource(){sourceOwner=nil;presentation=nil}\n';
const scheduleMain =
  '\n}\n@main struct Scenario {\n    @MainActor static func main() {\n        let auth=ScheduleTimelineReadAuthority.shared\n        let view=Host()\n        let id=auth.issueOwner()!\n        let pending=auth.begin(owner:id,startDay:10,endDay:15)!\n        let receipt=auth.finish(pending)!\n        view.sourceOwner=id;view.publishedSourceOwner=id\n        view.presentation=ScheduleTimelinePresentation(days:[.init(date:"12")],sourceReceipts:[receipt])\n        auth.park(id)\n        view.resumeIfCurrent()\n        print("same owner, retained presentation", view.presentation != nil, "authorization calls", EventKitCalendarSnapshot.probes)\n        if view.presentation == nil || EventKitCalendarSnapshot.probes != 0 { exit(1) }\n    }\n}\n';
const thumbStubs =
  '\nimport Foundation\nenum Phase { case active, foregroundActive }\nstruct UIApplication { static let shared = UIApplication(); let applicationState = Phase.active; let isProtectedDataAvailable = true }\nstruct Window { let windowScene: Scene? = Scene();let screen = Screen() }\nstruct Scene { let activationState = Phase.foregroundActive }\nstruct Screen { let scale = 1 }\nstruct UIImage { init(data:Data, scale:Int){} }\nfinal class ImageView { enum Mode { case scaleAspectFit, scaleAspectFill };var contentMode=Mode.scaleAspectFill;var isHidden = true;var image:UIImage? }\nstruct Source { let id = "row"; let hash = "digest" }\nfinal class File { func current()->Bool {true};func observeRetirement(_ f:@escaping ()->Void){} }\nenum MedicalDocumentPhotoThumbnail { struct Result { let file = File();let jpeg = Data();let fitsPage=false } }\n@MainActor enum MedicalDocumentThumbnailReadPort {\n    final class Fence { private var active=true;func current()->Bool { active };func retire(){active=false} }\n    struct Input { let sourceID:String; let expectedHash:String;let current:()->Bool;let workerCurrent:()->Bool }\n    enum Outcome { case read(MedicalDocumentPhotoThumbnail.Result), interrupted, failed }\n    static var canAccept=true\n    static var reads=0\n    static var waiting:CheckedContinuation<Outcome,Never>?\n    static func read(_ input:Input) async -> Outcome {\n        reads+=1\n        return await withCheckedContinuation { waiting=$0 }\n    }\n    static func finish(_ value:Outcome) { let next=waiting; waiting=nil;next?.resume(returning:value) }\n}\n@MainActor final class Host {\n    let window:Window? = Window()\n    var allowRead=true, parked=false, attempted=false\n    var displayed:File?, selected:Source? = Source(), demand:MedicalDocumentThumbnailReadPort.Fence?\n    var work:Task<Void,Never>?\n    let view=ImageView()\n    var onPreviewState:(([String:Bool])->Void)?\n    func owns(_ x:Source)->Bool { true }\n    func retire(){ attempted=false;demand=nil };func retireOwner(){}\n    let viewer=Viewer()\n    struct Viewer { func cancelPending() {}; func redrawOnReturn() {} }\n';
const thumbRunner =
  '\n}\n@main struct Probe {\n    @MainActor static func main() async {\n        let mode=CommandLine.arguments[1]\n        let tile=Host(); tile.phaseForHost(true)\n        while MedicalDocumentThumbnailReadPort.waiting==nil { await Task.yield() }\n        let flight=tile.work!\n        if mode != "failed" { tile.phaseForHost(false) }\n        MedicalDocumentThumbnailReadPort.finish(mode=="failed" ? .failed : .read(.init()))\n        if mode=="late" { tile.phaseForHost(true) }\n        await flight.value\n        if mode != "late" { tile.phaseForHost(true) }\n        for _ in 0..<40 { await Task.yield() }\n        let expected=(mode=="failed" ? 1 : 2)\n        print(mode,"reads",MedicalDocumentThumbnailReadPort.reads,"expected",expected)\n        let actual=MedicalDocumentThumbnailReadPort.reads\n        MedicalDocumentThumbnailReadPort.finish(.failed)\n        if actual != expected { exit(1) }\n    }\n}\n';

// An unchanged schedule return keeps the painted owner with 0 permission calls.
const view = read('Navigation/ScheduleTimelineView.swift');
const activity = read('Navigation/ScheduleTimelineViewActivity.swift');
const schedule = build(
  'ScheduleProbe',
  [ios('Navigation/ScheduleTimelineReadAuthority.swift')],
  scheduleStubs +
    member(view, '    func installPendingIfCurrent()', '        if let pending, admits(pending)') +
    '    }\n' +
    member(activity, '    func admits(', '    func nativeSourceChanged()') +
    member(activity, '    func ensureDataSource()', '        // Fabric assigns') +
    '    }\n' +
    member(view, '    func resumeIfCurrent()', '    func retire()') +
    scheduleMain,
)();
assert.equal(schedule.status, 0, schedule.stdout + schedule.stderr);
assert.match(schedule.stdout, /authorization calls 0/);

// A first thumbnail read interrupted by deactivation retries in either order;
// a real file failure stays terminal.
const thumbnail = read('OrotMobile/MedicalDocumentThumbnailView.swift');
const evaluate = thumbnail.slice(
  thumbnail.indexOf('    private func evaluate()'),
  thumbnail.indexOf('    private func openViewer()'),
);
assert.ok(evaluate.startsWith('    private func evaluate()'));
const phase = member(
  thumbnail,
  '    private func presentationPhaseChanged(',
  '    private func observeViewport()',
);
const phaseEntry = '\n    func phaseForHost(_ active: Bool) { presentationPhaseChanged(active) }\n';
const probe = build(
  'ThumbProbe',
  [],
  thumbStubs + phase + phaseEntry + evaluate + '\n' + thumbRunner,
);
for (const [mode, expected] of [
  ['early', 2],
  ['late', 2],
  ['failed', 1],
]) {
  const result = probe(mode);
  assert.equal(result.status, 0, `${mode}: ${result.stdout}${result.stderr}`);
  assert.equal(
    result.stdout.trim(),
    `${mode} reads ${expected} expected ${expected}`,
    result.stderr,
  );
}

// Retained thumbnails survive ordinary Back; true owner or original changes revoke them.
const returnHost = readFileSync(
  'scripts/tests/MedicalDocumentThumbnailReturnHostRegression.swift',
  'utf8',
);
const shipping = [
  '    private typealias Source = MedicalDocumentThumbnailSource\n',
  member(thumbnail, '    @objc var source:', '    @objc var onPreviewState').replace('@objc ', ''),
  member(thumbnail, '    override func didMoveToWindow()', '    deinit {'),
  member(thumbnail, '    private func retireOwner()', '    private func visible()'),
  member(thumbnail, '    private func owns(', '    private func openViewer()'),
  phase,
  phaseEntry,
].join('\n');
const marker = '    // @@ shipping members @@\n';
assert.equal(returnHost.split(marker).length, 2, 'missing shipping member marker');
const sourceReadPort = read('OrotMobile/MedicalDocumentThumbnailReadPort.swift');
const sourceIdentity = member(
  sourceReadPort,
  'struct MedicalDocumentThumbnailSource:',
  '/// Private local read port.',
);
const retainedViewer = read('OrotMobile/MedicalDocumentRetainedViewer.swift');
const viewerLifecycle =
  member(retainedViewer, '    private func commitPaint(', '    func redrawOnReturn()') +
  member(retainedViewer, '    func cancelPending()', '    func retire()');
const viewerLifetime = read('OrotMobile/MedicalDocumentViewerLifetime.swift')
  .replace('@objc(MedicalDocumentViewerLifetime)', '')
  .replace(/@objc\([^\n]+?\) /gu, '');
const viewerPage = read('OrotMobile/MedicalDocumentViewerPage.swift');
const paintBody = member(viewerPage, '    override func draw(', '    private func prepareBitmap(');
assert.ok(paintBody.includes('publish: { admitPaint?() == true }'));
assert.ok(paintBody.indexOf('requested.resolve(') < paintBody.indexOf('context.draw('));
assert.ok(!read('OrotMobile/MedicalDocumentLocalFileController.swift').includes('UITextView'));
const projectionState = member(viewerPage, 'struct MedicalDocumentSettledProjection', '@MainActor');
assert.ok(retainedViewer.includes('modalPresentationStyle = .overFullScreen'));
const viewerRouteProbe =
  `@MainActor final class UIView {
    weak var route: UIView?
    func isDescendant(of view: UIView) -> Bool { route === view }
}
@MainActor final class MedicalDocumentRetainedViewer {
    var routeRoot: UIView?
    var controller: Bool? = true
    var painted = false
    var isOpen: Bool { controller != nil }
    var demand: MedicalDocumentThumbnailReadPort.Fence? = .init()
    func redrawOnReturn() {}
    func retire() {
        demand?.retire()
        demand = nil
        controller = nil
        painted = false
        MedicalDocumentViewerLifetime.detach(self)
    }
    func holdFirstDraw() -> (() -> Void) {
        let fence = demand!
        return { _ = self.commitPaint(fence, owner: 1500, allowed: { true }) }
    }
` +
  viewerLifecycle +
  `
}
@MainActor func verifyViewerRouteRetirement() async {
    let tile = UIView(), route = UIView(), view = MedicalDocumentRetainedViewer()
    view.routeRoot = route
    tile.route = route
    _ = MedicalDocumentViewerLifetime.begin("1500", sourceID: "synthetic", hash: "fixture")
    check("foreign-native-route-admission",
          !MedicalDocumentViewerLifetime.attach(view, owner: 1500, sourceID: "foreign", hash: "fixture"),
          "a matching revision alone does not confer ownership")
    check("armed-native-viewer-shell",
          MedicalDocumentViewerLifetime.attach(view, owner: 1500, sourceID: "synthetic", hash: "fixture"),
          "zero pixels before first appearance")
    let lateAppearance = view.holdFirstDraw()
    view.cancelPending()
    lateAppearance()
    check("lock-after-presentation-submission", view.controller == nil && !view.painted,
          "retired first draw never publishes pixels")
    let settled = MedicalDocumentRetainedViewer()
    settled.routeRoot = route
    check("fresh-native-viewer-attach",
          MedicalDocumentViewerLifetime.attach(settled, owner: 1500, sourceID: "synthetic", hash: "fixture"),
          "new protected attempt under current route")
    settled.holdFirstDraw()()
    settled.tileDetached(tile)
    check("temporary-viewer-window-detach", settled.controller != nil && settled.painted,
          "the same retained hierarchy stays painted")
    _ = MedicalDocumentViewerLifetime.end("1499")
    check("stale-native-route-withdrawal", settled.controller != nil, "an older key cannot retire this viewer")
    _ = MedicalDocumentViewerLifetime.end("1500")
    check("synchronous-logical-route-revoke", !MedicalDocumentViewerLifetime.current(settled, owner: 1500)
          && settled.controller != nil, "main-actor UIKit withdrawal has not been delivered")
    for _ in 0 ..< 100 where settled.controller != nil { await Task.yield() }
    check("true-whole-native-route-withdrawal", settled.controller == nil && !settled.painted
          && tile.isDescendant(of: route),
          "committed route removal withdraws even when the entire old subtree stays intact")
    let shell = MedicalDocumentRetainedViewer()
    _ = MedicalDocumentViewerLifetime.begin("1500", sourceID: "synthetic", hash: "fixture")
    _ = MedicalDocumentViewerLifetime.attach(shell, owner: 1500, sourceID: "synthetic", hash: "fixture")
    let withheldCommit = shell.holdFirstDraw()
    let worker = MedicalDocumentViewerLifetime.workerWitness(shell, owner: 1500)
    check("worker-before-logical-revoke", worker(), "same exact grant")
    _ = MedicalDocumentViewerLifetime.end("1500")
    check("worker-after-logical-revoke", !worker(), "no queued native read after revocation")
    check("still-pending-main-actor-withdraw", shell.controller != nil, "render is waiting with blank shell")
    withheldCommit()
    check("revoked-before-draw-despite-queued-withdraw", !shell.painted && shell.controller == nil,
          "sticky exact revocation wins before first installation")
}
@MainActor func verifyFrozenProjection() {
    var projection = MedicalDocumentSettledProjection<Int, String>()
    var preparations = 0
    var admission = true
    var freshAllowed = true
    func display(_ layout: Int) -> (output: String, refreshed: Bool)? {
        projection.resolve(layout, mayPrepare: { freshAllowed }, prepare: {
            preparations += 1
            return layout == 1 ? "exact old visible range" : "wider visible range"
        }, publish: { admission })
    }
    check("initial-visible-projection", display(1)?.output == "exact old visible range"
          && preparations == 1, "exact initial TXT range")
    freshAllowed = false
    check("locked-relayout-does-not-read-new-text", display(2)?.output == "exact old visible range"
          && preparations == 1, "same bitmap and same accessibility range")
    freshAllowed = true
    admission = false
    check("revoke-during-prepare-retains-only-old-projection", display(2)?.output == "exact old visible range"
          && preparations == 2, "new layout prepared but never published")
    admission = true
    check("unlock-commits-fresh-layout", display(2)?.output == "wider visible range" && preparations == 3,
          "replacement visible range only after fresh authorization")
    projection.clear()
    freshAllowed = false
    check("real-retirement-clears-projection", display(2) == nil && preparations == 3, "no retained bitmap or label")
}
` +
  viewerLifetime +
  projectionState;
const returns = build(
  'ThumbReturnProbe',
  [
    ios('OrotMobile/MedicalDocumentPhotoThumbnail.swift'),
    ios('OrotMobile/MedicalDocumentFileRaster.swift'),
    ios('OrotMobile/MedicalDocumentThumbnailFileHold.swift'),
    'scripts/tests/MedicalDocumentThumbnailReturnHostDoubles.swift',
  ],
  returnHost.replace(marker, shipping + '\n') + sourceIdentity + viewerRouteProbe,
)(scratch);
assert.equal(returns.status, 0, returns.stdout + returns.stderr);
assert.match(returns.stdout, /thumbnail return host failures 0/);
console.log(
  'native return hosts: schedule 0 permission calls; thumbnail 2/2/1; thumbnail return 0 failures',
);
