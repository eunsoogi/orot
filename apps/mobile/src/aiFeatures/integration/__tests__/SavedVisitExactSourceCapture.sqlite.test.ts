import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { queuedTransactions } from '../../../../test-support/queuedTransactions';
import { launch } from '../../../storage/testSupport/deletedMemoryText';
import {
  insertMemory,
  memoryOver,
} from '../../../storage/testSupport/memoriesOverSources';
import { unusableAgentMemoryIds } from '../../../storage/savedMemorySourceState';
import {
  correctSentence,
  recording,
  saveRecording,
  sentenceId,
} from '../../../storage/testSupport/correctedSentences';
import { openSavedRecordSource } from '../openSavedRecordSource';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  sourceRecord,
  evidenceSpan,
  question,
} from '../testSupport/savedVisitQuestionsTestSupport';
import { restoreSavedVisitQuestions } from '../savedVisitQuestions';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { captureConversationSources } from '../captureConversationSources';
import { closedAnswerData } from '../testSupport/closedAnswerRoutes';
import { buildPersonalEvidence } from '../personalEvidence';
import { noStaleEvidence } from '../testSupport/personalEvidenceTestSupport';
const { signal } = new AbortController();
type Fixture = Awaited<ReturnType<typeof setup>>;
const read = async (f: Fixture) =>
  (
    await closedAnswerData(f).conversationArtifactDiscovery!(
      new LocalEvidenceReferenceRegistry(),
    )
  ).readForModel('answer', signal);
const presentation = async (f: Fixture) =>
  (await f.storage.readSessionPresentationMany('selected', 0, ['answer']))[0];
const restoredCitation = async (f: Fixture) => {
  const registry = new LocalEvidenceReferenceRegistry();
  const sourceReader = createLocalHealthEvidenceRepository(
    queuedTransactions(f.db),
  );
  const restored = await restoreSavedVisitQuestions({
    appointmentId: appointment.id,
    records: f.repository,
    sourceReader,
    registry,
  });
  const citation = restored.questions[0]!.citations[0]!;
  await expect(registry.readSource(citation, signal)).resolves.toMatchObject({
    status: 'available',
  });
  return {
    citation,
    registry,
    sourceReader,
  };
};
const mutations = [
  ['unused edit', true],
  ['unused delete', true],
  ['used edit', false],
  ['used delete', false],
  ['original delete', false],
  ['question delete', false],
] as const;
async function openFixture() {
  const f = await setup();
  const original = sourceRecord('visit-original');
  const span = (id: string) => ({
    ...evidenceSpan(id, original.id),
    text: `Synthetic ${id}`,
  });
  const used = span('used-span');
  const unused = span('unused-span');
  const saved = {
    ...question('saved-visit-question', appointment.id, 1, [used.id]),
    questionText: 'Synthetic saved question for review',
    provenance: { origin: 'derived' as const, sourceRecordIds: [original.id] },
  };
  await f.repository.put('appointment', appointment);
  await f.repository.put('source_record', original);
  await f.repository.put('evidence_span', used);
  await f.repository.put('evidence_span', unused);
  await f.repository.put('visit_question', saved);
  const { citation, registry, sourceReader } = await restoredCitation(f);
  const opened = await registry.readSource(citation, signal, 'saved-source');
  expect(
    opened.status === 'available' &&
      opened.document.sourceKind === 'personal_record' &&
      opened.document.records.map(item => item.record.id).sort(),
  ).toEqual([original.id, used.id, unused.id, saved.id].sort());
  return { f, original, used, unused, saved, registry, citation, sourceReader };
}

