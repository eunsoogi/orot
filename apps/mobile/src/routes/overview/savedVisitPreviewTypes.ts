import type { Appointment } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServiceTypes';
import type { RestoredSavedVisitQuestions } from '../../aiFeatures/integration/savedVisitQuestionTypes';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';

export type Published = {
  readonly appointment: Appointment;
  readonly controller: AbortController;
} & (
  | { readonly status: 'empty' }
  | {
      readonly status: 'unavailable';
      readonly message?: string;
      readonly retryable?: boolean; // a transient read failure
    }
  | {
      readonly status: 'populated';
      readonly saved: RestoredSavedVisitQuestions;
    }
);
export type PreviewInput = {
  readonly appointment: Appointment | null;
  readonly active: boolean;
  readonly actionsCurrent?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly loadSaved?: AiFeatureServices['loadSavedVisitQuestions'];
};
