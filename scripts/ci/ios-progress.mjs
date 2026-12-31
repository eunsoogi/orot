// Record a hosted Simulator job while it runs and prepare small uploads before the host can stall.
// This only observes: it reads files and host counters, and never contacts CoreSimulator or the test.
import { execFile } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statfsSync,
  writeFileSync,
} from 'node:fs';
import { freemem, homedir, loadavg } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readStages } from './ios-job-stages.mjs';
import { readTestTimes, summarizeStages } from './ios-stage-report.mjs';
import { logTail } from './ios-progress-log.mjs';
import {
  busiestProcesses,
  finishedPath,
  processCpuPath,
  readProcessCpu,
} from './ios-process-reader.mjs';

const sampleIntervalMs = 20_000;
const commandTimeoutMs = 5_000;
/** `ps` is the most expensive reading, so it joins only every third sample. */
const processSampleEvery = 3;
const listedProcesses = 12;
const devices = join(homedir(), 'Library/Developer/CoreSimulator/Devices');

const stagesPath = (directory) => join(directory, 'stages.jsonl');
/** The second of two groups in one job keeps its logs and stages here. */
const nextGroup = 'next';
const samplesPath = (directory) => join(directory, 'progress-samples.jsonl');
/** The job waits for the recorder at its end, so a finished job must be noticed quickly. */
const finishedPollMs = 1_000;

/** Return within the limit even when a stalled host cannot reap the killed command. */
export function readCommand(program, args, timeoutMs = commandTimeoutMs) {
  const started = performance.now();
  return new Promise((accept) => {
    const finish = (output) => {
      clearTimeout(timer);
      accept({ output, elapsedMs: Math.round(performance.now() - started) });
    };
    const child = execFile(program, args, { encoding: 'utf8' }, (error, stdout) =>
      finish(error ? null : stdout),
    );
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
      finish(null);
    }, timeoutMs);
  });
}

/** Keep executable names and usage only. `ps -c` prints no arguments and no path. */
export function parseProcesses(output) {
  if (!output) return null;
  const rows = output.split('\n').flatMap((line) => {
    const match = /^\s*([\d.]+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!match) return [];
    return [{ name: match[3], cpu: Number(match[1]), rssMb: Math.round(match[2] / 1024) }];
  });
  const top = (key) => rows.toSorted((a, b) => b[key] - a[key]).slice(0, listedProcesses);
  return { count: rows.length, byCpu: top('cpu'), byMemory: top('rssMb') };
}

/** The device's own installer log has the start and end of each install, without asking `simctl`. */
export function readInstalls(device) {
  const path = join(device, 'data/Library/Logs/MobileInstallation/mobile_installation.log.0');
  if (!existsSync(path)) return [];
  const pattern =
    /^(\w{3} \w{3} +\d+ [\d:]+ \d{4}) .*?(?:Installing <MIInstallableBundle ID=([\w.-]+)|Install (successful|failed)\w* for \(Developer:([\w.-]+)\))/gm;
  return [...readFileSync(path, 'utf8').matchAll(pattern)].map(([, at, starting, end, app]) => ({
    app: starting ?? app,
    event: starting ? 'started' : end,
    at,
  }));
}

function ownedDevice(directory, root) {
  const owner = join(directory, 'simulator-owner.json');
  if (!existsSync(owner)) return null;
  const { udid } = JSON.parse(readFileSync(owner, 'utf8'));
  return /^[a-f0-9-]{36}$/i.test(udid) ? join(root, udid) : null;
}

/** One bounded reading. A failed process list becomes null and never ends the observation. */
export async function sampleProgress(directory, index, lateMs, { read = readCommand } = {}) {
  const at = new Date().toISOString();
  const processes =
    index % processSampleEvery === 0
      ? await read('ps', ['-Aceo', 'pcpu,rss,comm'])
      : { output: null, elapsedMs: null };
  const disk = statfsSync(directory);
  const sample = {
    index,
    at,
    // A late timer on an idle recorder shows that the host itself could not schedule work.
    lateMs,
    load: loadavg().map((value) => Math.round(value * 100) / 100),
    freeMemoryMb: Math.round(freemem() / 2 ** 20),
    diskFreeMb: Math.round((disk.bavail * disk.bsize) / 2 ** 20),
    processes: parseProcesses(processes.output),
    cost: {
      psMs: processes.elapsedMs,
      recorderCpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000),
    },
  };
  appendFileSync(samplesPath(directory), JSON.stringify(sample) + '\n');
  return sample;
}

