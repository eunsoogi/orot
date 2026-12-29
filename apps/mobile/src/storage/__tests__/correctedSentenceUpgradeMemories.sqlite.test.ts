import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { readClosedToModelUse } from '../closedToModelUse';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import {
  correctSentence,
  saveRecording,
  sentenceSource,
} from '../testSupport/correctedSentences';
import {
  asBefore,
  memorySourceOver,
  reopened,
  saveToolStep,
  tempMarkers,
} from '../testSupport/correctedSentenceUpgrade';
import { launch } from '../testSupport/deletedMemoryText';
import {
  resultState as state,
  saveResult,
} from '../testSupport/resultsOverSentence';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

test('the update keeps uncommitted answers and tool steps with reviewed memories over closed results', () =>
  withReviewOverResults(async (s, f, path) => {
    await saveRecording(f);
    const used = await sentenceSource(f);
    const oldSummary = await saveResult.summary(f, used, 'old-summary');
    const oldAnswer = await saveResult.answer(f, used, 'old-answer');
    // Multiple reviewed memories over closed results, plus memory -> result -> memory.
    await saveSecondQuestion(s, {
      generatedArtifactSources: [
        {
          kind: oldSummary.kind,
          id: oldSummary.id,
          revision: oldSummary.revision,
          type: oldSummary.reference.locator.type,
        },
      ],
    });
    const memSummary = await memorySourceOver(
      f,
      'mem-summary',
      oldSummary.id,
      oldSummary.kind,
    );
    await memorySourceOver(f, 'mem-answer', oldAnswer.id, oldAnswer.kind);
    await memorySourceOver(f, 'mem-direct', 'mem-summary', 'reviewed_memory');
    await f.save('answer-over-mem', { sources: [memSummary], citations: [] });
    await memorySourceOver(
      f,
      'mem-over-result',
      'answer-over-mem',
      'generated_conversation',
    );
    await f.save(
      'uncommitted-0',
      { sources: [used], citations: [used.reference] },
      false,
    );
    await f.save(
      'uncommitted-mem',
      { sources: [memSummary], citations: [] },
      false,
    );
    for (const [call, kind, id] of [
      ['call-sum', 'generated_summary', 'old-summary'],
      ['call-ans', 'generated_conversation', 'old-answer'],
      ['call-mem', 'generated_conversation', 'answer-over-mem'],
    ] as const)
      await saveToolStep(f.db, call, kind, id);

    await asBefore(path);
    await correctSentence(f, 0);
    await correctSentence(f, 1);
    expect(await readClosedToModelUse(f.db, ['answer-over-mem'])).toEqual(
      new Set(),
    );
    expect(await unusableAgentMemoryIds(f.db)).not.toContain('mem-over-result');

    await reopened(path, async db => {
      await launch(db);
      expect(await state.marked({ db }, oldSummary)).toBe(true);
      expect(await state.marked({ db }, oldAnswer)).toBe(true);
      expect(await readClosedToModelUse(db, ['answer-over-mem'])).toEqual(
        new Set(['answer-over-mem']),
      );
      const unusable = await unusableAgentMemoryIds(db);
      for (const id of [
        'mem-summary',
        'mem-answer',
        'mem-direct',
        'mem-over-result',
      ])
        expect(unusable.has(id)).toBe(true);
      // Closing results during upgrade does not insert into saved_memory_changes, so keepingRow never runs.
      expect(
        (await db.execute('SELECT memory_id FROM saved_memory_changes')).rows,
      ).toEqual([]);
      expect(
        (
          await db.execute(
            `SELECT 1 FROM typed_deletion_markers WHERE ${tempMarkers}`,
          )
        ).rows,
      ).toEqual([]);
      expect(
        (
          await db.execute(
            "SELECT id FROM conversation_artifacts WHERE id IN ('uncommitted-0', 'uncommitted-mem')",
          )
        ).rows,
      ).toHaveLength(2);
      expect(
        (await db.execute('SELECT call_id FROM conversation_tool_events')).rows,
      ).toHaveLength(3);
    });
  }));
