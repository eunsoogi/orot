import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { DailyRecordPresence } from '../../../aiFeatures/integration/dailyReportOverviewEligibility';
import {
  dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

/** Answer the record check of a mounted App from the test. */
export async function checkedDailyFixture() {
  const fixture = await dailyArtifactFixture();
  const records = jest.fn(async (): Promise<DailyRecordPresence> => 'today');
  Object.assign(fixture.services, { overviewDailyEligibility: records });
  return { ...fixture, records };
}

/** Exercise the retained native detail action against a genuine SQLite saved head. */
export async function expectOverviewDailyRegeneration(
  fixture: Awaited<ReturnType<typeof checkedDailyFixture>>,
) {
  const { records } = fixture;
  const previous = await fixture.reportStorage.lookup(identity);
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
  records.mockResolvedValue('other-day');
  await fireEvent.press(press);
  expect(await screen.findByText(refusal)).toBeVisible();
  expect(announced).toHaveBeenCalledWith(refusal);
  announced.mockRestore();
  expect(records).toHaveBeenCalled();
  expect(fixture.services.sendRagMessage).not.toHaveBeenCalled();
  records.mockResolvedValue('today');
  await fireEvent.press(press);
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
