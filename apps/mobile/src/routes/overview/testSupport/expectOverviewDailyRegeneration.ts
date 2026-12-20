import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  type dailyArtifactFixture,
  identity,
} from './overviewDailyArtifactTestFixture';

/** Exercise the retained native detail action against a genuine SQLite saved head. */
export async function expectOverviewDailyRegeneration(
  fixture: Awaited<ReturnType<typeof dailyArtifactFixture>>,
) {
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
  await fireEvent.press(press);
  await waitFor(() =>
    expect(fixture.services.sendRagMessage).toHaveBeenCalledTimes(1),
  );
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
