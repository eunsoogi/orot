// Name what a hosted Mac is busy with. A stalled Mac took up to minutes to start `ps`, so the lists of exactly
// those minutes were missing. One reader starts before the Simulator boot and stays, so nothing has to be
// launched later. It writes process names and CPU time only: no arguments, paths, users or environment.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jobLimitSeconds } from './ios-job-stages.mjs';

const sampleSeconds = 20;
/** Enough to name every busy process, while a whole job stays far below one megabyte. */
const listedProcesses = 40;
const finishedPollMs = 1_000;
/**
 * Logging mode prints one list per interval until it is stopped. `command` is the short executable name
 * (macOS cuts it at 16 characters), `-F` and `-R` leave out the costly memory maps.
 */
const topArguments = ['-l', '0', '-s', String(sampleSeconds), '-F', '-R'];
const topColumns = ['-stats', 'pid,time,command'];

export const processCpuPath = (directory) => join(directory, 'process-cpu.jsonl');
/** `ios-progress.mjs finish` creates this file, which ends every recorder of the job. */
export const finishedPath = (directory) => join(directory, 'progress-finished');

const rounded = (value) => Math.round(value * 100) / 100;
/** `top` prints MM:SS.hh, and HH:MM:SS from one hour on. */
const cpuSeconds = (text) => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

/**
 * Turn the output of `top` into one record per list. Process numbers are used only to compare a process
 * with itself, because several processes share a name and a sum would drop when one of them ends.
 */
export function processCpuRecorder(write, now = Date.now) {
  let rest = '';
  let list = null;
  let previous = null;
  const finishList = () => {
    if (!list?.rows.size) return;
    const at = now();
    const names = new Map();
    for (const [pid, { name, seconds }] of list.rows) {
      const before = previous?.rows.get(pid);
      const same = before?.name === name && before.seconds <= seconds;
      const total = names.get(name) ?? { name, cpuSeconds: 0, addedSeconds: 0 };
      total.cpuSeconds += seconds;
      total.addedSeconds += same ? seconds - before.seconds : seconds;
      names.set(name, total);
    }
    const busy = [...names.values()]
      .map((item) => ({
        name: item.name,
        cpuSeconds: rounded(item.cpuSeconds),
        addedSeconds: rounded(item.addedSeconds),
      }))
      .filter((item) => item.addedSeconds > 0)
      .sort((left, right) => right.addedSeconds - left.addedSeconds);
    write({
      at: new Date(at).toISOString(),
      // The first list has nothing to compare with, so its added time is everything since each process began.
      intervalSeconds: previous ? rounded((at - previous.at) / 1000) : null,
      addedCpuSeconds: rounded(busy.reduce((sum, item) => sum + item.addedSeconds, 0)),
      processes: busy.slice(0, listedProcesses),
    });
    previous = { at, rows: list.rows };
    list = null;
  };
  return (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      const header = /^Processes:\s+(\d+) total/.exec(line);
      if (header) {
        // A list that lost a process while it was printed is still complete enough to keep.
        finishList();
        list = { expected: Number(header[1]), rows: new Map() };
        continue;
      }
      const row = /^(\d+)\S?\s+((?:\d+:)+\d+(?:\.\d+)?)\s+(.+?)\s*$/.exec(line);
      if (!row || !list) continue;
      list.rows.set(row[1], { name: row[3], seconds: cpuSeconds(row[2]) });
      // Do not wait for the next list: the job may end first.
      if (list.rows.size === list.expected) finishList();
    }
  };
}

/** Read the record while it grows. A line that is not written completely yet is left out. */
export function readProcessCpu(directory) {
  const path = processCpuPath(directory);
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .slice(0, -1)
    .map((line) => JSON.parse(line));
}

/** Add up the CPU time that each name used in the lists after `since`, the busiest first. */
export function busiestProcesses(records, since, count = 12) {
  const totals = new Map();
  for (const { at, intervalSeconds, processes = [] } of records) {
    if (intervalSeconds === null || Date.parse(at) <= since) continue;
    for (const { name, addedSeconds } of processes)
      totals.set(name, (totals.get(name) ?? 0) + addedSeconds);
  }
  return [...totals]
    .map(([name, seconds]) => ({ name, addedSeconds: rounded(seconds) }))
    .sort((left, right) => right.addedSeconds - left.addedSeconds)
    .slice(0, count);
}

/** Read until the job finishes. The job limit is the backstop when nothing ends the recorders. */
export async function readProcesses(directory, { limitMs = jobLimitSeconds * 1000 } = {}) {
  const append = (entry) => appendFileSync(processCpuPath(directory), JSON.stringify(entry) + '\n');
  const top = spawn('top', [...topArguments, ...topColumns], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const until = Date.now() + limitMs;
  let ending = false;
  const poll = setInterval(() => {
    if (!existsSync(finishedPath(directory)) && Date.now() < until) return;
    ending = true;
    top.kill('SIGKILL');
  }, finishedPollMs);
  top.stdout.setEncoding('utf8').on('data', processCpuRecorder(append));
  await new Promise((accept) => {
    top.once('error', accept);
    top.once('exit', accept);
  });
  clearInterval(poll);
  // Without this line a reader that failed would look like a Mac without busy processes.
  if (!ending)
    append({ at: new Date().toISOString(), ended: 'top stopped before the job finished' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, directory, ...extra] = process.argv.slice(2);
  if (!directory || extra.length || !['start', 'read'].includes(command))
    throw new Error('Usage: ios-process-reader.mjs <start|read> <evidence-directory>');
  const evidence = resolve(directory);
  mkdirSync(evidence, { recursive: true });
  if (command === 'read') await readProcesses(evidence);
  // The reader outlives its workflow step. It holds no stream of that step, so the step can end.
  else
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'read', evidence], {
      detached: true,
      stdio: 'ignore',
    }).unref();
}
