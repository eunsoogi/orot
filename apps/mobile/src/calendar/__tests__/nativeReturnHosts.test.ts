// Runs the shipping Swift resume and first-read paths on a macOS host with
// test doubles for UIKit, EventKit and the file port (adapted from QA's host
// scripts). Skipped where no Swift toolchain exists; Jest cannot load UIKit.
declare const __dirname: string;
declare const process: { platform: string };
const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string): void;
  mkdtempSync(prefix: string): string;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { spawnSync } = require('node:child_process') as {
  spawnSync(
    cmd: string,
    args: string[],
    options?: { encoding: 'utf8' },
  ): { status: number | null; stdout: string; stderr: string };
};

const ios = (path: string) => join(__dirname, '../../../ios', path);
const swift = spawnSync('xcrun', ['--find', 'swiftc'], { encoding: 'utf8' });
const hostTest =
  process.platform === 'darwin' && swift.status === 0 ? test : test.skip;

function member(source: string, begin: string, end: string) {
  const start = source.indexOf(begin);
  return source.slice(start, source.indexOf(end, start));
}
function build(name: string, sources: string[], body: string) {
  const dir = mkdtempSync(join(tmpdir(), 'orot-native-host-'));
  const file = join(dir, name + '.swift');
  writeFileSync(file, body);
  const binary = join(dir, name);
  const out = spawnSync(
    'xcrun',
    ['swiftc', '-parse-as-library', ...sources, file, '-o', binary],
    { encoding: 'utf8' },
  );
  if (out.status !== 0) throw new Error(out.stderr);
  return (...args: string[]) => spawnSync(binary, args, { encoding: 'utf8' });
}

const scheduleStubs =
  '\nimport Foundation\nstruct List { var isScrollEnabled = false }\nstruct Pinch { let isPinching = false }\nstruct Window { let isKeyWindow = true;let windowScene: Scene? = Scene() }\nstruct Scene { let activationState=Phase.foregroundActive }\nenum Phase { case foregroundActive }\nstruct Day { let date:String }\nstruct ScheduleTimelinePresentation { let days:[Day];let sourceReceipts:[String] }\nenum ScheduleTimelineCalendar { static func dayIndex(_ s:String)->Int? { Int(s) } }\nenum EventKitCalendarSnapshot {\n    static var probes=0\n    static func currentAccess()->String { probes+=1; return "fullAccess" }\n}\n@MainActor final class Host {\n    var list=List(),pinch:Pinch?,window:Window?=Window(),sceneParked=true\n    let isCurrentWindow=true\n    var sourceOwner:String?,publishedSourceOwner:String?,presentation:ScheduleTimelinePresentation?\n    func retirePreparedDays(){presentation=nil}\n    func retireDataSource(){sourceOwner=nil;presentation=nil}\n';
const scheduleMain =
  '\n}\n@main struct Scenario {\n    @MainActor static func main() {\n        let auth=ScheduleTimelineReadAuthority.shared\n        let view=Host()\n        let id=auth.issueOwner()!\n        let pending=auth.begin(owner:id,startDay:10,endDay:15)!\n        let receipt=auth.finish(pending)!\n        view.sourceOwner=id;view.publishedSourceOwner=id\n        view.presentation=ScheduleTimelinePresentation(days:[.init(date:"12")],sourceReceipts:[receipt])\n        auth.park(id)\n        view.resumeIfCurrent()\n        print("same owner, retained presentation", view.presentation != nil, "authorization calls", EventKitCalendarSnapshot.probes)\n        if view.presentation == nil || EventKitCalendarSnapshot.probes != 0 { exit(1) }\n    }\n}\n';
