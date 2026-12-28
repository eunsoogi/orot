import type { SqlDatabase } from '@orot/storage';
import { generatedMaterialSelection } from '../../ragConversation/generatedMaterialSelection';
import * as protection from '../../ragConversation/conversationRecordingPickerPage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { readBookmarksClosedToQuestions } from '../bookmarksClosedToQuestions';
import type { createConversationArtifactStorage } from '../conversationArtifactStorage';
import type { ConversationArtifact } from '../conversationArtifactTypes';

/** An already offered exact historical bookmark remains readable, but cannot become a new model attachment. */
export async function expectOlderDailyBookmarkDisplay(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  historical: ConversationArtifact,
) {
  if (!historical.dailyReport)
    throw new Error('Expected the admitted original report');
  expect(
    await storage.readSavedGeneratedReportReference(historical.id, () => true),
  ).toMatchObject({
    runId: historical.dailyReport.runId,
    revision: historical.dailyReport.revision,
    report: {
      observations: [expect.objectContaining({ text: 'Original report' })],
    },
  });
  expect(
    (
      await readBookmarksClosedToQuestions(database, [
        { kind: 'daily', id: historical.id },
      ])
    ).has(historical.id),
  ).toBe(true);
  const permission = jest
    .spyOn(protection, 'currentRecordingProtection')
    .mockResolvedValue(true);
  try {
    const choices = await generatedMaterialSelection(
      guardedNativeDatabase(database),
      () => true,
    );
    expect(choices).toBeDefined();
    expect(choices!.rows.some(row => row.kind === 'daily')).toBe(false);
  } finally {
    permission.mockRestore();
  }
}
