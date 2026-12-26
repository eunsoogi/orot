import { protectedData } from '../../../../test-support/mocks/unlockedDevice';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedArchivedCitation } from '../../../ragConversation/savedArchivedCitations';
import { createArchivedCitationService } from '../archivedCitationService';
import type { AiFeatureLocalData } from '../localData';

const target = {
  sessionId: 'synthetic-session',
  sessionVersion: 0,
  turnId: 'synthetic-turn',
  createdAt: '2036-01-02T00:00:00.000Z',
};
const reference: EvidenceReference = {
  sourceKind: 'external_medical',
  sourceId: 'synthetic-source',
  sourceRevision: 'v1',
  evidenceId: 'synthetic-source',
  evidenceRevision: 'v1',
  locator: { kind: 'synthetic' },
  effectiveTime: null,
  reviewState: 'unknown',
};

test.each([
  ['public_web', true],
  ['external_medical', true],
  ['personal_record', false],
  ['generated_artifact', false],
  ['reviewed_memory', false],
  [undefined, false],
] satisfies (readonly [SavedArchivedCitation['kind'] | undefined, boolean])[])(
  'a press on a saved %s link while the device is locked looks it up: %s',
  async (kind, looksUp) => {
    protectedData.available = false;
    const load = jest.fn(
      async () =>
        ({
          openConversationArtifactStorage: async () => ({
            readSelectedArchivedCitation: async () => ({ reference }),
          }),
        }) as unknown as AiFeatureLocalData,
    );
    const archive = createArchivedCitationService(load);
    const { signal } = new AbortController();
    const link = await archive.resolve(target, 0, signal, kind);
    if (looksUp) return expect(link).toEqual({ kind: 'external', reference });
    if (link?.kind !== 'detail') throw new Error('The source did not open.');
    expect(await archive.read(link.owner, link.reference, signal)).toEqual({
      status: 'unavailable',
    });
    expect(load).not.toHaveBeenCalled();
  },
);

test('a lock during the read of a saved link says nothing about the source', async () => {
  const load = jest.fn(async () => {
    protectedData.available = false;
    return {
      openConversationArtifactStorage: async () => ({
        readSelectedArchivedCitation: async () => undefined,
      }),
    } as unknown as AiFeatureLocalData;
  });
  const archive = createArchivedCitationService(load);
  const { signal } = new AbortController();
  // Pressed while locked, so that only the read below looks the source up.
  protectedData.available = false;
  const link = await archive.resolve(target, 0, signal, 'personal_record');
  if (link?.kind !== 'detail') throw new Error('The source did not open.');
  expect(load).not.toHaveBeenCalled();
  protectedData.available = true;
  expect(await archive.read(link.owner, link.reference, signal)).toEqual({
    status: 'unavailable',
  });
  expect(load).toHaveBeenCalled();
});
