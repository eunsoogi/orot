import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SqlDatabase } from '@orot/storage';
import { readConversationReportEvidence } from '../../../generatedReports/conversationReportEvidence';
import type { GeneratedReportRow } from '../../../generatedReports/types';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

/** Check the catalog's selected structured content and durable source target. */
export async function expectLegacyCatalogIdentity(
  database: SqlDatabase,
  row: GeneratedReportRow,
  chosen: string,
) {
  const catalog = await readConversationReportEvidence(
    database,
    row,
    new AbortController().signal,
  );
  expect(catalog?.conversationPossibility?.sections[0]?.content.trim()).toBe(
    answer.observations,
  );
  expect(catalog?.conversationSources?.target).toMatchObject({
    sessionId: chosen,
    sessionVersion: 0,
    turnId: row.id,
    createdAt: row.createdAt,
  });
}

export const legacyObservation = 'Synthetic older-format observation.';

/** Persist a second supported format against the same owner without another generation. */
export async function seedMixedOverviewPossibilityReports(
  storage: ReturnType<typeof createConversationArtifactStorage>,
  chosen: string,
  legacyIsNewer: boolean,
) {
  const {
    items: [typed],
  } = await storage.list('selected');
  const original = typed && (await storage.read(typed.id));
  if (!original?.possibilityOriginal)
    throw new Error('Expected a committed typed fixture.');
  const identity = {
    id: 'synthetic-legacy-possibility',
    sessionId: chosen,
    sessionVersion: 0,
    question: original.question,
    createdAt: new Date(
      Date.parse(original.createdAt) + (legacyIsNewer ? 1000 : -1000),
    ).toISOString(),
  };
  await storage.startRequest(identity);
  await storage.append({
    ...original,
    ...identity,
    possibilityOriginal: undefined,
    initialResponse: undefined,
    answer: original.answer.replace(answer.observations, legacyObservation),
  });
  expect(await storage.read(identity.id)).toMatchObject({
    createdAt: identity.createdAt,
    answer: expect.stringContaining(legacyObservation),
  });
  expect((await storage.list(chosen)).items).toHaveLength(2);
}
