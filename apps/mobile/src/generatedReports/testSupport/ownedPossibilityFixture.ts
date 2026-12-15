import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { presentSavedHealthPattern } from '../../routes/overview/healthPatternResultPresentation';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createGeneratedReportReader } from '../readers';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { readOverviewPossibilitySelection } from '../../routes/overview/readOverviewPossibilitySelection';

export const savedAnswer = 'Synthetic selected answer';
const question = 'Synthetic original question';
export const ownedPossibilityFixture = () =>
  ownedConversationMaterialFixture(false);

export async function ownedConversationMaterialFixture(pattern: boolean) {
  const f = await setup();
  await f.save('target', {
    question,
    answer: savedAnswer,
    ...(pattern
      ? {
          healthPattern: savedHealthPattern,
          sources: [f.personal],
          citations: [f.personal.reference],
        }
      : { entryIntent: 'possibilities' as const }),
  });
  await f.save('peer', { question: 'Synthetic peer' });
  const peer = await f.display(['peer']);
  const protectedDatabase = guardedNativeDatabase(f.db);
  let current = true;
  const owns = () => current;
  const unexpectedSourceRead = jest.fn(async () => {
    throw Error('Unexpected evidence read');
  });
  const reader = createGeneratedReportReader(
    protectedDatabase,
    { data: unexpectedSourceRead, records: unexpectedSourceRead },
    db => current && db === protectedDatabase,
  );
  const row = (await reader.list()).find(x => x.id === 'target')!;
  const overview = (id = 'selected') =>
    readOverviewPossibilitySelection({
      database: protectedDatabase,
      activeLease: { id, version: 0 },
      signal: new AbortController().signal,
      stamp: undefined,
      isCurrentDatabase: owns,
      retireSelection: jest.fn(),
      overviewContinuity: { owns },
    });
  return {
    ...f,
    protectedDatabase,
    expectedText: pattern
      ? presentSavedHealthPattern(savedHealthPattern)!.statement
      : savedAnswer,
    reader,
    row,
    unexpectedSourceRead,
    overview,
    replaceOwner: () => {
      current = false;
    },
    body: async () =>
      (
        await f.db.execute(
          "SELECT result_json FROM conversation_artifacts WHERE id='target'",
        )
      ).rows[0]?.result_json,
    async verifyDeletion() {
      expect(await f.display(['target'])).toEqual([
        {
          status: 'authored',
          id: 'target',
          sessionId: 'selected',
          createdAt: row.createdAt,
          question,
        },
      ]);
      expect(await f.display(['peer'])).toEqual(peer);
      expect(
        (
          await f.db.execute(
            'SELECT id, question FROM conversation_removed_material_questions',
          )
        ).rows,
      ).toEqual([{ id: 'target', question }]);
      expect(await overview()).toBeNull();
      for (const rows of [
        await listGeneratedReports(f.db),
        await listRecentMaterial(f.db),
      ])
        expect(rows.map(item => item.key)).not.toContain(row.key);
    },
  };
}
