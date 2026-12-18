import { waitFor } from '@testing-library/react-native';
import { readConversationReportEvidence } from '../../../generatedReports/conversationReportEvidence';
import { HEALTH_CONTEXT_TOPICS } from '../../../healthEvidence/healthContext/types';
import type { openFixture } from './overviewPossibilityFixture';
import { calfNote } from './consultedSparseFactsFixture';

type Fixture = Awaited<ReturnType<typeof openFixture>>;

/** Check every consulted topic against actual persisted and reopenable
 * source ordinals, not against a native mock's supplied references. */
export async function expectConsultedSavedResult(
  database: Fixture['database'],
  storage: Fixture['storage'],
  model: { modelId: string; providerId: string },
  legacy: boolean,
  sparse: boolean,
) {
  await waitFor(async () =>
    expect(await storage.listCompletionIdentities()).toHaveLength(1),
  );
  const [completion] = await storage.listCompletionIdentities();
  const id = completion!.messageId;
  const signal = new AbortController().signal;
  const saved = await storage.read(id);
  expect(saved).toMatchObject({
    ...model,
    possibilityOriginal: { version: 1 },
    possibilityConsultedSources: { version: 1 },
    citations: (legacy ? ['measurements'] : HEALTH_CONTEXT_TOPICS).map(topic =>
      expect.objectContaining({
        sourceKind: 'personal_record',
        locator: expect.objectContaining({ topic }),
      }),
    ),
  });
  if (sparse) {
    expect(saved?.answer).toContain(calfNote);
    expect(saved?.answer).toContain('이 자료만으로');
    expect(saved?.answer).not.toMatch(/심리적|스트레스|활동 기록은 없어요/u);
  }
  const archived = await readConversationReportEvidence(
    database,
    {
      key: 'conversation:' + id,
      id,
      createdAt: saved!.createdAt,
      origin: 'conversation',
      kind: 'possibilities',
      unavailable: false,
    },
    signal,
    {
      isCurrentDatabase: candidate => candidate === database,
      retireSelection: jest.fn(),
    },
  );
  expect(archived?.conversationSources?.consulted).toBe(true);
  for (const [index, reference] of saved!.citations!.entries()) {
    expect(
      await storage.readSelectedArchivedCitation(
        'selected',
        0,
        id,
        saved!.createdAt,
        index,
      ),
    ).toMatchObject({ reference });
  }
}