const thumbStubs =
  '\nimport Foundation\nenum Phase { case active, foregroundActive }\nstruct UIApplication { static let shared = UIApplication(); let applicationState = Phase.active }\nstruct Window { let windowScene: Scene? = Scene();let screen = Screen() }\nstruct Scene { let activationState = Phase.foregroundActive }\nstruct Screen { let scale = 1 }\nstruct UIImage { init(data:Data, scale:Int){} }\nfinal class ImageView { var isHidden = true;var image:UIImage? }\nstruct Source { let id = "row"; let hash = "digest" }\nfinal class File { func current()->Bool {true};func observeRetirement(_ f:@escaping ()->Void){} }\nenum MedicalDocumentPhotoThumbnail { struct Result { let file = File();let jpeg = Data() } }\n@MainActor enum MedicalDocumentThumbnailReadPort {\n    final class Fence { func current()->Bool { true } }\n    struct Input { let sourceID:String; let expectedHash:String;let current:()->Bool;let workerCurrent:()->Bool }\n    enum Outcome { case read(MedicalDocumentPhotoThumbnail.Result), interrupted, failed }\n    static var canAccept=true\n    static var reads=0\n    static var waiting:CheckedContinuation<Outcome,Never>?\n    static func read(_ input:Input) async -> Outcome {\n        reads+=1\n        return await withCheckedContinuation { waiting=$0 }\n    }\n    static func finish(_ value:Outcome) { let next=waiting; waiting=nil;next?.resume(returning:value) }\n}\n@MainActor final class Host {\n    let window:Window? = Window()\n    var allowRead=true, parked=false, attempted=false\n    var displayed:File?, selected:Source? = Source(), demand:MedicalDocumentThumbnailReadPort.Fence?\n    var work:Task<Void,Never>?\n    let view=ImageView()\n    func owns(_ x:Source)->Bool { true }\n    func retire(){ attempted=false;demand=nil };func retireOwner(){}\n    func phase(_ active:Bool) {\n';
const thumbRunner =
  '\n}\n@main struct Probe {\n    @MainActor static func main() async {\n        let mode=CommandLine.arguments[1]\n        let tile=Host(); tile.phase(true)\n        while MedicalDocumentThumbnailReadPort.waiting==nil { await Task.yield() }\n        let flight=tile.work!\n        tile.phase(false)\n        if mode=="late" { tile.phase(true) }\n        MedicalDocumentThumbnailReadPort.finish(mode=="failed" ? .failed : .interrupted)\n        await flight.value\n        if mode != "late" { tile.phase(true) }\n        for _ in 0..<40 { await Task.yield() }\n        let expected=(mode=="failed" ? 1 : 2)\n        print(mode,"reads",MedicalDocumentThumbnailReadPort.reads,"expected",expected)\n        let actual=MedicalDocumentThumbnailReadPort.reads\n        MedicalDocumentThumbnailReadPort.finish(.failed)\n        if actual != expected { exit(1) }\n    }\n}\n';

hostTest(
  'an unchanged schedule return keeps the painted owner with 0 permission calls',
  () => {
    const view = readFileSync(
      ios('Navigation/ScheduleTimelineView.swift'),
      'utf8',
    );
    const act = readFileSync(
      ios('Navigation/ScheduleTimelineViewActivity.swift'),
      'utf8',
    );
    const body =
      scheduleStubs +
      member(
        view,
        '    func installPendingIfCurrent()',
        '        if let pending, admits(pending)',
      ) +
      '    }\n' +
      member(act, '    func admits(', '    func nativeSourceChanged()') +
      member(act, '    func ensureDataSource()', '        // Fabric assigns') +
      '    }\n' +
      member(view, '    func resumeIfCurrent()', '    func retire()') +
      scheduleMain;
    const run = build(
      'ScheduleProbe',
      [ios('Navigation/ScheduleTimelineReadAuthority.swift')],
      body,
    );
    const result = run();
    expect(result.stdout).toContain('authorization calls 0');
    expect(result.status).toBe(0);
  },
  120_000,
);

hostTest(
  'a first thumbnail read interrupted by deactivation retries in either order',
  () => {
    const view = readFileSync(
      ios('OrotMobile/MedicalDocumentThumbnailView.swift'),
      'utf8',
    );
    const method = view.slice(
      view.indexOf('    private func evaluate()'),
      view.lastIndexOf('\n}'),
    );
    const begin = view.indexOf('            parked = !active');
    const phase = view.slice(
      begin,
      view.indexOf('\n        }\n        subscriptions.append', begin),
    );
    const run = build(
      'ThumbProbe',
      [],
      thumbStubs + phase + '\n    }\n' + method + '\n' + thumbRunner,
    );
    const reads = (mode: string) => run(mode).stdout.trim();
    // Interrupted before or after activation retries (2 reads); a real file
    // failure stays terminal (1 read).
    expect(reads('early')).toBe('early reads 2 expected 2');
    expect(reads('late')).toBe('late reads 2 expected 2');
    expect(reads('failed')).toBe('failed reads 1 expected 1');
  },
  180_000,
);

export {};
