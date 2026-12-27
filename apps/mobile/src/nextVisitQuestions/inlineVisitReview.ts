import { createQuestionIdentity } from './questionIdentity';
import { copyQuestions, isValidReview } from './questionReview';
import { editedReviewEntry, type ReviewedQuestion } from './questionProblems';
import { committedReviewNotes } from './inlineReviewNotes';
import type { RefusedVisitQuestion } from '../agent/visitQuestions/saveRefusal';
import type { QuestionListNotes } from './questionListNotes';
import type {
  EvidenceCaveat,
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionUpdate,
} from './types';

export type StoredSaveOutcome = 'saved' | 'memory_pending';

export interface InlineVisitReview<T extends NextVisitEvidenceReference> {
  readonly ownerKey: string;
  readonly items: readonly (ReviewedQuestion<T> & {
    readonly origin: 'saved' | 'candidate';
  })[];
  readonly expectedSavedQuestions: readonly {
    readonly id: string;
    readonly revision: string;
  }[];
  /** The stored list in its order, which tells what another save would change. */
  readonly savedQuestions: readonly NextVisitQuestion<T>[];
  /** Stored outcome, retained across redraws; missing memory also survives edits. */
  readonly lastSave?: StoredSaveOutcome;
  readonly lastRefusedCount?: number;
  readonly caveats: readonly EvidenceCaveat[];
  /** Only a live generation supplies this provenance; cold candidates must not borrow saved-list caveats. */
  readonly generationMetadata?: import('./types').VisitQuestionGenerationMetadata;
  /** Caveats and notices stored with the saved rows; never those of new candidates. */
  readonly savedNotes?: QuestionListNotes;
}

export interface InlineVisitSelection<T extends NextVisitEvidenceReference> {
  readonly questions: readonly NextVisitQuestion<T>[];
  readonly expectedSavedQuestions: InlineVisitReview<T>['expectedSavedQuestions'];
  readonly caveats: readonly EvidenceCaveat[];
  readonly generationMetadata?: import('./types').VisitQuestionGenerationMetadata;
}

/** Create one operation-owned review; saved rows remain selected until explicitly changed. */
export function createInlineVisitReview<T extends NextVisitEvidenceReference>(
  ownerKey: string,
  saved: readonly NextVisitQuestion<T>[],
  candidates: readonly NextVisitQuestion<T>[],
  caveats: readonly EvidenceCaveat[],
  createId: () => string = createQuestionIdentity,
  generationCaveats?: readonly EvidenceCaveat[],
  generationNotices: readonly string[] = [],
): InlineVisitReview<T> {
  if (!ownerKey) throw new Error('A conversation review owner is required.');
  const expectedSavedQuestions = saved.map(question => {
    if (!question.identity?.id || !question.identity.expectedRevision)
      throw new Error(
        'The saved question list must be reloaded before review.',
      );
    return {
      id: question.identity.id,
      revision: question.identity.expectedRevision,
    };
  });
  const items = [
    ...copyQuestions(saved).map(question => ({
      question,
      origin: 'saved' as const,
      selected: true,
    })),
    ...copyQuestions(candidates).map(question => ({
      question: { ...question, identity: { id: createId() } },
      origin: 'candidate' as const,
      selected: false,
    })),
  ];
  const ids = items.map(item => item.question.identity!.id);
  if (
    ids.some(id => !id.trim() || id !== id.trim()) ||
    new Set(ids).size !== ids.length
  )
    throw new Error('Question identities must be unique.');
  return {
    ownerKey,
    items,
    expectedSavedQuestions,
    savedQuestions: copyQuestions(saved),
    caveats: [...caveats],
    ...(generationCaveats === undefined
      ? {}
      : {
          generationMetadata: {
            questionIds: items
              .filter(item => item.origin === 'candidate')
              .map(item => item.question.identity!.id),
            caveats: [...generationCaveats],
            ...(generationNotices.length
              ? { localNotices: [...generationNotices] }
              : {}),
          },
        }),
  };
}

/** Edits clear last-save feedback but cannot settle an outstanding memory write. */
function changedReview<T extends NextVisitEvidenceReference>(
  { lastSave, lastRefusedCount: _refused, ...state }: InlineVisitReview<T>,
  items: InlineVisitReview<T>['items'],
  retainPending = true,
): InlineVisitReview<T> {
  return {
    ...state,
    items,
    ...(retainPending && lastSave === 'memory_pending' ? { lastSave } : {}),
  };
}

