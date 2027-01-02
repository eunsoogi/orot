import '../../../../test-support/mocks/unlockedDevice';
import { createArchivedCitationService } from '../archivedCitationService';
import type { AiFeatureLocalData } from '../localData';
import { markDeleted } from '../testSupport/deletionMarks';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';

test.each([
  ['legacy receipt', 'available', 0],
  ['ambiguous mark', 'unavailable', 0],
  ['exact mark', 'missing', 0],
  ['reused wildcard mark', 'unavailable', 0],
  ['legacy mark with physically absent record', 'missing', 0],
  ['other kind', 'available', 1],
  ['unrelated record', 'available', 1],
] as const)(
  '%s keeps the original chip and reports %s only for its actual record',
  async (scenario, expected, count) => {
    const f = await setup();
    try {
      const saved = await f.save('original', {
        sources: [f.personal],
        citations: [f.personal.reference],
      });
      const before = (await f.display([saved.id]))[0]!;
      if (scenario === 'legacy receipt') {
        await f.db.execute(
          'INSERT INTO conversation_artifact_withdrawn_sources VALUES (?, ?, ?)',
          [saved.id, 'identity', f.inside.id],
        );
      } else if (scenario === 'ambiguous mark') {
        await markDeleted(f.db, 'agent_memory_removed_sources', f.inside.id);
      } else if (scenario === 'legacy mark with physically absent record') {
        await markDeleted(f.db, 'agent_memory_removed_sources', f.inside.id);
        await f.repository.delete('health_observation', f.inside.id);
      } else if (scenario === 'exact mark') {
        await markDeleted(
          f.db,
          'agent_memory_removed_sources',
          f.inside.id,
          'health_observation',
        );
      } else if (scenario === 'reused wildcard mark') {
        await markDeleted(
          f.db,
          'agent_memory_removed_sources',
          f.inside.id,
          'health_observation',
        );
        await f.db.execute(
          'DELETE FROM agent_memory_removed_sources WHERE source_id=?',
          [f.inside.id],
        );
        await markDeleted(f.db, 'agent_memory_removed_sources', f.inside.id);
        expect(
          (
            await f.db.execute(
              'SELECT kind FROM typed_deletion_markers WHERE marker_table=? AND source_id=? ORDER BY kind',
              ['agent_memory_removed_sources', f.inside.id],
            )
          ).rows,
        ).toEqual([{ kind: '*' }, { kind: 'health_observation' }]);
      } else if (scenario === 'other kind') {
        await markDeleted(
          f.db,
          'agent_memory_removed_sources',
          f.inside.id,
          'symptom_entry',
        );
      } else {
        const unrelated = { ...f.inside, id: 'synthetic-unrelated' };
        await f.repository.put('health_observation', unrelated);
        await f.repository.delete('health_observation', unrelated.id);
      }
      const after = (await f.display([saved.id]))[0]!;
      expect(after).toMatchObject({
        savedCitations: (before as { savedCitations: unknown }).savedCitations,
        savedCitationSourceCount: count,
        answer: saved.answer,
      });
      const repository = createLocalHealthEvidenceRepository(f.db);
      const readRecord = jest.spyOn(repository, 'readRecord');
      const archive = createArchivedCitationService(
        async () =>
          ({
            openConversationArtifactStorage: async () => f.storage,
            repository,
            loadStaleArtifacts: createLocalEvidenceData(f.db)
              .loadStaleArtifacts,
          }) as unknown as AiFeatureLocalData,
      );
      const target = {
        sessionId: saved.sessionId,
        sessionVersion: 0,
        turnId: saved.id,
        createdAt: saved.createdAt,
      };
      const signal = new AbortController().signal;
      const selected = await archive.resolve(target, 0, signal);
      expect(selected?.kind).toBe('detail');
      if (selected?.kind !== 'detail')
        throw new Error('Original source did not open.');
      expect(selected.reference).toEqual(f.personal.reference);
      expect(
        await archive.read(selected.owner, selected.reference, signal),
      ).toMatchObject({ status: expected });
      if (
        scenario === 'ambiguous mark' ||
        scenario === 'exact mark' ||
        scenario === 'reused wildcard mark' ||
        scenario === 'legacy mark with physically absent record'
      )
        expect(readRecord).not.toHaveBeenCalled();
      else
        expect(readRecord).toHaveBeenCalledWith(
          'health_observation',
          f.inside.id,
          expect.anything(),
        );
      const prompt = await f.storage.readProtectedPromptHistory(
        saved.sessionId,
        0,
        [],
        signal,
      );
      expect(prompt?.map(turn => turn.id)).toEqual(count ? [saved.id] : []);
    } finally {
      f.close();
    }
  },
  60000,
);
