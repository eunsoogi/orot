import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as proof from '../ios-compile-proof.mjs';

export const commit = 'a'.repeat(40);
export const now = Date.now();
export const repo = { full_name: 'eunsoogi/orot', fork: false };
export const ok = { status: 'completed', conclusion: 'success' };
export const iso = (ms) => new Date(now + ms).toISOString();
export const steps = [
  'Compile the app target without signing',
  'Verified ' + proof.TOOLCHAIN_ID,
].map((name) => ({ ...ok, name }));

const baseMeta = { run_id: 12, run_attempt: 1, head_sha: commit };

export const makeRun = (o = {}) => ({
  ...ok,
  id: 12,
  run_number: 12,
  run_attempt: 1,
  workflow_id: 454396073,
  path: '.github/workflows/ios-compile.yml',
  head_sha: commit,
  head_branch: 'main',
  event: 'push',
  created_at: iso(-600000),
  run_started_at: iso(-600000),
  updated_at: iso(-10000),
  repository: repo,
  head_repository: repo,
  ...o,
});

export const buildJob = (o = {}) => ({
  ...ok,
  ...baseMeta,
  name: 'Compile OrotMobile for iOS',
  runner_id: 3,
  labels: ['xcode-27'],
  steps,
  ...o,
});

export const gateJob = (o = {}) => ({ ...ok, ...baseMeta, name: 'iOS app compile', ...o });

export const miss = (reason) => ({ reuse: false, reason });

export const sameKey = { compute: () => 'same' };

// Build a fake Actions API reader for matchHistory tests while recording queried endpoints.
export const makeHistoryRead = (runs, skippedIds = new Set()) => {
  const queried = [];
  const byId = new Map(runs.map((r) => [r.id, r]));
  const read = async (p) => {
    queried.push(p);
    const run = byId.get(Number(p.split('/')[1]));
    if (!p.includes('/jobs')) return run;
    const conclusion = skippedIds.has(run.id) ? 'skipped' : 'success';
    return {
      jobs: [
        buildJob({ run_id: run.id, head_sha: run.head_sha, conclusion }),
        gateJob({ run_id: run.id, head_sha: run.head_sha }),
      ],
      total_count: 2,
    };
  };
  return { queried, read };
};

// Create an isolated Git repository with all core iOS compile anchors for fingerprint tests.
export function createRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'ios-proof-repo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
  const put = (files) => {
    for (const [p, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), text);
    }
    git('add', '.');
    git('commit', '-qm', 'update');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'user.name', 'CI');
  // Background maintenance after a commit would race with removing the directory.
  git('config', 'maintenance.auto', 'false');
  const pbx =
    'isa = XCLocalSwiftPackageReference;\nrelativePath = "../../../packages/provider-openai";\n' +
    'inputPaths = (\n\t"$(SRCROOT)/../../../scripts/phase/run.sh",\n);\n';
  const initial = put({
    'apps/mobile/ios/OrotMobile.xcodeproj/project.pbxproj': pbx,
    'apps/mobile/ios/Podfile.lock': 'PODS: []\n',
    'apps/mobile/ios/OrotMobile/Preview.swift': 'func render() -> Int { 1 }\n',
    'apps/mobile/package.json': JSON.stringify({ codegenConfig: { jsSrcsDir: 'src/calendar' } }),
    'apps/mobile/src/calendar/NativeWidget.ts': 'export const spec = 1;\n',
    'apps/mobile/src/ui/Screen.tsx': 'export const screen = 1;\n',
    'packages/provider-openai/Sources/OpenAIProvider/Types.swift': 'struct S {}\n',
    'scripts/phase/run.sh': 'exec node "$root/scripts/phase/entry.mjs"\n',
    'scripts/phase/entry.mjs': "import { x } from '../../apps/mobile/src/shared/dep.ts';\n",
    'apps/mobile/src/shared/dep.ts': 'export const x = 1;\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    'scripts/ci/compile-ios-app.sh': '#!/usr/bin/env bash\n',
    '.github/workflows/ios-compile.yml': 'name: iOS Compile\n',
    'docs/notes.md': 'initial\n',
  });
  return { root, put, initial };
}