export function inlineReviewToggle<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
  id: string,
): InlineVisitReview<T> {
  return changedReview(
    state,
    state.items.map(item =>
      item.question.identity?.id === id
        ? { ...item, selected: !item.selected }
        : item,
    ),
  );
}

export function inlineReviewUpdate<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
  id: string,
  update: NextVisitQuestionUpdate<T>,
): InlineVisitReview<T> {
  const { questionText, rationale, priority } = update;
  return changedReview(
    state,
    state.items.map(item =>
      item.question.identity?.id === id
        ? editedReviewEntry(item, {
            ...item.question,
            ...(questionText !== undefined ? { questionText } : {}),
            ...(rationale !== undefined ? { rationale } : {}),
            ...(priority !== undefined ? { priority } : {}),
          })
        : item,
    ),
  );
}

export function inlineReviewMove<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
  id: string,
  offset: -1 | 1,
): InlineVisitReview<T> {
  const index = state.items.findIndex(
    item => item.question.identity?.id === id,
  );
  const target = index + offset;
  if (index < 0 || target < 0 || target >= state.items.length) return state;
  const items = [...state.items];
  [items[index], items[target]] = [items[target]!, items[index]!];
  return changedReview(state, items);
}
/** Removing a saved row is explicit; an unselected saved row can still be restored before saving. */
export function inlineReviewRemove<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
  id: string,
): InlineVisitReview<T> {
  return changedReview(
    state,
    state.items.flatMap(item =>
      item.question.identity?.id !== id
        ? [item]
        : item.origin === 'saved'
          ? [{ ...item, selected: false }]
          : [],
    ),
  );
}
/** The empty selection never calls persistence and cannot be presented as saved. */
export function inlineReviewSelection<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
): InlineVisitSelection<T> | null {
  const questions = state.items
    .filter(item => item.selected)
    .map(item => item.question);
  return isValidReview(state.items)
    ? {
        questions: copyQuestions(questions),
        expectedSavedQuestions: state.expectedSavedQuestions,
        caveats: state.caveats,
        ...(state.generationMetadata
          ? { generationMetadata: state.generationMetadata }
          : {}),
      }
    : null;
}
/** Replace selected rows; unchecked candidates and typed refused questions stay editable. */
export function inlineReviewCommitted<T extends NextVisitEvidenceReference>(
  state: InlineVisitReview<T>,
  ownerKey: string,
  saved: readonly NextVisitQuestion<T>[],
  refused: readonly RefusedVisitQuestion[] = [],
  outcome: StoredSaveOutcome = 'saved',
): InlineVisitReview<T> {
  if (state.ownerKey !== ownerKey) return state;
  const reasons = new Map(refused.map(({ id, reason }) => [id, reason]));
  const stored = state.items.filter(
    item => item.selected && !reasons.has(item.question.identity!.id),
  );
  if (
    stored.length !== saved.length ||
    saved.some(
      (question, index) =>
        question.identity?.id !== stored[index]?.question.identity?.id ||
        !question.identity?.expectedRevision,
    )
  )
    throw new Error('The saved question response does not match this review.');
  let index = 0;
  const items = state.items.flatMap(item => {
    const refusal = reasons.get(item.question.identity!.id);
    if (refusal) return [{ ...item, refusal }];
    if (item.selected)
      return [
        { question: saved[index++]!, origin: 'saved' as const, selected: true },
      ];
    // With no stored rows, the save has not removed anything.
    return item.origin === 'candidate' || !saved.length ? [item] : [];
  });
  const next = changedReview(state, items, !saved.length);
  const refusal = refused.length ? { lastRefusedCount: refused.length } : {};
  if (!saved.length) return { ...next, ...refusal };
  return {
    ...next,
    ...refusal,
    ...(outcome === 'memory_pending' || !refused.length
      ? { lastSave: outcome }
      : {}),
    savedQuestions: copyQuestions(saved),
    savedNotes: committedReviewNotes({ ...state, items: stored }),
    expectedSavedQuestions: saved.map(question => ({
      id: question.identity!.id,
      revision: question.identity!.expectedRevision!,
    })),
  };
}
