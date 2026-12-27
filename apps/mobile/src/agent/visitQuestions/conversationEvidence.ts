/**
 * Conversation photo observations and recorded meals as visit-question
 * evidence. Each one is a personal_record item without a record row: its
 * locator carries the typed source, so a save can reload and check it, and a
 * saved question keeps the dated label. No image, path or file reaches here.
 */
import {
  VisitQuestionConversationSourceSchema,
  type VisitQuestionConversationSource,
} from '@orot/domain';
import type { JsonValue } from '@orot/model-runtime';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  conversationPhotoModelText,
  mealRecordModelText,
} from '../../healthEvidence/conversationEvidenceText';
import type {
  PhotoObservation,
  PhotoSource,
} from '../../healthEvidence/conversationImageObservations';
import type { prepareMealRecordReader } from '../../healthEvidence/mealRecordEvidence';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import type { VisitQuestionEvidenceItem } from './taskContract';

type Source = VisitQuestionConversationSource;
type MealReader = NonNullable<
  Awaited<ReturnType<typeof prepareMealRecordReader>>
>;
export type MealEvidence = NonNullable<Awaited<ReturnType<MealReader>>>;
export type MealFact = MealEvidence['modelFacts'][number];

/** Production reads of the photo archive and meal rows behind a citation. */
export type VisitConversationSourcePort = {
  validate(source: Source): Promise<boolean>;
  reload(source: Source): Promise<VisitQuestionEvidenceItem | undefined>;
  /** Whether a source that does not reload is still stored, so it changed. */
  exists(source: Source): Promise<boolean>;
};

const LOCATOR = 'visit_conversation_source';

/** A sent photo keeps its attachment identity; a meal keeps its row revision. */
export function photoSource(
  source: PhotoSource,
  observation: PhotoObservation,
): Source {
  return {
    kind: 'conversation_photo',
    id: `${source.replyId}#${source.position}`,
    revision: 'sent-jpeg-v1',
    occurredAt: source.submittedAt,
    label: source.label,
    observation: observation.visualObservation,
  };
}

export function mealSource(
  fact: MealFact,
  source: MealEvidence['sources'][number],
): Source {
  return {
    kind: 'meal_record',
    id: source.id,
    revision: fingerprint({ ...fact, occurredAt: source.occurredAt }),
    occurredAt: source.occurredAt,
    label: source.label,
  };
}

/** The model sees the dated, bounded text only. No path, image or file.
 * Without its current meal fact, a saved meal citation shows its label. */
export function conversationSourceItem(
  source: Source,
  meal?: MealFact,
): VisitQuestionEvidenceItem {
  const content =
    source.kind === 'conversation_photo'
      ? conversationPhotoModelText(source.label, source.observation)
      : meal
        ? mealRecordModelText(meal)
        : source.label;
  const id = `${source.kind}:${source.id}`;
  return {
    sourceKind: 'personal_record',
    sourceId: id,
    sourceRevision: source.revision,
    evidenceId: id,
    evidenceRevision: fingerprint(content),
    locator: { kind: LOCATOR, version: 1, source } as unknown as JsonValue,
    effectiveTime: source.occurredAt,
    reviewState: 'unknown',
    content,
  };
}

export function parseConversationLocator(locator: JsonValue) {
  if (typeof locator !== 'object' || locator === null || Array.isArray(locator))
    return undefined;
  const value = locator as Record<string, JsonValue>;
  if (value.kind !== LOCATOR || value.version !== 1) return undefined;
  const parsed = VisitQuestionConversationSourceSchema.safeParse(value.source);
  return parsed.success ? parsed.data : undefined;
}

export function conversationMetadata(
  source: Source,
): VisitQuestionEvidenceMetadata {
  return {
    sourceRecordIds: [],
    sourceRecordRevisions: [],
    sourceDates: [],
    conversationSource: source,
  };
}
