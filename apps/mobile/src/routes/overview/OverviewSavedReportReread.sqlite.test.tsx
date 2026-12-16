import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { t } from '../../i18n';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

const reread = t('overview.artifact.retryRead');
type Outcome = 'recovers' | 'fails again';
const outcomes: Outcome[] = ['recovers', 'fails again'];

async function count(
  database: { execute: (sql: string) => Promise<{ rows: unknown[] }> },
  table: string,
) {
  const { rows } = await database.execute(`SELECT COUNT(*) AS n FROM ${table}`);
  return (rows[0] as { n: number }).n;
}

/** #3150: every At a Glance card's failed saved-report read offers one
 * '다시 불러오기'. A re-read reads only: no model call and no new save. When
 * it fails again the card stays failed and keeps the button. */
test.each(outcomes)('Possibility: a re-read %s', async outcome => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, openDatabase } =
    await openFixture(fixture);
  const { send } = stockSender(fixture);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    const seed = await render(<Screen store={store} send={send} />);
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    await seed.unmount();
    const calls = send.mock.calls.length;
    const saved = await count(database, 'conversation_artifacts');
    openDatabase.mockRejectedValue(new Error('Synthetic SQLITE_IOERR'));
    ({ unmount } = await render(<Screen store={store} send={send} />));
    const failed = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
    expect(await screen.findByText(failed)).toBeVisible();
    const button = screen.getByTestId('overview-possibility-reload');
    expect(button).toHaveTextContent(reread);
    if (outcome === 'recovers')
      openDatabase.mockImplementation(async () => database);
    await fireEvent.press(button);
    if (outcome === 'recovers') {
      expect(await screen.findByText(answer.observations)).toBeVisible();
      expect(screen.queryByText(failed)).toBeNull();
      expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
    } else {
      expect(await screen.findByText(failed)).toBeVisible();
      expect(screen.getByTestId('overview-possibility-reload')).toBeVisible();
      openDatabase.mockImplementation(async () => database);
    }
    expect(send).toHaveBeenCalledTimes(calls);
    expect(await count(database, 'conversation_artifacts')).toBe(saved);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});

test.each(outcomes)('Health Summary: a re-read %s', async outcome => {
  const f = await overviewHealthSummaryFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection(true);
  let failing = false;
  const openStorage = jest.fn(async () => {
    if (failing) throw new Error('Synthetic SQLITE_IOERR');
    return f.artifactStorage;
  });
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  function Card() {
    return (
      useOverviewHealthSummaryArtifact({
        active: true,
        store,
        services: f.services,
        openStorage,
        onOpenSource: jest.fn(),
        onLinkError: jest.fn(),
      }) ?? null
    );
  }
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.synchronizeModel();
    const seed = await render(<Card />);
    await fireEvent.press(
      await screen.findByTestId('overview-artifact-health-summary-create'),
    );
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    await seed.unmount();
    const calls = f.synthesize.mock.calls.length;
    const saved = await count(f.database, 'symptom_summary_runs');
    failing = true;
    view = await render(<Card />);
    const retry = 'overview-artifact-health-summary-retry';
    const button = await screen.findByTestId(retry);
    expect(button).toHaveTextContent(reread);
    expect(screen.queryByTestId('health-summary-card')).toBeNull();
    failing = outcome === 'fails again';
    await fireEvent.press(button);
    if (outcome === 'recovers') {
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      expect(screen.queryByTestId(retry)).toBeNull();
    } else {
      expect(await screen.findByTestId(retry)).toBeVisible();
      expect(screen.queryByTestId('health-summary-card')).toBeNull();
      failing = false;
    }
    expect(openStorage.mock.calls.length).toBeGreaterThan(1);
    expect(f.synthesize).toHaveBeenCalledTimes(calls);
    expect(await count(f.database, 'symptom_summary_runs')).toBe(saved);
  } finally {
    await view?.unmount();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
