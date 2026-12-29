import { screen } from '@testing-library/react-native';
import type { EvidenceBatch } from '@orot/agent-runtime';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import type {
  SyntheticVisitReply,
  VisitModelKind,
} from '../../../routes/overview/testSupport/syntheticVisitReplies';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { guardedVisitHealth, launchVisitCard } from './visitCardLaunch';
import { visitEarlierResultModel } from './visitEarlierResultModel';
import { selectedModel } from './visitRegenerationModel';
import {
  seedVisitRegenerationRecords,
  type VisitRecordAmounts,
} from './visitRegenerationRecords';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

/** Presses the real At a Glance button once over SQLite rows and returns what
 * the person sees. Only model replies, the meal grant and the photo
 * description are synthetic. */
export async function createVisitQuestionsBesideEarlierResults(input: {
  readonly model: VisitModelKind;
  readonly rows: VisitRecordAmounts & { readonly earlier: number };
  readonly saved?: boolean;
  /** Pages of the list that the model reads. All of them by default. */
  readonly pages?: number;
  /** Replaces the drafted questions as the last reply. */
  readonly answer?: SyntheticVisitReply;
  /** Runs after each page was read and returns what the run receives. */
  readonly onPage?: (
    page: EvidenceBatch,
    storage: Storage,
  ) => EvidenceBatch | Promise<EvidenceBatch>;
}) {
  const { onPage } = input;
  const rows = { meals: 0, photo: false, ...input.rows };
  const seeded = await visitHealthFixture('sleep');
  const health = guardedVisitHealth(seeded);
  const storage = createConversationArtifactStorage(health.database);
  await seedVisitRegenerationRecords(health.database, storage, rows);
  if (input.saved) await seeded.save();
  const savedBefore = await health.records.list('visit_question');
  const model = visitEarlierResultModel(
    rows,
    input.pages ?? Math.ceil(rows.earlier / 8),
    input.answer,
  );
  installExecutionPhases();
  let ids = 0;
  const app = await launchVisitCard(
    health,
    storage,
    selectedModel(input.model, model),
    () => `visit-${++ids}`,
    onPage && (page => onPage(page, storage)),
  );
  try {
    const outcome = await app.press();
    // Read before the card unmounts.
    const card = JSON.stringify(screen.toJSON());
    expect(await health.records.list('visit_question')).toEqual(savedBefore);
    return { outcome, card, unread: model.unread() };
  } finally {
    await app.leave();
    seeded.close();
  }
}

/** For each new question, how many earlier results it was made beside. */
export function earlierResultsBesideDrafts(outcome: RagConversationOutcome) {
  if (outcome.status !== 'answer') throw new Error(JSON.stringify(outcome));
  return outcome
    .visitQuestions!.review.items.filter(item => item.origin !== 'saved')
    .map(item => item.question.generatedArtifactContext?.length ?? 0);
}
