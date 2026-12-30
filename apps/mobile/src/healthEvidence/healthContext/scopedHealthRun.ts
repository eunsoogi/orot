import type { SqlExecutor } from '@orot/storage';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import type { ScopedEvidenceMutationWitness } from './scopedEvidenceMutation';

export type HealthMutationWitness = ScopedEvidenceMutationWitness & {
  dispose(): Promise<void>;
};

/** Exact active report owner. Cleanup ends before a subsequent report may
 * reuse its registry; old saved/explicit review reads never mint new leases. */
export class ScopedHealthRun {
  private active = true;
  private readonly readProofs = new Set<
    (tx: SqlExecutor) => Promise<boolean>
  >();
  private unprovedRead = false;
  private readonly coveredAliases = new Set<string>();

  /** Every actual read, including a covered empty result, belongs to this
   * uninterrupted report lifetime. Unknown reads cannot establish live-only
   * journal settlement, and must never be replaced by a later equal result. */
  trackRead(prove: ((tx: SqlExecutor) => Promise<boolean>) | undefined) {
    if (!this.current()) return false;
    if (!prove) this.unprovedRead = true;
    else this.readProofs.add(prove);
    return true;
  }

  /** Exact locally-issued evidence alias identity, not an inferred citation.
   * The run prefix already includes the source's complete read coverage. */
  coverAlias(key: string) {
    if (this.current()) this.coveredAliases.add(key);
  }
  coversAlias(key: string) {
    return this.current() && this.coveredAliases.has(key);
  }

  /** The borrowed journal writer must reprove every read in the original
   * live prefix under the same native owner. New reads cannot race this check. */
  async proveReadPrefix(tx: SqlExecutor) {
    if (!this.current() || this.unprovedRead || !this.readProofs.size)
      return false;
    const checks = [...this.readProofs];
    const current = () =>
      this.current() &&
      !this.unprovedRead &&
      this.readProofs.size === checks.length;
    for (const prove of checks)
      if (!current() || !(await prove(tx))) return false;
    return current();
  }
  private protection: ReturnType<typeof this.createProtection> | undefined;
  private protectionStarted = false;
  private createProtection() {
    const native = createNativeProtectedDataWitness();
    if (!native || !this.current()) return;
    const loss = new AbortController();
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = native.subscribeToLoss(() => loss.abort());
    } catch {
      return;
    }
    if (
      !this.own(() => {
        loss.abort();
        unsubscribe?.();
      })
    )
      return;
    return {
      signal: loss.signal,
      isForeground: native.isForeground,
      async available() {
        return (
          !loss.signal.aborted &&
          (await native.confirmAvailable()) &&
          !loss.signal.aborted
        );
      },
    };
  }
  nativeProtection() {
    if (!this.protectionStarted) {
      this.protectionStarted = true;
      this.protection = this.createProtection();
    }
    return this.protection;
  }
  private readonly cleanup = new Set<() => Promise<void> | void>();
  private disposal: Promise<void> | undefined;
  constructor(readonly signal: AbortSignal) {
    signal.addEventListener('abort', this.abort, { once: true });
    if (signal.aborted) this.abort();
  }
  readonly current = () => this.active && !this.signal.aborted;
  nativeRetired() {
    return this.protection?.signal.aborted === true;
  }
  nativeLossSignal() {
    return this.protection?.signal;
  }
  private readonly abort = () => {
    this.dispose();
  };
  own(cleanup: () => Promise<void> | void) {
    if (!this.current()) {
      Promise.resolve()
        .then(cleanup)
        .catch(() => undefined);
      return false;
    }
    this.cleanup.add(cleanup);
    return true;
  }
  dispose() {
    if (this.disposal) return this.disposal;
    this.active = false;
    this.signal.removeEventListener('abort', this.abort);
    const pending = [...this.cleanup];
    this.cleanup.clear();
    this.readProofs.clear();
    this.coveredAliases.clear();
    this.disposal = Promise.allSettled(
      pending.map(work => Promise.resolve().then(work)),
    ).then(() => undefined);
    return this.disposal;
  }
}
