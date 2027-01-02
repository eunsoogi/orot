import '../../../../test-support/mocks/unlockedDevice';
import { createArchivedCitationService } from '../archivedCitationService';
import type { AiFeatureLocalData } from '../localData';
import { fingerprint } from '../evidenceUtils';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  appointment,
  sourceRecord,
  evidenceSpan,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { markDeleted } from '../testSupport/deletionMarks';
import { question } from '../testSupport/savedVisitQuestionsTestSupport';
import { saveMemory } from '../../../storage/testSupport/deletedMemoryText';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { providerVisiblePersistedMemory } from '../../../memory/providerVisibleMemory';

test.each(['visit_question', 'reviewed_memory'] as const)(
  'a withdrawn %s that the model reader filters but the owner still stores is unavailable, not deleted',
  async kind => {
    const f = await setup();
    try {
      const repository = createLocalHealthEvidenceRepository(f.db);
      const memoryStorage = new SqlCipherAgentMemoryStorage(f.db);
      const loadMemoryRecords = async () =>
        (await memoryStorage.load(true)).filter(providerVisiblePersistedMemory);
      let id: string, revision: string;
      if (kind === 'visit_question') {
        await f.repository.put('appointment', appointment as never);
        await f.repository.put('source_record', sourceRecord as never);
        await f.repository.put('evidence_span', evidenceSpan as never);
        const row = {
          ...question('synthetic-question', appointment.id, 1, [
            evidenceSpan.id,
          ]),
          provenance: {
            origin: 'derived' as const,
            sourceRecordIds: [sourceRecord.id],
          },
        };
        await f.repository.put('visit_question', row);
        id = row.id;
        const current = await repository.readRecord('visit_question', id);
        expect(current).not.toBeNull();
        revision = fingerprint(current);
      } else {
        const row = await saveMemory(f.db, 'built on an existing record');
        id = row.id;
        const current = (await loadMemoryRecords()).find(
          record => record.id === id,
        );
        expect(current).toBeDefined();
        revision = fingerprint({ text: row.text, meta: row.meta });
      }
      const reference = {
        ...f.personal.reference,
        sourceKind:
          kind === 'reviewed_memory'
            ? ('reviewed_memory' as const)
            : ('personal_record' as const),
        sourceId: id,
        evidenceId: id,
        sourceRevision: revision,
        evidenceRevision: revision,
      };
      const source = {
        reference,
        records: [
          { kind, id, revision },
          ...(kind === 'visit_question' ? f.personal.records : []),
        ],
      };
      const saved = await f.save('child', {
        sources: [source],
        citations: [reference],
      });
      if (kind === 'visit_question') {
        await f.repository.put('health_observation', {
          ...f.inside,
          value: { kind: 'quantity', amount: 115, unit: 'count/min' },
        });
        await markDeleted(
          f.db,
          'source_deletion_tombstones',
          sourceRecord.id,
          'source_record',
        );
        expect(await f.repository.get('visit_question', id)).not.toBeNull();
        expect(await repository.readRecord('visit_question', id)).toBeNull();
      } else {
        await f.db.execute(
          "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.meta.memoryKey',42) WHERE id=?",
          [id],
        );
        expect(
          (
            await f.db.execute(
              'SELECT id FROM agent_memory_records WHERE id=?',
              [id],
            )
          ).rows,
        ).toEqual([{ id }]);
        expect(
          (await loadMemoryRecords()).find(record => record.id === id),
        ).toBeUndefined();
      }
      expect((await f.display([saved.id]))[0]).toMatchObject({
        savedCitationSourceCount: 0,
        savedCitations: [{ ordinal: 0, kind: reference.sourceKind }],
      });
      const archive = createArchivedCitationService(
        async () =>
          ({
            openConversationArtifactStorage: async () => f.storage,
            repository,
            loadMemoryRecords,
            loadStaleArtifacts: createLocalEvidenceData(f.db)
              .loadStaleArtifacts,
          }) as unknown as AiFeatureLocalData,
      );
      const signal = new AbortController().signal;
      const selected = await archive.resolve(
        {
          turnId: saved.id,
          sessionId: saved.sessionId,
          sessionVersion: 0,
          createdAt: saved.createdAt,
        },
        0,
        signal,
        reference.sourceKind,
      );
      expect(selected?.kind).toBe('detail');
      if (selected?.kind !== 'detail')
        throw new Error('Original source did not open.');
      expect(
        await archive.read(selected.owner, selected.reference, signal),
      ).toMatchObject({ status: 'unavailable' });
      expect(
        await f.storage.readProtectedPromptHistory(
          saved.sessionId,
          0,
          [],
          signal,
        ),
      ).toEqual([]);
    } finally {
      f.close();
    }
  },
  60000,
);
