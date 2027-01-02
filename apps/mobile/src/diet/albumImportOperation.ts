import { NativeEventEmitter } from 'react-native';
import type { MealPhotoImportResult, MealPhotoNative } from './mealPhotoNative';

let nextImport = 0;

/** Only this add can cancel its native loader, protected-data waits or next write. */
export class AlbumImportOperation {
  readonly id = String(++nextImport);
  private readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private onCancelNative: (() => void) | undefined;
  private visible = false;
  private finished = false;
  private userCancelled = false;
  private focus: { identifier: string; current: () => boolean } | undefined;
  private readonly prepared = new Map<string, string>();
  private readonly acceptedHashes = new Set<string>();
  private settlement: ((cancelled: boolean) => void | Promise<void>)[] = [];

  constructor(private readonly changed: (visible: boolean) => void) {}

  show(visible: boolean) {
    this.visible = visible && !this.signal.aborted;
    this.changed(this.visible);
  }

  cancel() {
    if (!this.visible || this.signal.aborted) return;
    this.userCancelled = true;
    this.retire();
  }

  /** A person cancelling is distinct from losing the owning data or route. */
  get cancelledByUser() {
    return this.userCancelled;
  }

  /** Genuine route unmount retires its own pending native request, not a background phase. */
  retire() {
    if (this.finished || this.signal.aborted) return;
    this.controller.abort();
    this.show(false);
    this.onCancelNative?.();
  }

  focusOrigin(identifier: string | undefined, current: () => boolean) {
    if (identifier) this.focus = { identifier, current };
  }

  cancelledFocus() {
    return this.userCancelled ? this.focus : undefined;
  }

  rememberPhotos(results: readonly MealPhotoImportResult[]) {
    for (const result of results)
      if (result.status === 'stored')
        this.prepared.set(result.id, result.contentHash);
  }

  /** Called only by an actual repository commit, proven duplicate, or accepted review transfer. */
  acceptPhotos = (ids: readonly string[]) => {
    for (const id of ids) {
      const hash = this.prepared.get(id);
      if (hash) this.acceptedHashes.add(hash);
    }
  };

  acceptedPhoto(id: string) {
    const hash = this.prepared.get(id);
    return hash !== undefined && this.acceptedHashes.has(hash);
  }

  settle(action: (cancelled: boolean) => void | Promise<void>) {
    this.settlement.push(action);
  }

  async finish() {
    this.finished = true;
    this.show(false);
    for (const action of this.settlement.splice(0))
      await action(this.signal.aborted);
    this.prepared.clear();
    this.acceptedHashes.clear();
  }

  /** The system picker owns its own cancel until the tagged first native read event. */
  async read<T>(
    native: MealPhotoNative,
    picker: boolean,
    load: () => Promise<T>,
  ) {
    if (this.signal.aborted) throw new Error('Cancelled');
    this.show(!picker);
    const emitter =
      native.addListener && native.removeListeners
        ? new NativeEventEmitter({
            addListener: native.addListener.bind(native),
            removeListeners: native.removeListeners.bind(native),
          })
        : undefined;
    const subscription = emitter?.addListener('MealPhotoImportReady', event => {
      if (event && 'operationId' in event && event.operationId === this.id)
        this.show(true);
    });
    this.onCancelNative = () => {
      native.cancelAlbumImport(this.id).catch(() => undefined);
    };
    try {
      return await load();
    } finally {
      subscription?.remove();
      this.onCancelNative = undefined;
      this.show(true);
    }
  }
}

/** Only a wait/read witness is interruptible here; never race a storage mutation. */
export function waitForAlbumSignal<T>(
  task: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  if (signal.aborted) {
    task.catch(() => undefined);
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      resolve(undefined);
    };
    signal.addEventListener('abort', abort, { once: true });
    task.then(
      value => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
