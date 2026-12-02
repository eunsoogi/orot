import type { Appointment } from '@orot/domain';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { VisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { NextVisitQuestionsTheme } from '../../nextVisitQuestions/types';
import type { ConversationScreenProps } from '../../ragConversation/ConversationScreenProps';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

export interface OverviewVisitQuestionsOwner {
  readonly active: boolean;
  readonly actionsCurrent?: () => boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly appointment?: Appointment | null;
  readonly store: ConversationSessions;
  readonly prepare: ConversationScreenProps['prepareVisitQuestions'];
  readonly services: Pick<
    AiFeatureServices,
    'resolveSource' | 'registerVisitQuestionSource'
  >;
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly theme: NextVisitQuestionsTheme;
  readonly operations?: VisitQuestionRouteOperations;
}
