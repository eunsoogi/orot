import { recordedSleepPlan } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { materialArchiveData } from '../../../ragConversation/testSupport/expectMaterialArchive';
import { protectGeneratedPatternSelection } from '../../../ragConversation/testSupport/generatedPatternPickerHarness';
import { currentCanonicalEvidenceOwner } from '../../../storage/canonicalEvidenceOwner';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { readSavedPatternAttachment } from '../../../storage/savedPatternAttachment';
import {
  date,
  setup,
} from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern } from '../../../storage/testSupport/savedHealthPatternFixture';
import { prependJoinedHistory } from '../../../ragConversation/joinedHistoryDisplay';
import { joinedHistoryTranscript } from '../../../ragConversation/joinedHistoryTranscript';
import { conversationJoinedHistoryOption } from '../conversationJoinedHistoryOption';
import { readSelectedPatternDocument } from '../readSelectedPatternDocument';

const storedAnswer = async (
  db: Awaited<ReturnType<typeof setup>>['db'],
  id: string,
) =>
  (
    await db.execute(
      'SELECT result_json FROM conversation_artifacts WHERE id=?',
      [id],
    )
  ).rows[0]?.result_json;

test('a saved sleep average is stated once in its reopened document', async () => {
  const f = await setup(':memory:');
  const db = guardedNativeDatabase(f.db);
  const boundary = protectGeneratedPatternSelection(db);
  try {
    await f.save('sleep-average', {
      healthPattern: {
        version: 2,
        planId: recordedSleepPlan.id,
        window: savedHealthPattern.window,
        status: 'ready',
        presentation: 'observed-average',
        observed: { mean: 25_200, count: 1 },
      },
      sources: [f.personal],
      citations: [f.personal.reference],
    });
    const before = await storedAnswer(f.db, 'sleep-average');
    let revision = '';
    await db.transaction(async tx => {
      const read = await readSavedPatternAttachment(
        tx,
        'sleep-average',
        () => true,
      );
      revision = read?.revision ?? '';
    });
    const result = await readSelectedPatternDocument(
      {
        ...materialArchiveData(db).data,
        isCurrentDatabase: () => currentCanonicalEvidenceOwner() === db,
      },
      'sleep-average',
      revision,
      new AbortController().signal,
    );
    if (
      result.status !== 'available' ||
      result.document.sourceKind !== 'generated_artifact' ||
      !('conversation' in result.document)
    )
      throw Error('Missing saved average document');
    const answer = result.document.conversation?.answer;
    expect(answer?.match(/7시간 0분/gu)).toHaveLength(1);
    expect(answer?.split('\n\n')).toHaveLength(3);
    expect(await storedAnswer(f.db, 'sleep-average')).toBe(before);
  } finally {
    boundary.restore();
    f.close();
  }
});

test('an earlier conversation drops the retired sentence without changing the stored answer', async () => {
  const f = await setup(':memory:');
  const owned = guardedNativeDatabase(f.db);
  const storage = createConversationArtifactStorage(
    owned,
    owner => owner === owned,
  );
  const { signal } = new AbortController();
  const model = (modelId: string) => ({ providerId: 'synthetic', modelId });
  const current = '합성 비교값\n\n기록을 70 kg 기준으로 나눠 비교했어요.';
  try {
    const first = await storage.continuousSession(
      model('a'),
      'first',
      date,
      signal,
    );
    await f.save('comparison', {
      sessionId: first.id,
      ...model('a'),
      answer: current + ' 원인이나 진단을 뜻하지 않아요.',
      healthPattern: savedHealthPattern,
      sources: [f.personal],
      citations: [f.personal.reference],
    });
    const before = await storedAnswer(f.db, 'comparison');
    await storage.continuousSession(model('b'), 'second', date, signal);
    const joined = await conversationJoinedHistoryOption(async () => storage)(
      signal,
    );
    expect(joined.entries).toMatchObject([{ earlier: true }]);
    let id = 0;
    const shown = joinedHistoryTranscript(
      prependJoinedHistory(joined.entries, [], () => --id),
      [],
    );
    expect(shown.at(-1)?.content).toBe(current);
    expect(await storedAnswer(f.db, 'comparison')).toBe(before);
    expect(before).toContain('진단을 뜻하지 않아요');
  } finally {
    f.close();
  }
});
