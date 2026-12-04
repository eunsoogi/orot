import { NativeModules } from 'react-native';
import {
  armColdOverviewSteps,
  beginColdOverviewSpan,
  beginColdOverviewSteps,
  finishColdOverview,
  markColdOverview,
  markColdOverviewStepComparison,
  observeColdOverview,
  observeColdOverviewForTest,
} from '../coldOverviewTrace';

test('cold trace correlates absolute-free relative markers and stops at reveal', async () => {
  const write = jest.fn();
  let now = 900;
  const stop = observeColdOverviewForTest(write, () => now);
  try {
    const finish = beginColdOverviewSpan('ordinary', 'writer');
    now = 925.25;
    finish?.('completed');
    now = 929;
    markColdOverview('recentChanges', 'commit', 'ready');
    finishColdOverview('completed');
    finishColdOverview('discarded');
    await observeColdOverview('nextVisit', 'read', async () => 'private');
    expect(write.mock.calls).toEqual(
      [
        {
          lane: 'ordinary',
          stage: 'writer',
          outcome: 'started',
          attempt: 1,
          elapsedMs: 0,
        },
        {
          lane: 'ordinary',
          stage: 'writer',
          outcome: 'completed',
          attempt: 1,
          elapsedMs: 25.25,
        },
        {
          lane: 'recentChanges',
          stage: 'commit',
          outcome: 'ready',
          attempt: 0,
          elapsedMs: 29,
        },
        {
          lane: 'entry',
          stage: 'reveal',
          outcome: 'completed',
          attempt: 0,
          elapsedMs: 29,
        },
      ].map(receipt => [receipt]),
    );
  } finally {
    stop();
  }
});

test('cold trace never emits result or error payloads or changes work disposition', async () => {
  const write = jest.fn();
  const stop = observeColdOverviewForTest(write, () => 100);
  const failure = new Error('/private/synthetic-secret');
  try {
    await expect(
      observeColdOverview('ordinary', 'read', async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(write).toHaveBeenLastCalledWith({
      lane: 'ordinary',
      stage: 'read',
      outcome: 'failed',
      attempt: 1,
      elapsedMs: 0,
    });
    expect(JSON.stringify(write.mock.calls)).not.toContain('/private');
  } finally {
    stop();
  }
});

test('default startup does not allocate a receipt or call the native sink', async () => {
  const diagnostics = NativeModules.OrotProviderDiagnostics;
  const settings = NativeModules.SettingsManager;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { report };
  NativeModules.SettingsManager = { settings: {} };
  try {
    const work = jest.fn(async (attempt?: number) => attempt);
    await expect(
      observeColdOverview('ordinary', 'read', work),
    ).resolves.toBeUndefined();
    markColdOverview('ordinary', 'publication', 'completed');
    expect(report).not.toHaveBeenCalled();
  } finally {
    NativeModules.SettingsManager = settings;
    NativeModules.OrotProviderDiagnostics = diagnostics;
  }
});

test('only the first Steps plan can report after reveal, once and before background', () => {
  const write = jest.fn();
  const stop = observeColdOverviewForTest(write, () => 100);
  try {
    const firstPlan = {};
    const secondPlan = {};
    const metric = {};
    armColdOverviewSteps(firstPlan);
    armColdOverviewSteps(secondPlan);
    finishColdOverview('completed');

    expect(beginColdOverviewSteps(secondPlan)).toBeUndefined();
    const first = beginColdOverviewSteps(firstPlan);
    expect(first).toBeDefined();
    first?.mark('read', 'started');
    first?.mark('read', 'completed');
    first?.published(metric);
    markColdOverviewStepComparison(metric);
    markColdOverviewStepComparison(metric);
    expect(beginColdOverviewSteps(firstPlan)).toBeUndefined();

    finishColdOverview('discarded');
    first?.mark('read', 'failed');
    first?.published({});
    expect(
      write.mock.calls.map(([event]) => [
        event.stage,
        event.outcome,
        event.attempt,
      ]),
    ).toEqual([
      ['reveal', 'completed', 0],
      ['read', 'started', 1],
      ['read', 'completed', 1],
      ['publication', 'completed', 1],
      ['commit', 'ready', 1],
    ]);
  } finally {
    stop();
  }
});
