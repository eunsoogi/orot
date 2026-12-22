import '../../../test-support/mocks/conversationExecution';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import {
  savedAnswer,
  withSavedReports,
} from '../testSupport/savedReportsOverOneRecord';

type Fixture = Parameters<Parameters<typeof withSavedReports>[0]>[0];

type Parent = 'generated_conversation' | 'generated_summary';
const parents: [Parent, string, string][] = [
  ['generated_conversation', 'typed', 'conversation_turn'],
  ['generated_summary', 'health-summary', 'symptom_summary'],
];

/** A report that was built only on another saved AI result. */
async function saveChild(
  f: Fixture,
  [kind, id, type]: [Parent, string, string],
) {
  const revision = fingerprint(
    kind === 'generated_summary'
      ? await f.summaryStorage.read(id)
      : await f.storage.read(id),
  );
  const reference = {
    sourceKind: 'generated_artifact' as const,
    sourceId: id,
    evidenceId: id,
    sourceRevision: revision,
    evidenceRevision: revision,
    reviewState: 'unreviewed' as const,
    locator: { kind: 'generated_artifact', type },
    effectiveTime: null,
  };
  await f.save('child', {
    answer: savedAnswer,
    entryIntent: 'possibilities',
    sources: [{ kind, id, revision, reference }],
    citations: [reference],
  });
}
const edit = (f: Fixture) =>
  f.repository.put('health_observation', {
    ...f.inside,
    provenance: { ...f.inside.provenance, origin: 'derived' },
  });

test.each(parents)(
  'a report built on a %s stays, and its link opens that result as saved',
  (...parent) =>
    withSavedReports(
      async f => {
        await saveChild(f, parent);
        await edit(f);
      },
      async opened => {
        expect(await opened.conversation('child')).toMatchObject({
          answer: savedAnswer,
        });
        expect(await opened.tapFirstSource('child')).toMatchObject({
          status: 'available',
          document: { metadata: { id: parent[1] }, sourceStatus: 'unknown' },
        });
        // No tool can read the child or pass the edited parent on.
        const registry = new LocalEvidenceReferenceRegistry();
        const catalog =
          await opened.data.conversationArtifactDiscovery!(registry);
        expect(await catalog.read('child').catch(() => null)).toBeNull();
      },
    ),
);

test.each(parents)(
  'removing the source keeps a report built on a %s',
  (...parent) =>
    withSavedReports(
      async f => {
        await saveChild(f, parent);
        await f.repository.delete('health_observation', f.inside.id);
      },
      async opened => {
        expect(await opened.conversation('child')).not.toBeNull();
        // Kept for display only, as after an edit.
        expect(await opened.storage.read('child').catch(() => null)).toBeNull();
      },
    ),
);

test('opening an existing database replaces the rule that removed edited reports', () =>
  withSavedReports(
    async f => {
      const trigger = async () =>
        String(
          (
            await f.db.execute(
              "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'summary_generated_parent_invalidated'",
            )
          ).rows[0]?.sql,
        );
      const current = await trigger();
      await f.db.execute('DROP TRIGGER summary_generated_parent_invalidated');
      await f.db.execute(
        'CREATE TRIGGER summary_generated_parent_invalidated AFTER INSERT ON conversation_invalid_summaries BEGIN DELETE FROM symptom_summary_runs; END',
      );
      await createSymptomSummaryStorage(f.db).list();
      expect(await trigger()).toBe(current);
      await edit(f);
    },
    async opened => {
      expect(await opened.records('health-summary')).toMatch(/^\{/u);
    },
  ));
