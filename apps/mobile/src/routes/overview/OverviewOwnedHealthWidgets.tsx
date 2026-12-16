import { useCallback, useState } from 'react';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { useArchivedCitationOpen } from '../../ragConversation/useArchivedCitationOpen';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { OverviewSourceNavigation } from './overviewSourceNavigation';

type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;

const openDatabase: SecureDatabase['openLocalAgentMemoryDatabase'] = () =>
  require('../../storage/secureDatabase').openLocalAgentMemoryDatabase();
const isCurrentDatabase: SecureDatabase['isCurrentLocalAgentMemoryDatabase'] =
  owner =>
    require('../../storage/secureDatabase').isCurrentLocalAgentMemoryDatabase(
      owner,
    );

type Owner = Pick<OverviewSourceNavigation, 'onOpenSource'> & {
  readonly active: boolean;
  readonly ownership?: NavigationRouteOwnership;
  readonly actionsCurrent?: () => boolean;
  readonly store: ConversationSessions;
  readonly services: Pick<AiFeatureServices, 'sendRagMessage'>;
  readonly isCurrent: () => boolean;
};

/** At a Glance owns only the Disease Possibility report here. Health Record
 * Summary was removed: its slot is the Health Pattern Finder launcher, so this
 * owner starts no read that exists only for a saved summary. Saved summaries
 * stay readable from Records and their conversations. */
export function useOverviewOwnedHealthWidgets(owner: Owner) {
  const [failed, setFailed] = useState(false);
  const onLinkError = useCallback(() => setFailed(true), []);
  const artifact = useOverviewPossibilityArtifact({
    store: owner.store,
    active: owner.active,
    ownership: owner.ownership,
    isCurrent: owner.isCurrent,
    actionsCurrent: owner.actionsCurrent,
    openDatabase,
    prepareDatabase: ensureConversationArtifactSchema,
    isCurrentDatabase,
    send: owner.services.sendRagMessage,
  });
  const target =
    artifact.state === 'ready'
      ? artifact.detail.conversationSources?.target
      : undefined;
  const canOpenPossibilitySource = () =>
    artifact.state === 'ready' &&
    artifact.canAct() &&
    artifact.detail.possibilityOriginalCurrent?.() !== false;
  const open = useArchivedCitationOpen(
    target && !('standaloneSummaryRevision' in target) ? target : undefined,
    owner.onOpenSource,
    onLinkError,
    canOpenPossibilitySource,
  );
  return {
    possibilityReceipt:
      !artifact.settledForHandoff || artifact.state === 'loading'
        ? undefined
        : artifact.state === 'ready'
          ? ('ready' as const)
          : artifact.state === 'error'
            ? ('unavailable' as const)
            : ('verified-empty' as const),
    possibilitySavedDate:
      artifact.state === 'ready'
        ? artifact.detail.savedReportCreatedAt
        : undefined,
    possibilitySettled: artifact.settledForHandoff,
    possibilitySettledWithoutArchiveLease: artifact.settledWithoutArchiveLease,
    possibility: owner.active ? (
      <>
        <OverviewPossibilityArtifact
          artifact={artifact}
          verifiedEmptyAnalysis={
            artifact.state === 'empty' &&
            artifact.settledForHandoff &&
            !artifact.settledWithoutArchiveLease
          }
          onOpenCitation={(selection, citation) => {
            if (selection.target !== target || !canOpenPossibilitySource())
              return;
            setFailed(false);
            return open(citation);
          }}
        />
        {failed ? (
          <AppText accessibilityRole="alert">
            {t('ragConversation.conversation.sourceOpenFailed')}
          </AppText>
        ) : null}
      </>
    ) : undefined,
  };
}
