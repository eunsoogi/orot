import { REQUIRED_QUALIFYING_PAIRED_RUNS } from '../mobile-shadow-compare.mjs';

export const BASE = '1'.repeat(40);
export const HEAD = '2'.repeat(40);
export const MERGE = '3'.repeat(40);
export const REPOSITORY = 'eunsoogi/orot';
export const VERSIONS = { node: '22.23.2', jest: '29.7.0', transform: 'abc', collector: '1' };
export const sha = (number) => number.toString(16).padStart(40, '0');
export const testPath = (name) => `apps/mobile/src/__tests__/${name}.test.ts`;
export const sourcePath = (name) => `apps/mobile/src/${name}.ts`;

/** Twenty tests, each executing its own source, so one shard's share holds four of them. */
const LETTERS = ['alpha', 'beta', 'gamma', 'delta', 'eta', 'iota', 'kappa', 'mu', 'nu', 'pi'];
export const NAMES = [...LETTERS, ...LETTERS.map((name) => `${name}Panel`)];
export const TESTS = NAMES.map(testPath).sort();

export function mapFixture(overrides = {}) {
  return {
    schemaVersion: 1,
    commitSha: BASE,
    branch: 'main',
    createdAt: new Date().toISOString(),
    versions: VERSIONS,
    tests: Object.fromEntries(
      NAMES.map((name) => [
        testPath(name),
        { files: { [sourcePath(name)]: [[1, 50]] }, translationKeys: [] },
      ]),
    ),
    ...overrides,
  };
}

export function change(path, status = 'modified', overrides = {}) {
  const hunks = [{ oldStart: 5, oldCount: 1, newStart: 5, newCount: 1 }];
  return { status, oldPath: path, newPath: path, isBinary: false, hunks, ...overrides };
}

export function inputsFixture(overrides = {}) {
  return {
    tests: TESTS,
    fileReaders: [],
    ...overrides,
  };
}

export function pullRequest(overrides = {}) {
  const repo = { full_name: REPOSITORY, fork: false };
  return {
    repository: { full_name: REPOSITORY, default_branch: 'main' },
    pull_request: {
      number: 7,
      head: { sha: HEAD, ref: 'work/topic', repo },
      base: { sha: BASE, ref: 'main', repo },
      ...overrides,
    },
  };
}

const REPORT = 'https://github.com/eunsoogi/orot/issues/4276#issuecomment-1';
export const DIGESTS = { selection: 'a'.repeat(64) };

/** A fabricated record for these tests only. It never leaves the test process. */
export function qualificationRecord(overrides = {}) {
  const rows = () =>
    Array.from({ length: REQUIRED_QUALIFYING_PAIRED_RUNS }, (_, index) => [
      index + 1,
      sha(index + 1),
      0,
    ]);
  const record = {
    schemaVersion: 1,
    report: REPORT,
    collectionSeconds: { main: [20, 20, 20, 20, 20], pullRequest: [15, 15, 15, 15, 15] },
    selection: { source: DIGESTS.selection, comparisons: rows() },
    corrections: [],
    ...overrides,
  };
  return {
    ...record,
    prEvidenceAnchor: {
      selectorVersion: record.selection.source,
      report: record.report,
      startedAt: '2026-01-01T00:00:00Z',
      reviewedThrough: '2026-01-02T00:00:00Z',
      ...overrides.prEvidenceAnchor,
    },
  };
}

export const correction = (miss) => ({ sha: miss.sha, test: miss.test, evidence: REPORT });
