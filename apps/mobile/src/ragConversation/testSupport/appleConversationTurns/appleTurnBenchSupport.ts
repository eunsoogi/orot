import { formatAppleTurnReport } from './appleTurnReportFormat';
import type { BenchPlanSeal } from './appleTurnAnswerPlan';
import { median } from './appleTurnMedian';
import {
  summarize,
  type MachineLoad,
  type MeasuredTurn,
} from './appleTurnReport';
import type { AppleTurnScenario } from './appleTurnScenarios';

const os = require('node:os') as {
  loadavg(): [number, number, number];
  cpus(): { model: string }[];
  totalmem(): number;
  release(): string;
};
const { execFileSync } = require('node:child_process') as {
  execFileSync(
    command: string,
    args: readonly string[],
    options: { encoding: 'utf8' },
  ): string;
};
const fs = require('node:fs') as {
  mkdirSync(path: string, options: { recursive: boolean }): void;
  writeFileSync(path: string, data: string): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
const { env, stdout, version, pid } = require('node:process') as {
  env: Record<string, string | undefined>;
  stdout: { write(text: string): void };
  version: string;
  pid: number;
};

/** The app reads "now" from Date; real time keeps running from a fixed start. */
export function shiftedClock(startAt: number) {
  const RealDate = Date;
  const offset = startAt - RealDate.now();
  class ShiftedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length) super(...(args as [number]));
      else super(RealDate.now() + offset);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = ShiftedDate as DateConstructor;
  return () => {
    globalThis.Date = RealDate;
  };
}

/** Load average and the busiest other processes, by command name only. */
export function machineLoad(): MachineLoad {
  let busiest: MachineLoad['busiest'] = [];
  try {
    busiest = execFileSync('ps', ['-Aceo', 'pid=,pcpu=,comm='], {
      encoding: 'utf8',
    })
      .split('\n')
      .map(line => line.trim().split(/\s+/))
      .filter(parts => parts.length >= 3 && Number(parts[0]) !== pid)
      .map(parts => ({
        command: parts.slice(2).join(' '),
        cpu: Number(parts[1]),
      }))
      .filter(entry => entry.cpu >= 10)
      .sort((a, b) => b.cpu - a.cpu)
      .slice(0, 5);
  } catch {
    busiest = [];
  }
  return { loadAverage: os.loadavg(), busiest };
}

export function writeAppleTurnReport(
  turns: readonly MeasuredTurn[],
  scenarios: readonly AppleTurnScenario[],
  rounds: number,
  directory: string | undefined,
  plan?: BenchPlanSeal,
) {
  const loads = turns.flatMap(turn => [
    turn.loadBefore.loadAverage[0],
    turn.loadAfter.loadAverage[0],
  ]);
  const busy = new Map<string, number>();
  // Multiple workers with the same name still occupy one sample.
  for (const turn of turns)
    for (const sample of [turn.loadBefore, turn.loadAfter])
      for (const command of new Set(sample.busiest.map(entry => entry.command)))
        busy.set(command, (busy.get(command) ?? 0) + 1);
  const packing = turns.map(turn => turn.nativeCounting?.packing);
  const host = {
    'Native packing calls': String(
      packing.reduce((n, p) => n + (p?.calls ?? 0), 0),
    ),
    'Failed packing calls': String(
      packing.reduce((n, p) => n + (p?.failed ?? 0), 0),
    ),
    'Generations verified after timing': String(
      turns.reduce(
        (n, t) => n + (t.nativeCounting?.verifiedGenerations ?? 0),
        0,
      ),
    ),
    Machine: `${os.cpus()[0]?.model ?? 'unknown CPU'} x${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GiB`,
    'Darwin release': os.release(),
    Node: version,
    Commit: env.OROT_APPLE_TURN_COMMIT ?? 'unknown',
    'Measured at': new Date().toISOString(),
  };
  const summaries = summarize(
    turns,
    Object.fromEntries(
      scenarios.map(scenario => [scenario.id, scenario.title]),
    ),
  );
  const tenths = median(loads.map(value => Math.round(value * 10))) ?? 0;
  const context = {
    host,
    rounds,
    load: {
      min: Math.min(...loads),
      median: tenths / 10,
      max: Math.max(...loads),
    },
    busiest: [...busy]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(
        ([command, seen]) => `${command} (${seen}/${turns.length * 2} samples)`,
      ),
  };
  const table = formatAppleTurnReport(summaries, context);
  stdout.write(`\n${table}\n`);
  if (!directory) return;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    join(directory, 'apple-conversation-turns.md'),
    table + '\n',
  );
  fs.writeFileSync(
    join(directory, 'apple-conversation-turns.json'),
    JSON.stringify(
      {
        host,
        context,
        summaries,
        turns,
        ...(plan ? { plan, sourceRevision: host.Commit } : {}),
      },
      null,
      1,
    ),
  );
}
