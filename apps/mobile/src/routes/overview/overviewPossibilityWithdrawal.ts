import { useMemo } from 'react';
import type { SqlDatabase } from '@orot/storage';
import { type SourceDeletionDetails } from '../../storage/localDataClearEvents';
import type { ConversationVisibilityChange } from '../../storage/conversationVisibilityEvents';
import { protectedDatabaseOwnerIdentity } from '../../storage/protectedReadEpoch';
import { shownReportPresence } from './shownReportPresence';

export type PossibilityWithdrawal =
  'evidence-deleted' | 'conversation-hidden' | 'linked-material-deleted';
type Witness = Readonly<{
  database: SqlDatabase;
  owner: object;
  session: number;
  artifact: string;
  conversation: string;
  namesAncestor: ReturnType<typeof shownReportPresence>['namesAncestor'];
}>;
type Candidate = Witness & { readonly reason?: PossibilityWithdrawal };

export function useOverviewPossibilityWithdrawal() {
  return useMemo(createOverviewPossibilityWithdrawal, []);
}

/** Observe only this view's last exact protected read. A commit may explain a
 * later positively empty read, but never gives permission to read or paint. */
export function createOverviewPossibilityWithdrawal() {
  let shown: Witness | undefined;
  let candidate: Candidate | undefined;
  let confirmed: Candidate | undefined;
  const clear = () => {
    shown = undefined;
    candidate = undefined;
    confirmed = undefined;
  };
  return {
    clear,
    source(details: SourceDeletionDetails | undefined) {
      if (!shown || details?.databaseOwner !== shown.owner) return;
      const root = details.removedCatalogArtifactId;
      const withdrawn =
        details.artifactIds?.has(shown.artifact) === true ||
        details.scopedDerivedDeletion?.invalidatedArtifactIds?.has(
          shown.artifact,
        ) === true;
      if (!withdrawn) return;
      const linked =
        details.catalogRemoval === true &&
        root !== undefined &&
        details.artifactIds?.has(root) === true &&
        shown.namesAncestor(root);
      candidate = {
        ...shown,
        reason: linked
          ? 'linked-material-deleted'
          : details.catalogRemoval
            ? undefined
            : 'evidence-deleted',
      };
      confirmed = undefined;
    },
    visibility(
      conversation?: string,
      change?: ConversationVisibilityChange,
      databaseOwner?: object,
    ) {
      if (
        change === 'restored' &&
        ((candidate?.conversation === conversation &&
          candidate?.owner === databaseOwner) ||
          (confirmed?.conversation === conversation &&
            confirmed?.owner === databaseOwner))
      )
        clear();
      if (
        change === 'hidden' &&
        shown &&
        shown.conversation === conversation &&
        shown.owner === databaseOwner
      ) {
        candidate = { ...shown, reason: 'conversation-hidden' };
        confirmed = undefined;
      }
    },
    read(database: SqlDatabase, session: number) {
      const presence = shownReportPresence(database);
      let selected: { conversation: string; artifact: string } | undefined;
      return {
        stamp(artifactId?: string, createdAt?: string) {
          // Only an exact committed withdrawal can retire a live stamp. The
          // existing protected search re-proves empty or selects a valid successor.
          if (
            candidate &&
            candidate.session === session &&
            candidate.owner === protectedDatabaseOwnerIdentity(database) &&
            candidate.artifact === artifactId
          )
            return undefined;
          return artifactId && createdAt
            ? { artifactId, createdAt }
            : undefined;
        },
        observeShown(conversation: string, artifact: string) {
          presence.showArtifact(artifact);
          selected = { conversation, artifact };
        },
        settle(hasDetail: boolean) {
          const owner = protectedDatabaseOwnerIdentity(database);
          if (hasDetail) {
            clear(); // A valid successor always wins, including an older report.
            if (owner && selected)
              shown = {
                database,
                owner,
                session,
                ...selected,
                namesAncestor: presence.namesAncestor,
              };
          } else {
            shown = undefined;
            if (
              candidate &&
              owner &&
              candidate.owner === owner &&
              candidate.session === session
            )
              confirmed = candidate;
            else confirmed = undefined;
            candidate = confirmed;
          }
          return hasDetail && !selected ? undefined : presence;
        },
      };
    },
    reason(
      session: number | undefined,
      current: (database: SqlDatabase) => boolean,
    ) {
      if (
        confirmed &&
        confirmed.session === session &&
        current(confirmed.database)
      )
        return confirmed.reason;
      return undefined;
    },
  };
}