/** Memory and swap samples of the boot and of each test, without opening large result bundles. */
function resourceFiles(directory, prefix = '') {
  return readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = join(prefix, entry.name);
    if (entry.isDirectory())
      return /\.xcresult$|^(?:progress|product-artifact|attachments)$/.test(entry.name)
        ? []
        : resourceFiles(directory, path);
    return entry.name.endsWith('.resources.jsonl') ? [path] : [];
  });
}

/** When a stage began, or null while it has not. */
const stageStart = (directory, name) =>
  readStages(stagesPath(directory)).find(({ stage }) => stage === name)?.startedAt ?? null;

/** Copy only small text. Result bundles and app data stay out of a progress upload. */
export function writeCheckpoint(directory, name, now = Date.now(), root = devices) {
  const target = join(directory, 'progress', name);
  mkdirSync(target, { recursive: true });
  const next = join(directory, nextGroup);
  const logs = [directory, ...(existsSync(next) ? [next] : [])].flatMap((path) =>
    readdirSync(path)
      .filter((file) => file.endsWith('.log'))
      .map((file) => join(path, file)),
  );
  const texts = logs.map((path) => [
    relative(directory, path).replace('/', '--'),
    readFileSync(path, 'utf8'),
  ]);
  for (const [file, text] of texts) writeFileSync(join(target, file + '.tail.txt'), logTail(text));
  const stages = stagesPath(directory);
  for (const path of [stages, samplesPath(directory), processCpuPath(directory)])
    if (existsSync(path)) copyFileSync(path, join(target, path.split('/').at(-1)));
  for (const path of resourceFiles(directory))
    copyFileSync(join(directory, path), join(target, path.replaceAll('/', '--')));
  const device = ownedDevice(directory, root);
  const preparation = stageStart(directory, 'app-preparation');
  const timeline = {
    writtenAt: new Date(now).toISOString(),
    stages: summarizeStages([...readStages(stages), ...readStages(stagesPath(next))], now),
    // The answer to "what kept this Mac busy", without reading the whole record.
    busiestSincePreparation:
      preparation === null ? null : busiestProcesses(readProcessCpu(directory), preparation),
    installs: device ? readInstalls(device) : [],
    tests: texts.flatMap(([, text]) => readTestTimes(text)),
    testStarts: texts.flatMap(([, text]) =>
      [...text.matchAll(/Start Test at ([\d-]+ [\d:.]+)/g)].map((match) => match[1]),
    ),
  };
  writeFileSync(join(target, 'timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
  return target;
}

/**
 * Sample until the checkpoint is due and return its directory, or null once the job has finished.
 * With `after`, the checkpoint belongs to a stage: it is due that many seconds after the stage began, and it is
 * left to a later step when that is not before `seconds`, so that the checkpoints of the job stay on time.
 * The recorder ends by itself, because GitHub does not document what stopping a background step does to a job.
 */
export async function recordUntil(
  directory,
  name,
  seconds,
  { env = process.env, intervalMs = sampleIntervalMs, sample = sampleProgress, after } = {},
) {
  const jobStart = Number(env.OROT_JOB_STARTED_AT_MS);
  if (!Number.isInteger(jobStart) || jobStart <= 0)
    throw new Error('Progress evidence requires the job start time from host bootstrap');
  mkdirSync(directory, { recursive: true });
  const end = jobStart + seconds * 1000;
  let index = readStages(samplesPath(directory)).length;
  let next = Date.now();
  for (;;) {
    if (existsSync(finishedPath(directory))) return null;
    const now = Date.now();
    const began = after ? stageStart(directory, after.stage) : null;
    const due = began === null ? end : began + after.seconds * 1000;
    if (after && (due > end || (began === null && now >= end))) return null;
    if (now >= due) return writeCheckpoint(directory, name, now);
    if (now >= next) {
      await sample(directory, index++, now - next);
      next = Math.max(next + intervalMs, Date.now());
    }
    await delay(Math.min(finishedPollMs, Math.max(0, Math.min(next, due) - Date.now())));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, directory, name, seconds, ...extra] = process.argv.slice(2);
  if (command === 'finish' && directory && !name) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(finishedPath(directory), '');
  } else if (
    command === 'record' &&
    /^[a-z0-9-]+$/.test(name) &&
    /^[1-9]\d*$/.test(seconds) &&
    (!extra.length || (extra.length === 2 && /^[1-9]\d*$/.test(extra[1])))
  ) {
    const [stage, offset] = extra;
    const after = stage && { stage, seconds: Number(offset) };
    const written = await recordUntil(resolve(directory), name, Number(seconds), { after });
    if (written && process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, 'written=true\n');
  } else
    throw new Error(
      'Usage: ios-progress.mjs <record <directory> <checkpoint> <job-seconds> [<stage> <stage-seconds>]|finish <directory>>',
    );
}
