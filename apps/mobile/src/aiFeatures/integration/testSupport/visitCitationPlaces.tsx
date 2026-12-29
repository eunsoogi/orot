import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useState, type ReactElement } from 'react';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import {
  appointment,
  now,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitAppointmentRevision } from '../../../agent/visitQuestions/visitAppointmentRevision';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import { theme } from '../../../nextVisitQuestions/testSupport/fixtures';
import type { NextVisitQuestion } from '../../../nextVisitQuestions/types';
import { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { ConversationVisitQuestionCard } from '../ConversationVisitQuestionCard';
import { createDailyReportSourceRouting } from '../dailyReportSources';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { NextVisitQuestionsRoute } from '../NextVisitQuestionsRoute';
import { restoreConversationArtifact } from '../restoreConversationArtifact';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import type { VisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { createRetainedVisitTurnFixture } from './visitConversationParityFixture';

const cards = ['Conversation', 'Overview'] as const;
/** The three paths to a Visit Questions citation, with every screen on which a
 * person can press it. */
export const citationPaths = {
  'new question': cards,
  'restored card': cards,
  'saved question': [...cards, 'standalone'],
} as const;
export type CitationPath = keyof typeof citationPaths;
export const citationPathNames = Object.keys(citationPaths) as CitationPath[];
type Screen = (typeof citationPaths)[CitationPath][number];
type Question = NextVisitQuestion<VisitQuestionEvidenceItem>;
type Open = (reference: EvidenceReference) => void;

const signal = () => new AbortController().signal;

/** Synthetic questions with one citation, as a new result, as a card restored
 * from the archive and as a saved question. All three are read before the test
 * changes the cited source, and a press opens the real source screen. */
export async function openCitationPlaces(
  kind: 'meal' | 'photo',
  model?: { readonly providerId: string; readonly modelId: string },
) {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
  const fx = await createRetainedVisitTurnFixture(kind, model);
  const [candidate] = fx.artifact.visitQuestions.candidates;
  const live = fx.register(
    fx.cited,
    async s => !s.aborted && (await fx.validate(fx.cited)),
  );
  const question = { ...candidate!, citations: [fx.cited] } as Question;
  await saveReviewedVisitQuestions({
    appointmentId: appointment.id,
    expectedAppointmentRevision: visitAppointmentRevision(appointment),
    repository: fx.records,
    questions: [question],
    expectedSavedQuestions: [],
    evidence: {
      batch: { items: fx.items, coverage: [], conflicts: [] },
      metadataByCitation: fx.metadata,
      memoryStatus: 'not_searched',
    },
    revalidateEvidence: async () => true,
    now,
  });
  const restoredRegistry = new LocalEvidenceReferenceRegistry();
  const restored = await restoreConversationArtifact({
    id: fx.turnId,
    storage: fx.storage,
    registry: restoredRegistry,
    data: fx.data,
    signal: signal(),
  });
  const savedRegistry = new LocalEvidenceReferenceRegistry();
  const saved = await loadSavedVisitQuestionState({
    appointmentId: appointment.id,
    records: fx.records,
    registry: savedRegistry,
    data: fx.data,
  });
  if (saved.status !== 'ready') throw new Error('The saved list is not ready.');
  const at = (
    registry: LocalEvidenceReferenceRegistry,
    questions: readonly unknown[],
  ) => ({
    registry,
    questions: questions as readonly Question[],
    reference: (questions as readonly Question[])[0]!.citations[0]!,
    readSource: createDailyReportSourceRouting({
      registry,
      data: async () => fx.data,
      report: { lookup: jest.fn() },
    }).readSource,
  });
  const paths = {
    'new question': at(fx.registry, [{ ...question, citations: [live] }]),
    'restored card': at(restoredRegistry, restored!.visitQuestions!.candidates),
    'saved question': at(savedRegistry, saved.questions),
  };

  async function surface(name: CitationPath, on: Screen, open: Open) {
    const path = paths[name];
    const services = {
      resolveSource: path.registry.resolve.bind(path.registry),
      registerVisitQuestionSource: (item: EvidenceItem) => item,
    };
    if (on === 'standalone')
      return (
        <NextVisitQuestionsRoute
          {...services}
          onBack={jest.fn()}
          onOpenProviderSelection={jest.fn()}
          onOpenSource={open}
          onRouteStateChange={jest.fn()}
          resolveSelectedAi={async () => ({ status: 'unavailable' })}
          confirmConsent={async () => false}
          selectedAiRevision={0}
          loadSavedVisitQuestions={async () => saved}
          operations={
            {
              loadAppointment: async () => appointment,
            } as unknown as VisitQuestionRouteOperations
          }
        />
      );
    const store = createConversationSessions();
    const sessionId = store.getSnapshot().activeId!;
    const isSaved = name === 'saved question';
    store.setDraft(sessionId, 'Synthetic request');
    await store.send(sessionId, async () => ({
      status: 'answer',
      answer: 'Synthetic answer',
      citations: [],
      visitQuestions: {
        appointment,
        review: createInlineVisitReview(
          'synthetic-turn',
          isSaved ? path.questions : [],
          isSaved ? [] : path.questions,
          [],
        ),
        validateSource: async () => false,
      },
    }));
    return (
      <ConversationVisitQuestionCard
        message={store.getSnapshot().sessions[0]!.messages[1]!}
        sessionId={sessionId}
        store={store}
        operations={{} as VisitQuestionRouteOperations}
        services={services}
        onOpenSource={open}
        onRegenerate={jest.fn()}
        theme={theme}
        presentation={on === 'Overview' ? 'overview-widget' : undefined}
      />
    );
  }

  return {
    ...fx,
    database: fx.f.archive,
    paths,
    /** Draws the question, presses its citation and waits for the result. */
    async press(name: CitationPath, on: Screen = 'Conversation') {
      let show: Open = () => {};
      const drawn = await surface(name, on, reference => show(reference));
      const { readSource } = paths[name];
      function Place({ children }: { readonly children: ReactElement }) {
        const [reference, setReference] = useState<EvidenceReference>();
        show = setReference;
        return reference ? (
          <EvidenceSourceDetailScreen
            reference={reference}
            readSource={readSource}
            onBack={jest.fn()}
          />
        ) : (
          children
        );
      }
      const view = await render(<Place>{drawn}</Place>);
      await fireEvent.press(await screen.findByTestId('next-visit-source-0-0'));
      await waitFor(() => expect(shownSource()).not.toBe('reading'));
      return view;
    },
    close() {
      fx.f.close();
      clock.mockRestore();
    },
  };
}

/** What the source screen says about the pressed source. */
export const shownSource = () =>
  (['content', 'missing', 'changed', 'retry'] as const).find(part =>
    screen.queryByTestId(`ai-feature-source-${part}`),
  ) ?? 'reading';

/** Every line that the open source shows, in order. */
export function shownLines(
  node = screen.getByTestId('ai-feature-source-content'),
) {
  const lines: string[] = [];
  const visit = (children: typeof node.children) => {
    for (const child of children)
      if (typeof child === 'string') lines.push(child);
      else visit(child.children);
  };
  visit(node.children);
  return lines;
}
