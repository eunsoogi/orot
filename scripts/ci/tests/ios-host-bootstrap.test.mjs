import assert from 'node:assert/strict';
import test from 'node:test';
import { suppressHostedSpotlight } from '../suppress-hosted-spotlight.mjs';

function runnerLabels(job) {
  const value = job['runs-on'];
  const raw = value?.labels ?? value;
  const labels = Array.isArray(raw) ? raw : [raw];
  return labels.flatMap((label) => {
    const matrix = /^\$\{\{\s*matrix\.(\w+)\s*\}\}$/.exec(label ?? '');
    if (!matrix) {
      assert.ok(!String(label).includes('${{'), 'Unclassified runner expression');
      return [label];
    }
    const definition = job.strategy?.matrix;
    const axis = definition?.[matrix[1]];
    const included =
      definition?.include?.flatMap((entry) =>
        entry[matrix[1]] === undefined ? [] : [entry[matrix[1]]],
      ) ?? [];
    assert.ok(
      (axis === undefined || Array.isArray(axis)) && (axis?.length || included.length),
      'Runner matrix must expose all runner labels',
    );
    return [...(axis ?? []), ...included].flat();
  });
}

test('matrix runner classification includes every macOS branch and rejects hidden expressions', () => {
  assert.deepEqual(
    runnerLabels({
      'runs-on': '${{ matrix.os }}',
      strategy: { matrix: { os: ['ubuntu-24.04', 'macos-15'] } },
    }),
    ['ubuntu-24.04', 'macos-15'],
  );
  assert.deepEqual(
    runnerLabels({
      'runs-on': { labels: '${{ matrix.runner }}' },
      strategy: {
        matrix: { include: [{ runner: 'ubuntu-24.04' }, { runner: ['self-hosted', 'macOS'] }] },
      },
    }),
    ['ubuntu-24.04', 'self-hosted', 'macOS'],
  );
  assert.throws(() => runnerLabels({ 'runs-on': '${{ inputs.runner }}' }));
});

test('an ephemeral Mac with failed Spotlight readback cannot report a successful bootstrap', () => {
  const env = {
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    RUNNER_OS: 'macOS',
    RUNNER_ENVIRONMENT: 'github-hosted',
  };
  const events = [];
  assert.throws(
    () =>
      suppressHostedSpotlight({
        env,
        platform: 'darwin',
        report: (event) => events.push(event),
        execute: () => ({ status: 1, stdout: '', stderr: 'operation failed' }),
      }),
    /Spotlight/,
  );
  assert.equal(events.at(-1).outcome, 'attempted-unverified');
});
