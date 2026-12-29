import type { ScopedHealthRun } from '../healthEvidence/healthContext/scopedHealthRun';
import type {
  PrepareConversationRetention,
  ConversationRetentionCandidate,
} from './conversationRetention';
import type { RagConversationObserver } from './conversationObserver';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';

/** Only an exact active Conversation request may lend its original run to
 * automatic artifact retention. Explicit later question review remains separate. */
class ScopedConversationRetention {
  private scope?: {
    run: ScopedHealthRun;
    dispose(): Promise<void>;
    detach(): void;
  };
  private claimant?: object;
  private released = false;
  private retentionReleased = false;
  private presentationHeld = false;
  private activityHeld = false;
  retain(run: ScopedHealthRun, dispose: () => Promise<void>) {
    if (this.scope || this.released || !run.current()) return false;
    const loss = run.nativeLossSignal();
    if (loss?.aborted) return false;
    const release = () => {
      this.dispose();
    };
    loss?.addEventListener('abort', release, { once: true });
    this.scope = {
      run,
      dispose,
      detach: () => loss?.removeEventListener('abort', release),
    };
    const presentation = presentations.get(run.signal);
    if (presentation)
      this.presentationHeld = presentation(() => {
        this.presentationHeld = false;
        return this.finish();
      });
    return true;
  }
  holdToolActivity() {
    if (!this.current() || this.activityHeld) return undefined;
    this.activityHeld = true;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.activityHeld = false;
      return this.finish();
    };
  }
  ownsRun(run: ScopedHealthRun) {
    return this.scope?.run === run && this.current();
  }
  get hasScope() {
    return !!this.scope;
  }
  current() {
    return (
      !this.released &&
      !this.retentionReleased &&
      !!this.scope &&
      this.scope.run.current() &&
      !this.scope.run.nativeRetired()
    );
  }
  adopt(claimant: object) {
    if (!this.current() || (this.claimant && this.claimant !== claimant))
      return false;
    this.claimant = claimant;
    return true;
  }
  async releaseUnclaimed() {
    if (!this.claimant) await this.release();
  }
  async release() {
    this.retentionReleased = true;
    await this.finish();
  }
  private async finish() {
    if (this.retentionReleased && !this.presentationHeld && !this.activityHeld)
      await this.dispose();
  }
  private async dispose() {
    if (this.released) return;
    this.released = true;
    this.scope?.detach();
    await this.scope?.dispose().catch(() => undefined);
  }
}

type PresentationOwner = (release: () => Promise<void>) => boolean;
const presentations = new WeakMap<AbortSignal, PresentationOwner>();

/** The existing one-time presentation owner may extend the original run only
 * for its exact accepted request and until that owner settles or retires. */
export async function withScopedConversationPresentation<T>(
  signal: AbortSignal | undefined,
  owner: PresentationOwner,
  work: () => Promise<T>,
) {
  if (!signal || signal.aborted) return work();
  const old = presentations.get(signal);
  if (old && old !== owner)
    throw new Error('The conversation presentation already has an owner.');
  if (old) return work();
  presentations.set(signal, owner);
  try {
    return await work();
  } finally {
    presentations.delete(signal);
  }
}

const requests = new WeakMap<AbortSignal, ScopedConversationRetention>();
const preparations = new WeakMap<
  PrepareConversationRetention,
  ScopedConversationRetention
>();
const candidates = new WeakMap<
  ConversationRetentionCandidate,
  ScopedConversationRetention
>();

export async function withScopedConversationRetention<T>(
  signal: AbortSignal,
  enabled: boolean,
  work: () => Promise<T>,
) {
  if (!enabled || requests.has(signal)) return work();
  const owner = new ScopedConversationRetention();
  requests.set(signal, owner);
  try {
    return await work();
  } finally {
    requests.delete(signal);
    const cleanup = owner.releaseUnclaimed();
    if (!signal.aborted) await cleanup;
  }
}

export function retainScopedConversationRun(
  signal: AbortSignal | undefined,
  run: ScopedHealthRun | undefined,
  dispose: (() => Promise<void>) | undefined,
) {
  return (
    !!signal &&
    !!run &&
    !!dispose &&
    requests.get(signal)?.retain(run, dispose) === true
  );
}

export function ownScopedConversationPreparation(
  prepare: PrepareConversationRetention,
): PrepareConversationRetention {
  let started = false;
  let owner: ScopedConversationRetention | undefined;
  const checked: PrepareConversationRetention = async retrySignal => {
    if (!started) {
      started = true;
      const active = requests.get(retrySignal);
      if (active?.hasScope) {
        owner = active;
        preparations.set(checked, owner);
      }
    }
    if (!owner) return prepare(retrySignal);
    if (!owner.current())
      throw new RetainedSourceInvalidError(
        'The original health evidence owner retired.',
      );
    const candidate = await prepare(retrySignal);
    if (!owner.current())
      throw new RetainedSourceInvalidError(
        'The original health evidence owner retired.',
      );
    candidates.set(candidate, owner);
    return candidate;
  };
  return checked;
}

export function scopedConversationRetentionOf(
  value: PrepareConversationRetention | ConversationRetentionCandidate,
) {
  return typeof value === 'function'
    ? preparations.get(value)
    : candidates.get(value);
}

export function scopedConversationRetentionTurn<
  T extends {
    readonly signal: AbortSignal;
    readonly observer?: RagConversationObserver;
  },
  R,
>(run: (input: T) => Promise<R>) {
  return (input: T) =>
    withScopedConversationRetention(
      input.signal,
      !!input.observer?.onRetentionCandidate,
      () => run(input),
    );
}
