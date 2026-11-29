import { useCallback, useState } from 'react';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { useArchivedCitationOpen } from '../../ragConversation/useArchivedCitationOpen';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;

// Keep encrypted storage off the render path until the current artifact reader is admitted.
const openDatabase = () =>
  require('../../storage/secureDatabase').openLocalAgentMemoryDatabase();
const isCurrentDatabase: SecureDatabase['isCurrentLocalAgentMemoryDatabase'] =
  owner =>
    require('../../storage/secureDatabase').isCurrentLocalAgentMemoryDatabase(
      owner,
    );

type Owner = Omit<OverviewHealthSummaryOwner, 'onLinkError'> & {
  readonly isCurrent: () => boolean;
};

export function useOverviewOwnedHealthWidgets(owner: Owner) {
  const [failed, setFailed] = useState(false);
  const onLinkError = useCallback(() => setFailed(true), []);
  const summary = useOverviewHealthSummaryArtifact({ ...owner, onLinkError });
  const artifact = useOverviewPossibilityArtifact({
    store: owner.store,
    active: owner.active,
    isCurrent: owner.isCurrent,
    openDatabase,
    isCurrentDatabase,
    send: owner.services.sendRagMessage,
  });
  const target =
    artifact.state === 'ready'
      ? artifact.detail.conversationSources?.target
      : undefined;
  const open = useArchivedCitationOpen(target, owner.onOpenSource, onLinkError);
  return {
    summary,
    possibility: owner.active ? (
      <>
        <OverviewPossibilityArtifact
          artifact={artifact}
          onOpenCitation={(selection, citation) => {
            if (
              !owner.isCurrent() ||
              selection.target !== target ||
              artifact.state !== 'ready' ||
              artifact.detail.possibilityOriginalCurrent?.() === false
            )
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
