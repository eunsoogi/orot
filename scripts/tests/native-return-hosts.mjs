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
  '\nimport Foundation\nenum Phase { case active, foregroundActive }\nstruct UIApplication { static let shared = UIApplication(); let applicationState = Phase.active }\nstruct Window { let windowScene: Scene? = Scene();let screen = Screen() }\nstruct Scene { let activationState = Phase.foregroundActive }\nstruct Screen { let scale = 1 }\nstruct UIImage { init(data:Data, scale:Int){} }\nfinal class ImageView { var isHidden = true;var image:UIImage? }\nstruct Source { let id = "row"; let hash = "digest" }\nfinal class File { func current()->Bool {true};func observeRetirement(_ f:@escaping ()->Void){} }\nenum MedicalDocumentPhotoThumbnail { struct Result { let file = File();let jpeg = Data() } }\n@MainActor enum MedicalDocumentThumbnailReadPort {\n    final class Fence { func current()->Bool { true } }\n    struct Input { let sourceID:String; let expectedHash:String;let current:()->Bool;let workerCurrent:()->Bool }\n    enum Outcome { case read(MedicalDocumentPhotoThumbnail.Result), interrupted, failed }\n    static var canAccept=true\n    static var reads=0\n    static var waiting:CheckedContinuation<Outcome,Never>?\n    static func read(_ input:Input) async -> Outcome {\n        reads+=1\n        return await withCheckedContinuation { waiting=$0 }\n    }\n    static func finish(_ value:Outcome) { let next=waiting; waiting=nil;next?.resume(returning:value) }\n}\n@MainActor final class Host {\n    let window:Window? = Window()\n    var allowRead=true, parked=false, attempted=false\n    var displayed:File?, selected:Source? = Source(), demand:MedicalDocumentThumbnailReadPort.Fence?\n    var work:Task<Void,Never>?\n    let view=ImageView()\n    func owns(_ x:Source)->Bool { true }\n    func retire(){ attempted=false;demand=nil };func retireOwner(){}\n    func phase(_ active:Bool) {\n';
const thumbRunner =
  '\n}\n@main struct Probe {\n    @MainActor static func main() async {\n        let mode=CommandLine.arguments[1]\n        let tile=Host(); tile.phase(true)\n        while MedicalDocumentThumbnailReadPort.waiting==nil { await Task.yield() }\n        let flight=tile.work!\n        tile.phase(false)\n        if mode=="late" { tile.phase(true) }\n        MedicalDocumentThumbnailReadPort.finish(mode=="failed" ? .failed : .interrupted)\n        await flight.value\n        if mode != "late" { tile.phase(true) }\n        for _ in 0..<40 { await Task.yield() }\n        let expected=(mode=="failed" ? 1 : 2)\n        print(mode,"reads",MedicalDocumentThumbnailReadPort.reads,"expected",expected)\n        let actual=MedicalDocumentThumbnailReadPort.reads\n        MedicalDocumentThumbnailReadPort.finish(.failed)\n        if actual != expected { exit(1) }\n    }\n}\n';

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
  thumbnail.lastIndexOf('\n}'),
);
assert.ok(evaluate.startsWith('    private func evaluate()'));
const phaseStart = thumbnail.indexOf('            parked = !active');
assert.ok(phaseStart >= 0);
const phase = thumbnail.slice(
  phaseStart,
  thumbnail.indexOf('\n        }\n        subscriptions.append', phaseStart),
);
const probe = build(
  'ThumbProbe',
  [],
  thumbStubs + phase + '\n    }\n' + evaluate + '\n' + thumbRunner,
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

// Navigation Back detaches and reattaches the same thumbnail view. It keeps a
// shown synthetic JPG/HEIC image without a reread, while a changed or deleted
// original, an owner switch and another window still retire it.
const returnHost = readFileSync(
  'scripts/tests/MedicalDocumentThumbnailReturnHostRegression.swift',
  'utf8',
);
const shipping = [
  member(thumbnail, '    private struct Source: Equatable {', '    @objc var source:'),
  member(thumbnail, '    @objc var source:', '    @objc var allowRead').replace('@objc ', ''),
  member(thumbnail, '    override func didMoveToWindow()', '    deinit {'),
  member(thumbnail, '    private func retireOwner()', '    private func visible()'),
  thumbnail.slice(thumbnail.indexOf('    private func owns('), thumbnail.lastIndexOf('\n}')),
].join('\n');
const marker = '    // @@ shipping members @@\n';
assert.equal(returnHost.split(marker).length, 2, 'missing shipping member marker');
const returns = build(
  'ThumbReturnProbe',
  [
    ios('OrotMobile/MedicalDocumentPhotoThumbnail.swift'),
    ios('OrotMobile/MedicalDocumentThumbnailFileHold.swift'),
    'scripts/tests/MedicalDocumentThumbnailReturnHostDoubles.swift',
  ],
  returnHost.replace(marker, shipping + '\n'),
)(scratch);
assert.equal(returns.status, 0, returns.stdout + returns.stderr);
assert.match(returns.stdout, /thumbnail return host failures 0/);
console.log(
  'native return hosts: schedule 0 permission calls; thumbnail 2/2/1; thumbnail return 0 failures',
);
