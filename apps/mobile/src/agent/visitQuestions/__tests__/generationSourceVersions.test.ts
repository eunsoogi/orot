import { VisitQuestionGenerationSchema } from '@orot/domain';
import { installFingerprint } from '../../../storage/testSupport/vectorStore';
import { captureQuestionGeneration } from '../generationMetadata';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { candidate, citation } from '../testSupport/persistenceFixtures';

beforeEach(installFingerprint);

const answer = (id: string, revision = 'revision-1') =>
  ({
    ...{ sourceKind: 'generated_artifact', reviewState: 'unreviewed' },
    ...{ sourceId: id, evidenceId: id, effectiveTime: null, content: id },
    ...{ sourceRevision: revision, evidenceRevision: revision },
    locator: { kind: 'generated_artifact', type: 'conversation_turn' },
  }) as VisitQuestionEvidenceItem;

const capture = async (
  citations: readonly VisitQuestionEvidenceItem[],
  generatedArtifactContext: readonly VisitQuestionEvidenceItem[] = [],
) =>
  (
    await captureQuestionGeneration(
      { ...candidate, citations: [...citations], generatedArtifactContext },
      [],
    )
  ).sources;

test('records an AI result that was both cited and read once, in cited order', async () => {
  const read = Array.from({ length: 8 }, (_, index) => answer(`turn-${index}`));
  const sources = await capture([read[5]!, citation], [...read, ...read]);
  expect(sources.map(source => source.sourceId)).toEqual([
    'turn-5',
    citation.sourceId,
    ...['turn-0', 'turn-1', 'turn-2', 'turn-3', 'turn-4', 'turn-6', 'turn-7'],
  ]);
});

test('keeps other excerpts and versions of one source as their own entries', async () => {
  const sources = await capture(
    [
      citation,
      { ...citation, evidenceId: 'other-excerpt' },
      { ...citation, evidenceRevision: 'other-excerpt-text' },
    ],
    [
      answer('turn', 'before-edit'),
      answer('turn', 'after-edit'),
      { ...answer('turn', 'after-edit'), sourceRevision: 'other-source' },
    ],
  );
  expect(sources).toHaveLength(6);
  expect(new Set(sources.map(source => JSON.stringify(source))).size).toBe(6);
});

test.each(['first', 'second'])(
  'keeps the undated document mark when only the %s copy shows it',
  async place => {
    const undated = {
      ...citation,
      content: `medical_document: ${JSON.stringify({
        title: 'synthetic-checkup.pdf',
        ...{ examDate: null, examDateStatus: 'unknown', lines: ['합성 문장'] },
      })}`,
    };
    const copies = [undated, citation];
    const sources = await capture(
      place === 'first' ? copies : copies.reverse(),
    );
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ examDateUnknown: true });
  },
);

test('reads a row saved earlier with a repeated version as it was stored', async () => {
  const [source] = await capture([citation]);
  const stored = { version: 1, caveats: [], sources: [source!, source!] };
  expect(VisitQuestionGenerationSchema.parse(stored)).toEqual(stored);
});
