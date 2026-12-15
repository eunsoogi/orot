import { render, screen } from '@testing-library/react-native';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import {
  addMeal,
  runVisit,
} from '../testSupport/visitConversationEvidenceFixture';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { presentEvidenceSource } from '../evidenceSourcePresentation';
import { savedConversationCitations } from '../savedVisitQuestionConversationSources';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';

const signal = () => new AbortController().signal;

/** One synthetic photo and one meal cited by new visit questions. */
async function cited() {
  const f = await openPhotoAnalysis();
  await f.approve('analysis', true);
  await f.add('1', [firstJPEG]);
  await addMeal(f);
  const run = await runVisit(f);
  const sources = [...run.metadata.values()].map(m => m.conversationSource!);
  return { f, run, sources };
}

test('a saved photo citation opens to its label and kept description, and a deleted photo reads as missing', async () => {
  const { f, sources } = await cited();
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    const [photo, meal] = savedConversationCitations(sources, registry);
    const reads = f.read.mock.calls.length;
    const sends = f.photo.startPhotoResponse.mock.calls.length;
    const opened = await registry.readSource(photo!, signal());
    expect(opened.status).toBe('available');
    // Opening reuses the description saved with the result: no image is read
    // and no model is asked to describe it again.
    expect(f.read.mock.calls.length).toBe(reads);
    expect(f.photo.startPhotoResponse.mock.calls.length).toBe(sends);
    if (opened.status !== 'available') return;
    const [section] = presentEvidenceSource(opened.document);
    expect(section!.title).toBe('대화 사진');
    expect(section!.rows[0]!.value).toBe(sources[0]!.label);
    expect(section!.rows[1]!.value).toMatch(/진단이나 검사 결과가 아니에요/);
    expect(section!.hero?.body).toBe('손등의 붉은 부위');
    // No image bytes or file paths reach the displayed source.
    expect(JSON.stringify(opened.document)).not.toMatch(
      new RegExp(`${firstJPEG.slice(0, 24)}|private|file:`),
    );
    const read = await registry.readSource(meal!, signal());
    expect(read.status).toBe('available');
    if (read.status !== 'available') return;
    const [menu] = presentEvidenceSource(read.document);
    expect(menu!.title).toBe('식단 기록');
    expect(menu!.rows.map(row => row.label)).toEqual(['식사 시간', '끼니']);
    expect(menu!.hero?.body).toContain('김치찌개');
    expect(JSON.stringify(menu)).not.toMatch(/kcal|칼로리/);
    await f.remove('1');
    expect(await registry.readSource(photo!, signal())).toEqual({
      status: 'missing',
    });
  } finally {
    f.close();
  }
});

test('a photo cited during review opens through the visit source service', async () => {
  const { f, run } = await cited();
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    const service = createVisitQuestionSourceService(registry, async () => {
      throw new Error('A Conversation source has no record row to load.');
    });
    const item = service.registerVisitQuestionSource(
      run.items[0]!,
      async () => true,
    );
    const opened = await registry.readSource(item, signal());
    expect(opened).toMatchObject({
      status: 'available',
      document: {
        sourceKind: 'conversation_evidence',
        source: { kind: 'conversation_photo' },
      },
    });
  } finally {
    f.close();
  }
});

test('the source screen shows a saved photo citation instead of an unavailable source', async () => {
  const { f, sources } = await cited();
  try {
    const registry = new LocalEvidenceReferenceRegistry();
    const [photo] = savedConversationCitations(sources, registry);
    await render(
      <EvidenceSourceDetailScreen
        reference={photo!}
        onBack={() => {}}
        readSource={(reference, current) =>
          registry.readSource(reference, current)
        }
      />,
    );
    expect(await screen.findByText('손등의 붉은 부위')).toBeTruthy();
    expect(screen.getByText(sources[0]!.label)).toBeTruthy();
    expect(screen.queryByTestId('ai-feature-source-unavailable')).toBeNull();
  } finally {
    f.close();
  }
});
