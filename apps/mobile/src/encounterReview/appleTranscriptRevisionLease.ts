/** Native owns all four receipt witnesses. JavaScript can carry the receipt
 * only for the exact selection and operation that requested it. */
export interface AppleTranscriptReceipt {
  readonly operation: string;
  readonly source: string;
  readonly owner: string;
  readonly revision: string;
  readonly protection: string;
}

export interface AppleTranscriptRevisionPort<Page> {
  open(
    operation: string,
    source: string,
  ): Promise<AppleTranscriptReceipt | null>;
  readPage(
    receipt: AppleTranscriptReceipt,
    index: number,
  ): Promise<{ receipt: AppleTranscriptReceipt; page: Page } | null>;
  /** A synchronous native check of the original handle and current protection
   * and source revision. An eventual retirement event cannot implement this. */
  isCurrent(receipt: AppleTranscriptReceipt): boolean;
  /** A synchronous native check of receipt ownership and sticky protection
   * safe inside an active canonical SQLite transaction, where SQL already
   * proves transcript revision and a nested read fence cannot start. */
  isProtectionCurrent(receipt: AppleTranscriptReceipt): boolean;
  subscribeRetired(retire: (operation: string) => void): () => void;
  retire(operation: string): void;
}

const receiptFields = [
  'operation',
  'source',
  'owner',
  'revision',
  'protection',
] as const;

/** Holds one receipt through page reads and the caller's final presentation
 * check. Each in-flight reply belongs to its original operation. */
export async function openAppleTranscriptRevisionLease<Page>(input: {
  readonly native: AppleTranscriptRevisionPort<Page> | null;
  readonly operation: string;
  readonly source: string;
  readonly signal: AbortSignal;
  readonly operationCurrent: () => boolean;
}) {
  const { native, operation, source, signal, operationCurrent } = input;
  if (!native || !operation || !source || signal.aborted) return null;

  const lifetime = new AbortController();
  let unsubscribe: (() => void) | undefined;
  const dispose = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    signal.removeEventListener('abort', dispose);
    try {
      unsubscribe?.();
    } finally {
      // Outbound cancellation identifies the original operation even if its
      // native open has yet to reply.
      native.retire(operation);
    }
  };
  const retire = () => {
    try {
      dispose();
    } catch {
      // Local retirement is already sticky if bridge cleanup failed.
    }
  };
  const routeCurrent = () =>
    !lifetime.signal.aborted && !signal.aborted && operationCurrent() === true;

  const waitWhileLive = async <Value>(work: () => Promise<Value>) => {
    const live = lifetime.signal;
    if (live.aborted) return;
    let wake = () => {};
    const retired = new Promise<undefined>(resolve => {
      wake = () => resolve(undefined);
      live.addEventListener('abort', wake, { once: true });
    });
    try {
      return await Promise.race([work(), retired]);
    } finally {
      live.removeEventListener('abort', wake);
    }
  };

  signal.addEventListener('abort', retire, { once: true });
  try {
    unsubscribe = native.subscribeRetired(retiredOperation => {
      if (retiredOperation === operation) retire();
    });
    if (lifetime.signal.aborted) unsubscribe();
    if (!routeCurrent()) {
      retire();
      return null;
    }
    const raw = await waitWhileLive(() => native.open(operation, source));
    if (
      !raw ||
      raw.operation !== operation ||
      raw.source !== source ||
      !receiptFields.every(
        field => typeof raw[field] === 'string' && raw[field].length > 0,
      )
    ) {
      retire();
      return null;
    }
    const receipt = Object.freeze({
      operation,
      source,
      owner: raw.owner,
      revision: raw.revision,
      protection: raw.protection,
    });
    const confirmWith = (check: (claim: AppleTranscriptReceipt) => boolean) => {
      try {
        if (routeCurrent() && check(receipt) === true && routeCurrent())
          return true;
      } catch {
        // The bridge and operation must both positively attest the receipt.
      }
      retire();
      return false;
    };
    const confirm = () => confirmWith(claim => native.isCurrent(claim));
    const confirmProtection = () =>
      confirmWith(claim => native.isProtectionCurrent(claim));
    if (!confirm()) return null;

    return {
      signal: lifetime.signal,
      dispose: retire,
      confirm,
      confirmProtection,
      receiptForModel() {
        return confirm() ? receipt : undefined;
      },
      matches(expectedOperation: string, expectedSource: string) {
        return expectedOperation === operation && expectedSource === source;
      },
      /** Keep the last consumer check in the release turn. A real native
       * dispatcher or presenter still needs to validate at its own entry. */
      release<Value>(publish: () => Value): Value | undefined {
        if (confirm()) return publish();
      },
      async readPage(index: number): Promise<Page | undefined> {
        if (!Number.isSafeInteger(index) || index < 0) {
          retire();
          return;
        }
        if (!confirm()) return;
        try {
          const reply = await waitWhileLive(() =>
            native.readPage(receipt, index),
          );
          if (
            reply &&
            reply.page !== undefined &&
            receiptFields.every(
              field => reply.receipt[field] === receipt[field],
            ) &&
            confirm()
          )
            return reply.page;
        } catch {
          // A rejected or malformed page must never reach extraction.
        }
        retire();
      },
    };
  } catch {
    retire();
    return null;
  }
}
