import type { EvidenceItem } from '@orot/agent-runtime';
import type { SavedQuestionReadFailureReason } from '../../nextVisitQuestions/savedQuestionRecovery';

export interface RestoredVisitQuestion {
  readonly identity: { readonly id: string; readonly expectedRevision: string };
  readonly kind?: 'confirmed_fact' | 'clarification';
  readonly legacySource?: { readonly id: string; readonly revision: string };
  readonly questionText: string;
  readonly rationale: string;
  readonly priority: 'routine' | 'important';
  readonly position: number;
  readonly citations: readonly EvidenceItem[];
  readonly generatedArtifactContext?: readonly EvidenceItem[];
  /** Local ids of cited documents saved without a confirmed exam date; never shown. */
  readonly undatedDocumentIds?: readonly string[];
}

export interface RestoredSavedVisitQuestions {
  readonly appointmentId: string;
  /** Display-only latest instant from every question in the verified group. */
  readonly savedQuestionGroupCreatedAt?: string;
  readonly presentationOwnerCurrent?: () => boolean;
  /** Display-only: never copy saved dates into editable/generated question objects. */
  readonly savedAppointmentDates?: ReadonlyMap<string, string>;
  readonly questions: readonly RestoredVisitQuestion[];
  readonly caveats: readonly import('../../nextVisitQuestions/types').EvidenceCaveat[];
  /** Saved app-written lines about Conversation photos or meals not used. */
  readonly localNotices?: readonly string[];
  /** Explains which source locations and generated metadata are absent from persisted questions. */
  readonly restorationNotice: string;
  /** True when source availability needs attention, not merely historical metadata absence. */
  readonly restorationWarning?: boolean;
  /** Conversations whose previous AI results the questions rest on; hiding
   * or restoring one of them is a change to this result. */
  readonly generatedSessions?: readonly string[];
  /** Maps a displayed citation alias back to its local source reference, in
   * memory only, so a committed deletion can be matched without a read. */
  readonly resolveCitation?: (
    reference: EvidenceItem,
  ) => import('@orot/agent-runtime').EvidenceReference | undefined;
}

export type SavedVisitQuestionsLoadState =
  | ({ readonly status: 'ready' } & RestoredSavedVisitQuestions)
  | {
      readonly status: 'error';
      readonly appointmentId: string;
      readonly questions: readonly [];
      readonly message: string;
      /** Closed reason code lets callers offer recovery without exposing stored text. */
      readonly failureReason: SavedQuestionReadFailureReason;
    };
