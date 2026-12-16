import { requestSharedBack } from '../../../../test-support/requestSharedBack';
import type { AiFeatureServiceDependencies } from '../../../aiFeatures/integration/featureServiceDependencies';
import {
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { openOverviewHealthSummaryStorage } from '../overviewHealthSummaryRead';

/** Replace the current artifact with an equivalent pre-checkpoint archive row. */
export async function seedLegacyOverviewHealthSummary(
  database: SqlDatabase,
  id: string,
  sessionId: string,
  version: number,
) {
  // An older protected archive committed the typed reference directly,
  // before request and completion checkpoints were persisted.
  const legacyId = 'synthetic-legacy-summary';
  await database.execute(
    `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
     SELECT ?, session_id, created_at, json_set(result_json, '$.id', ?)
     FROM conversation_artifacts WHERE id = ?`,
    [legacyId, legacyId, id],
  );
  await database.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
    id,
  ]);
  const read = await openOverviewHealthSummaryStorage();
  expect((await read.newestSummary?.({ id: sessionId, version }))?.id).toBe(
    legacyId,
  );
}

/** Keep the exact linkage while making the backing summary ineligible. */
export async function quarantineOverviewHealthSummary(
  database: SqlDatabase,
  summaryId: string,
  {
    id,
    sessionId,
    version,
  }: { id: string; sessionId: string; version: number },
) {
  // Reproduce the shape a legacy-period quarantine can retain: the exact
  // conversation linkage survives, but the backing Summary is not eligible.
  await database.execute(
    "UPDATE summary_period_policy SET status = 'quarantined' WHERE summary_id = ?",
    [summaryId],
  );
  const read = await openOverviewHealthSummaryStorage();
  expect((await read.newestSummary?.({ id: sessionId, version }))?.id).toBe(id);
  const [row] = await read.readSessionPresentationMany(sessionId, version, [
    id,
  ]);
  expect(row?.id).toBe(id);
  expect(row?.status === 'complete' && row.healthSummary).toBeUndefined();
}

/** Reproduce an earlier App without Pattern Finder to seed genuine archives. */
export function legacySummaryDependencies(
  dependencies: AiFeatureServiceDependencies,
): AiFeatureServiceDependencies {
  return {
    ...dependencies,
    conversationFixture: services => ({
      ...services,
      healthPatternRoute: undefined,
    }),
  };
}

/** The current app replaces the generator but keeps its saved reader. */
export async function expectPatternFinderAndSavedSummary(
  { createdAt, modelName }: { createdAt: string; modelName: string },
  body: string,
  openSavedArchive: () => Promise<void>,
) {
  expect(await screen.findByTestId('overview-health-pattern')).toBeVisible();
  expect(
    screen.queryByTestId('overview-artifact-health-summary-create'),
  ).toBeNull();
  expect(screen.queryByText(body)).toBeNull();
  await requestSharedBack();
  await fireEvent.press(
    await screen.findByTestId('conversation-composer-history'),
  );
  const transcript = within(
    await screen.findByTestId('conversation-read-only-transcript'),
  );
  expect(transcript.queryByTestId('conversation-saved-analysis')).toBeNull();
  await openSavedArchive();
  const archive = within(await screen.findByTestId('summary-history-screen'));
  await fireEvent.press(
    await archive.findByRole('button', {
      name: `${new Date(createdAt).toLocaleString('ko-KR')} ${modelName}`,
    }),
  );
  const selected = within(
    await archive.findByTestId('conversation-saved-summary-detail'),
  );
  // The shared text renderer briefly fades in newly opened archive prose.
  await waitFor(() => expect(selected.getByText(body)).toBeVisible());
}

export async function expectSavedSummaryNotRelabelled(
  database: SqlDatabase,
  summaryId: string,
  {
    id,
    sessionId,
    version,
  }: { id: string; sessionId: string; version: number },
) {
  // A Summary was valid when it was saved. A later reading inside or
  // outside its period neither invalidates it nor labels it changed.
  const invalid = await database.execute(
    'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
    [summaryId],
  );
  expect(invalid.rows).toHaveLength(0);
  const read = await openOverviewHealthSummaryStorage();
  expect((await read.newestSummary?.({ id: sessionId, version }))?.id).toBe(id);
  const [row] = await read.readSessionPresentationMany(sessionId, version, [
    id,
  ]);
  expect(row?.id).toBe(id);
  if (row?.status !== 'complete')
    throw new Error('Synthetic row is not complete');
  expect(row.healthSummary?.analysis.savedSummary).toEqual(
    expect.objectContaining({ status: 'saved' }),
  );
  expect(
    row.healthSummary?.analysis.savedSummary?.status === 'saved' &&
      row.healthSummary.analysis.savedSummary.sourceChanged === true,
  ).toBe(false);
}