// Only the actual personal-record question text supplies a parent identity.
test.each(mutations)(
  'a saved Visit source remains reusable after %s: %s',
  async (mutation, open) => {
    const fixture = await openFixture();
    const { f, original, used, unused, saved } = fixture;
    const { registry, citation, sourceReader } = fixture;
    try {
      const references = [citation];
      if (mutation === 'question delete') {
        const records = (await sourceReader.readInventory()).records;
        const evidence = buildPersonalEvidence({
          records,
          persistedChunks: [],
          loadCurrentPersistedChunks: async () => [],
          repository: sourceReader,
          registry,
          ...noStaleEvidence,
        });
        const parent = evidence.items.find(item =>
          item.content.includes(saved.questionText),
        );
        if (!parent) throw new Error('Expected actual saved question text');
        expect(registry.resolve(parent)?.locator).toMatchObject({
          kind: 'local_record',
          recordKind: 'visit_question',
          recordId: saved.id,
        });
        references.push(parent);
      }
      const captured = captureConversationSources(references, registry);
      if (mutation === 'question delete') {
        const parent = captured.sources[1]!;
        expect('records' in parent && parent.records).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: 'visit_question', id: saved.id }),
          ]),
        );
      }
      await f.save('answer', {
        answer: 'Answer from the used excerpt',
        citations: captured.sources.map(source => source.reference),
        sources: captured.sources,
      });
      await launch(f.db);
      const memory = memoryOver('dependent-memory', [
        { id: 'answer', kind: 'generated_conversation' },
      ]);
      await insertMemory(f.db, memory);
      expect(await read(f)).toMatchObject({ sourceStatus: 'current' });
      expect((await unusableAgentMemoryIds(f.db)).has(memory.id)).toBe(false);
      const readMemory = () =>
        f.db.execute(
          'SELECT record_json FROM agent_memory_records WHERE id = ?',
          [memory.id],
        );
      const memoryBefore = await readMemory();
      const target = mutation.startsWith('used') ? used : unused;
      if (mutation === 'question delete')
        await f.repository.delete('visit_question', saved.id);
      else if (mutation === 'original delete')
        await f.repository.delete('source_record', original.id);
      else if (mutation.endsWith('edit'))
        await f.repository.put('evidence_span', {
          ...target,
          text: 'Changed excerpt',
        });
      else await f.repository.delete('evidence_span', target.id);
      const after = await read(f);
      expect(after !== null).toBe(open);
      expect((await unusableAgentMemoryIds(f.db)).has(memory.id)).toBe(!open);
      expect(await readMemory()).toEqual(memoryBefore);
      if (open) {
        expect(after).toMatchObject({ sourceStatus: 'current' });
        const source = captured.sources[0]!;
        if (!('records' in source))
          throw new Error('Expected retained records');
        expect(source.records.map(row => row.id).sort()).toEqual(
          [original.id, used.id].sort(),
        );
        const opened = await openSavedRecordSource(
          source,
          closedAnswerData(f),
          signal,
        );
        expect(
          opened.status === 'available' &&
            opened.document.sourceKind === 'personal_record' &&
            opened.document.records.map(item => item.record.id).sort(),
        ).toEqual([original.id, used.id].sort());
      }
      expect(await presentation(f)).toMatchObject({
        answer: 'Answer from the used excerpt',
      });
      if (mutation.startsWith('unused') || mutation === 'question delete')
        expect(await f.repository.get('evidence_span', used.id)).toEqual(used);
      if (mutation === 'question delete')
        expect(await f.repository.get('source_record', original.id)).toEqual(
          original,
        );
    } finally {
      f.close();
    }
  },
);
test.each([0, 1])(
  'an exact saved recording citation follows only its used sentence, correction %s',
  async n => {
    const f = await setup();
    try {
      await saveRecording(f);
      const used = evidenceSpan(
        'used-recording-span',
        recording,
        sentenceId(0),
      );
      await f.repository.put('appointment', appointment);
      await f.repository.put('evidence_span', used);
      await f.repository.put(
        'evidence_span',
        evidenceSpan('unused-recording-span', recording, sentenceId(1)),
      );
      await f.repository.put(
        'visit_question',
        question('saved-recording-question', appointment.id, 1, [used.id]),
      );
      const { citation, registry } = await restoredCitation(f);
      const { sources } = captureConversationSources([citation], registry);
      const source = sources[0]!;
      expect(
        'records' in source && source.records.map(row => row.id).sort(),
      ).toEqual([recording, used.id, sentenceId(0)].sort());
      await f.save('answer', {
        answer: 'Answer from the used recording excerpt',
        citations: [source.reference],
        sources,
      });
      expect(await read(f)).not.toBeNull();
      await correctSentence(f, n);
      expect((await read(f)) !== null).toBe(n === 1);
      expect(await presentation(f)).toMatchObject({
        answer: 'Answer from the used recording excerpt',
      });
    } finally {
      f.close();
    }
  },
);
