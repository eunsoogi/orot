// Temporary benchmark; removed before review. Keeps paths, outcomes and times only.
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { relative } from 'node:path';
const [raw, output, meta] = process.argv.slice(2);
let suites = [];
try {
  suites = JSON.parse(readFileSync(raw, 'utf8')).testResults;
} catch {}
const record = {
  ...JSON.parse(meta),
  cpu: cpus()[0].model,
  cores: cpus().length,
  tests: suites.map((s) => [relative(process.cwd(), s.name), s.status, s.endTime - s.startTime, s.startTime]),
  failures: suites.flatMap((s) =>
    s.status === 'passed'
      ? []
      : [[relative(process.cwd(), s.name), s.assertionResults.filter((a) => a.status === 'failed').map((a) => a.fullName), /Exceeded timeout/.test(s.message)]],
  ),
};
writeFileSync(output, JSON.stringify(record));
const { tests, ...rest } = record;
console.log(JSON.stringify({ ...rest, wall: rest.end - rest.start, suites: tests.length, cpuSeconds: tests.reduce((n, t) => n + t[2], 0) / 1000 }));
