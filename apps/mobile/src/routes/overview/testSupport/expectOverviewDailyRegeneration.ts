import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import {
  readDailyOverviewEligibility,
  type DailyRecordPresence,
} from '../../../aiFeatures/integration/dailyReportOverviewEligibility';
import type { DailyReportIdentity } from '@orot/domain';
import { reportObservation } from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { notifyExplicitHealthDataRefresh } from '../../../healthkit/explicitHealthDataRefresh';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

/** Answer the record check of a mounted App from the test. */
export async function checkedDailyFixture() {
  const fixture = await dailyArtifactFixture();
  const records = jest.fn(
    async (
      _day: DailyReportIdentity,
      _signal: AbortSignal,
    ): Promise<DailyRecordPresence | undefined> => 'today',
  );
  Object.assign(fixture.services, { overviewDailyEligibility: records });
  return { ...fixture, records };
}

/** Keep the original shared-scene seed and, for the refusal journey only,
 * remove the real synthetic record before opening its retained report. */
export async function seedCheckedDailyFixture(
  fixture: Awaited<ReturnType<typeof checkedDailyFixture>>,
  noRecord: boolean,
) {
  const generation = fixture.services.dailyReport.start(identity, {
    kind: 'reuse_or_generate',
  });
  if (generation.status !== 'started') throw new Error('Daily seed refused');
  await generation.result;
  expect((await fixture.reportStorage.lookup(identity)).status).toBe('saved');
  if (!noRecord) return;
  await fixture.repository.delete('health_observation', reportObservation.id);
  const database = guardedNativeDatabase(fixture.database);
  await initializeMemoryOnlyTempStore(database);
  fixture.records.mockImplementation((day, signal) =>
    readDailyOverviewEligibility({
      identity: day,
      signal,
      now: '2035-01-01T12:00:00.000Z',
      timeZone: identity.timeZone,
      openOwner: async () => ({ database, current: () => true }),
    }),
  );
}

/** Exercise the retained native detail action against a genuine SQLite saved head. */
export async function expectOverviewDailyRegeneration(
  fixture: Awaited<ReturnType<typeof checkedDailyFixture>>,
  move: (phase: 'active' | 'background') => void,
) {
  const { records } = fixture;
  const previous = await fixture.reportStorage.lookup(
    identity,
    undefined,
    'overview-presentation',
  );
  if (previous.status !== 'saved') throw new Error('Expected saved Daily head');
  const regenerate = 'overview-daily-report-regenerate';
  const press = await screen.findByTestId(regenerate);
  // Optional opening requests may use the same model outside the Daily final.
  const reportCalls = () =>
    fixture.generate.mock.calls.filter(([request]) =>
      request.messages.some(
        message =>
          message.role === 'user' &&
          typeof message.content === 'string' &&
          message.content.includes('"facts":['),
      ),
    );
  expect(reportCalls()).toHaveLength(1);
  // The summary outlived the records of its day: a press starts nothing and
  // tells why beside the button.
  const refusal =
    '이 날짜에 사용할 기록을 찾지 못했어요. 건강 기록을 확인하거나 가져온 뒤 다시 시도해 주세요.';
  const announced = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  try {
    await fireEvent.press(press);
    expect(await screen.findByText(refusal)).toBeVisible();
    const count = () =>
      announced.mock.calls.filter(([text]) => text === refusal).length;
    expect(count()).toBe(1);
    expect(records).toHaveBeenCalled();
    expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    await act(async () => move('background'));
    await act(async () => move('active'));
    expect(screen.getByText(refusal)).toBeVisible();
    expect(count()).toBe(1);
    // The detail owns the same saved report; a genuine committed row is the
    // only event here that can clear the unsent-analysis notice.
    const checks = records.mock.calls.length;
    await fixture.repository.put('health_observation', reportObservation);
    await act(async () => notifyExplicitHealthDataRefresh());
    await waitFor(() => expect(records).toHaveBeenCalledTimes(checks + 1));
    expect(await records.mock.results.at(-1)!.value).toBe('today');
    await waitFor(() => expect(screen.queryByText(refusal)).toBeNull());
    expect(
      await fixture.reportStorage.lookup(
        identity,
        undefined,
        'overview-presentation',
      ),
    ).toEqual(previous);
    expect(reportCalls()).toHaveLength(1);
    expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
    expect(count()).toBe(1);
  } finally {
    announced.mockRestore();
  }
  await fireEvent.press(screen.getByTestId(regenerate));
  await waitFor(() =>
    expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
  );
  expect(screen.queryByText(refusal)).toBeNull();
  expect(
    fixture.services.sendRagMessage.mock.calls[0]?.[3]
      ?.expectedConversationModel,
  ).toMatchObject(fixture.selection);
  await waitFor(() => expect(reportCalls()).toHaveLength(2));
  expect(fixture.services.sendRagMessage.mock.calls[0]?.[4]).toMatchObject({
    intent: 'daily-report',
    regenerateDailyReport: {
      identity,
      runId: previous.runId,
      revision: previous.revision,
    },
  });
  await waitFor(async () => {
    expect(await fixture.reportStorage.lookup(identity)).toMatchObject({
      status: 'saved',
      runId: 'synthetic-run-2',
      revision: previous.revision + 1,
    });
  });
  expect(await screen.findByTestId(regenerate)).toBeEnabled();
  expect(
    screen.getByTestId('overview-daily-report-source-detail-sources'),
  ).toBeVisible();
}
