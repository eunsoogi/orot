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
import { homedir, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readStages } from './ios-job-stages.mjs';
import { readTestTimes, summarizeStages } from './ios-stage-report.mjs';
import { logTail } from './ios-progress-log.mjs';

const sampleIntervalMs = 20_000;
const commandTimeoutMs = 5_000;
/** `ps` is the most expensive reading, so it joins only every third sample. */
const processSampleEvery = 3;
const listedProcesses = 12;
const simulatorStates = { 1: 'shutdown', 2: 'booting', 3: 'booted', 4: 'shutting-down' };
const devices = join(homedir(), 'Library/Developer/CoreSimulator/Devices');

const samplesPath = (directory) => join(directory, 'progress-samples.jsonl');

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

export function parseMemory(vmStat) {
  if (!vmStat) return null;
  const pageSize = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]);
  const megabytes = (name) => {
    const pages = Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(vmStat)?.[1]);
    return Math.round((pages * pageSize) / 2 ** 20);
  };
  return {
    freeMb: megabytes('Pages free'),
    wiredMb: megabytes('Pages wired down'),
    compressorMb: megabytes('Pages occupied by compressor'),
  };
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

async function readSimulator(directory, root, read) {
  const device = ownedDevice(directory, root);
  if (!device) return 'not-created';
  const plist = join(device, 'device.plist');
  const { output } = await read('plutil', ['-extract', 'state', 'raw', plist]);
  return simulatorStates[output?.trim()] ?? 'unknown';
}

/** One bounded reading. A failed part becomes null and never ends the observation. */
export async function sampleProgress(
  directory,
  index,
  lateMs,
  { read = readCommand, root = devices } = {},
) {
  const started = performance.now();
  const at = new Date().toISOString();
  const skipped = { output: null, elapsedMs: 0 };
  const [memory, swap, processes, simulator] = await Promise.all([
    read('vm_stat', []),
    read('sysctl', ['-n', 'vm.swapusage', 'kern.memorystatus_vm_pressure_level']),
    index % processSampleEvery === 0 ? read('ps', ['-Aceo', 'pcpu,rss,comm']) : skipped,
    readSimulator(directory, root, read).catch(() => 'unknown'),
  ]);
  const disk = statfsSync(directory);
  const sample = {
    index,
    at,
    // A late timer on an idle recorder shows that the host itself could not schedule work.
    lateMs,
    load: loadavg().map((value) => Math.round(value * 100) / 100),
    memory: parseMemory(memory.output),
    swapUsedMb: Number(/used = ([\d.]+)M/.exec(swap.output ?? '')?.[1] ?? Number.NaN),
    memoryPressure: Number(swap.output?.trim().split('\n').at(-1) ?? Number.NaN),
    diskFreeMb: Math.round((disk.bavail * disk.bsize) / 2 ** 20),
    simulator,
    processes: parseProcesses(processes.output),
    cost: {
      elapsedMs: Math.round(performance.now() - started),
      vmStatMs: memory.elapsedMs,
      sysctlMs: swap.elapsedMs,
      psMs: processes.elapsedMs,
      recorderCpuMs: Math.round((process.cpuUsage().user + process.cpuUsage().system) / 1000),
    },
  };
  appendFileSync(samplesPath(directory), JSON.stringify(sample) + '\n');
  return sample;
}

/** Copy only small text. Result bundles, screenshots and app data stay out of a progress upload. */
export function writeCheckpoint(directory, name, now = Date.now(), root = devices) {
  const target = join(directory, 'progress', name);
  mkdirSync(target, { recursive: true });
  const logs = readdirSync(directory).filter((file) => file.endsWith('.log'));
  const texts = logs.map((file) => [file, readFileSync(join(directory, file), 'utf8')]);
  for (const [file, text] of texts) writeFileSync(join(target, file + '.tail.txt'), logTail(text));
  const stages = join(directory, 'stages.jsonl');
  for (const path of [stages, samplesPath(directory)])
    if (existsSync(path)) copyFileSync(path, join(target, path.split('/').at(-1)));
  const device = ownedDevice(directory, root);
  const timeline = {
    writtenAt: new Date(now).toISOString(),
    stages: summarizeStages(readStages(stages), now),
    installs: device ? readInstalls(device) : [],
    tests: texts.flatMap(([, text]) => readTestTimes(text)),
    testStarts: texts.flatMap(([, text]) =>
      [...text.matchAll(/Start Test at ([\d-]+ [\d:.]+)/g)].map((match) => match[1]),
    ),
  };
  writeFileSync(join(target, 'timeline.json'), JSON.stringify(timeline, null, 2) + '\n');
  return target;
}

/** Sample until the checkpoint is due. A job that ends earlier cancels this background step. */
export async function recordUntil(
  directory,
  name,
  seconds,
  { env = process.env, intervalMs = sampleIntervalMs, sample = sampleProgress } = {},
) {
  const jobStart = Number(env.OROT_JOB_STARTED_AT_MS);
  if (!Number.isInteger(jobStart) || jobStart <= 0)
    throw new Error('Progress evidence requires the job start time from host bootstrap');
  mkdirSync(directory, { recursive: true });
  const due = jobStart + seconds * 1000;
  let index = readStages(samplesPath(directory)).length;
  let next = Date.now();
  for (;;) {
    const now = Date.now();
    if (now >= due) return writeCheckpoint(directory, name, now);
    if (now >= next) {
      await sample(directory, index++, now - next);
      next = Math.max(next + intervalMs, Date.now());
    }
    await delay(Math.max(0, Math.min(next, due) - Date.now()));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, name, seconds, ...extra] = process.argv.slice(2);
  if (!/^[a-z0-9-]+$/.test(name) || !/^[1-9]\d*$/.test(seconds) || extra.length)
    throw new Error('Usage: ios-progress.mjs <evidence-directory> <checkpoint-name> <job-seconds>');
  await recordUntil(resolve(directory), name, Number(seconds));
}
