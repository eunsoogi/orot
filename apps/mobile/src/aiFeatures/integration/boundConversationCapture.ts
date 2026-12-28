import {
  boundCaptureAuthorityUnchanged,
  ownsBoundCaptureAuthority,
} from './boundCaptureAuthority';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  readOwnedBoundParentRows,
  type BoundCaptureReadPhase,
} from '../../storage/conversationArtifactRead';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  prepareCaptureSources,
  type ConversationCaptureOwner,
} from './evidenceCaptureBatch';
import { stableEvidenceReference } from './stableEvidenceReference';
import { fingerprint } from './evidenceUtils';
import {
  combineCaptureFinalStatus,
  readOwnedCaptureRows,
  refuseCapturePreparation,
  type CaptureFinalStatus,
} from './captureFinalStatus';

/** Issued only by discovery's storage owner and explicitly supplied to binding.
 * The inner alias keeps its own native/summary/research/live validation; no graph
 * authority is transferred to it. Each outer fence independently authorizes
 * a strict read, using the guarded structural plan only while its witness holds. */
export function createBoundConversationCaptureOwner(input: {
  storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'readMany'
  >;
  registry: LocalEvidenceReferenceRegistry;
}): ConversationCaptureOwner {
  const owner: ConversationCaptureOwner = {
    registry: input.registry,
    async prepare(requests, signal, reads) {
      const bindings = requests.map(request => {
        if (!request.bound) throw new Error('Missing bound capture authority.');
        return request.bound;
      });
      const authorityCurrent = () => boundCaptureAuthorityUnchanged(owner);
      const owned = () => ownsBoundCaptureAuthority(owner);
      const current = async (
        capturePhase: BoundCaptureReadPhase,
      ): Promise<CaptureFinalStatus> => {
        if (signal.aborted) return 'cancelled';
        if (!authorityCurrent()) return 'changed';
        const scoped = reads?.forStorage(input.storage);
        const ids = bindings.map(binding => binding.parentId);
        const witnessedRead =
          scoped && owned()
            ? await readOwnedCaptureRows(signal, authorityCurrent, owned, () =>
                readOwnedBoundParentRows(
                  scoped,
                  input.storage,
                  signal,
                  ids,
                  capturePhase,
                ),
              )
            : { status: 'current' as const, rows: undefined };
        if (witnessedRead.status !== 'current') return witnessedRead.status;
        const witnessed = witnessedRead.rows;
        const witnessedRows = witnessed?.rows;
        // Revocation can mean the scoped callback itself was replaced during
        // the read. Recheck authority and retry through the stock reader only.
        if (signal.aborted) return 'cancelled';
        if (witnessed && !witnessedRows && !owned()) return 'changed';
        const rowRead = witnessedRows
          ? { status: 'current' as const, rows: witnessedRows }
          : await readOwnedCaptureRows(signal, authorityCurrent, owned, () =>
              (witnessed ? input.storage : (scoped ?? input.storage)).readMany(
                ids,
              ),
            );
        if (rowRead.status !== 'current') return rowRead.status;
        const rows = rowRead.rows;
        const tokens = witnessedRows ? witnessed?.tokens : undefined;
        let lastToken: number | undefined;
        let lastDigest: string | undefined;
        if (signal.aborted) return 'cancelled';
        const valid =
          authorityCurrent() &&
          rows.length === bindings.length &&
          rows.every((row, index) => {
            if (!row) return false;
            const token = tokens?.[index];
            // Canonicalization keeps its original post-settlement error and
            // short-circuit ordering; equality is witnessed only by owned SQL.
            const digest =
              token !== undefined && token === lastToken
                ? lastDigest
                : fingerprint(row);
            lastToken = token;
            lastDigest = digest;
            return (
              digest !== undefined && digest === bindings[index]!.parentRevision
            );
          });
        return valid ? 'current' : 'changed';
      };
      const initial = await current('initial');
      if (initial !== 'current')
        return refuseCapturePreparation(requests.length, initial);
      const inner = await prepareCaptureSources(
        input.registry,
        bindings.map(binding => binding.reference),
        signal,
        { recheckFallback: true, reads },
      );
      return {
        results: bindings.map(
          binding =>
            inner.results.get(stableEvidenceReference(binding.reference)) ?? {
              status: 'unavailable' as const,
            },
        ),
        finish: async () => {
          if (signal.aborted) return 'cancelled';
          if (!boundCaptureAuthorityUnchanged(owner)) return 'changed';
          const innerStatus = await inner.finish();
          if (signal.aborted) return 'cancelled';
          if (!boundCaptureAuthorityUnchanged(owner)) return 'changed';
          if (innerStatus === 'changed' || innerStatus === 'cancelled')
            return innerStatus;
          return combineCaptureFinalStatus(innerStatus, await current('final'));
        },
      };
    },
  };
  return owner;
}
