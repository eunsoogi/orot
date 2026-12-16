import {
  bindSavedSelection,
  encodeSelection,
  conversationSummaryModel,
  requireSelection,
  sameSelection,
  parseSelection,
  parseTextModel,
} from './savedSelectionRecord';
import { parseTitle } from './savedSelectionTitle';
import { createCredentialMutationOwner } from '../../agent/execution/credentialMutation';
import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import type {
  SavedSelectionTitle,
  SavedTextModel,
  ProviderSelection,
  ProviderSelectionStore,
} from './types';
const KEYCHAIN_SERVICE = 'com.orot.mobile.provider-selection.v1';
const KEYCHAIN_ACCOUNT = 'provider-selection';
const owners = new Map<
  string,
  ReturnType<typeof createCredentialMutationOwner>
>();
function selectionOwner(service: string) {
  let owner = owners.get(service);
  if (!owner) {
    owner = createCredentialMutationOwner();
    owners.set(service, owner);
  }
  return owner;
}
const selectionWrites = new Map<string, Promise<unknown>>();
/** Same-service writers must settle in request order; unrelated slots stay independent. */
function serializeSelectionWrite<T>(service: string, write: () => Promise<T>) {
  const next = (selectionWrites.get(service) ?? Promise.resolve())
    .catch(() => undefined)
    .then(write)
    .finally(() => {
      if (selectionWrites.get(service) === next)
        selectionWrites.delete(service);
    });
  selectionWrites.set(service, next);
  return next;
}
export class KeychainProviderSelectionStore implements ProviderSelectionStore {
  /** Each feature owns its selection; credentials are never stored in this item. */
  constructor(private readonly service = KEYCHAIN_SERVICE) {}
  async load(): Promise<ProviderSelection | null> {
    const current = this.liveWitness();
    return bindSavedSelection(await this.inspect(), current);
  }
  /** A fallback may inherit only a truly absent slot, never a malformed or replaced record. */
  async loadStrict(): Promise<ProviderSelection | null> {
    const current = this.liveWitness();
    if (!current) throw new Error('The saved model selection is changing.');
    const inspected = await this.inspect();
    if (!current() || !inspected.readable)
      throw new Error('The saved model selection is unavailable.');
    return bindSavedSelection(inspected, current);
  }
  subscribeChanges(listener: () => void, settled?: () => void) {
    return selectionOwner(this.service).subscribe(listener, settled);
  }
  liveWitness() {
    return selectionOwner(this.service).capture();
  }
  private async inspect() {
    const credentials = await getGenericPassword({ service: this.service });
    if (credentials === false) return { selection: null, readable: true };
    const parsed = parseSelection(credentials.password);
    return {
      selection: parsed?.selection ?? null,
      historyGeneration: parsed?.historyGeneration,
      title: parsed?.title,
      textModel: parsed?.textModel,
      readable: parsed !== null,
    };
  }
  private async write(
    value: ProviderSelection | null,
    previous?: Parameters<typeof encodeSelection>[1],
  ) {
    if (value === null) {
      if (!(await resetGenericPassword({ service: this.service })))
        throw new Error('The provider selection could not be cleared.');
      return;
    }
    const saved = await setGenericPassword(
      KEYCHAIN_ACCOUNT,
      encodeSelection(value, previous),
      {
        service: this.service,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
    if (saved === false)
      throw new Error('The provider selection could not be saved.');
  }

  private mutate<T>(work: () => Promise<T>) {
    const finish = selectionOwner(this.service).begin();
    return serializeSelectionWrite(this.service, work).finally(finish);
  }

  async save(value: ProviderSelection): Promise<void> {
    const selection = requireSelection(value);
    await this.mutate(async () => {
      const previous =
        this.service === KEYCHAIN_SERVICE &&
        conversationSummaryModel(selection.providerId)
          ? await this.inspect()
          : undefined;
      await this.write(selection, previous);
    });
  }

  /** Return only catalog metadata for the unchanged pair, never a grant. */
  async loadTextModel(selection: ProviderSelection) {
    const witness = this.liveWitness();
    if (!witness) return;
    const stored = await this.inspect();
    if (witness() && sameSelection(stored.selection, selection))
      return stored.textModel;
  }

  async rememberTextModel(
    selection: ProviderSelection,
    model: SavedTextModel,
    current: () => boolean,
  ) {
    const valid = parseTextModel(model);
    if (valid)
      await this.updateMetadata(selection, current, { textModel: valid });
  }

  /** Writes only matching presentation metadata, in the same per-slot queue
   * as selection changes. It cannot choose a model or change grant generations. */
  async rememberTitle(
    selection: ProviderSelection,
    title: SavedSelectionTitle,
    current: () => boolean,
  ) {
    const validated = parseTitle(title, selection);
    if (validated)
      await this.updateMetadata(selection, current, { title: validated });
  }

  private async updateMetadata(
    selection: ProviderSelection,
    current: () => boolean,
    update: { title?: SavedSelectionTitle; textModel?: SavedTextModel },
  ) {
    const witness = this.liveWitness();
    if (!witness || !current()) return;
    await serializeSelectionWrite(this.service, async () => {
      if (!witness() || !current()) return;
      const stored = await this.inspect();
      if (
        !stored.selection ||
        !sameSelection(stored.selection, selection) ||
        !witness() ||
        !current()
      )
        return;
      const { title, textModel } = { ...stored, ...update };
      if (
        JSON.stringify([title, textModel]) ===
        JSON.stringify([stored.title, stored.textModel])
      )
        return;
      await this.write(stored.selection, { ...stored, title, textModel });
    });
  }

  async loadTitle(
    selection: ProviderSelection,
    epoch: string,
  ): Promise<string | undefined> {
    const witness = this.liveWitness();
    if (!witness) return;
    const stored = await this.inspect();
    if (
      witness() &&
      sameSelection(stored.selection, selection) &&
      stored.title?.epoch === epoch
    )
      return stored.title.name;
  }

  async clear(): Promise<void> {
    await this.mutate(async () => {
      // Normal clear is idempotent even if there is no previous native value.
      await resetGenericPassword({ service: this.service });
    });
  }

  /** Stage a specifically reviewed replacement, including a true first-time
   * empty slot. An unreadable or subsequently replaced slot never matches null.
   * Generation invalidation happens before native work. The returned witness
   * is valid only if no competing writer was queued, including same-model saves. */
  async replaceOwned(
    expected: ProviderSelection | null,
    value: ProviderSelection | null,
    captured: () => boolean,
    requestCurrent: () => boolean,
  ): Promise<(() => boolean) | null> {
    if (!captured() || !requestCurrent()) return null;
    const want = expected === null ? null : requireSelection(expected);
    const replacement = value === null ? null : requireSelection(value);
    // The mutation owner synchronously increments exactly once in mutate. A
    // witness detached before the queue begins cannot prove who wrote afterward.
    const owner = selectionOwner(this.service);
    let invalidated = false;
    let observedSelf = false;
    const stop = owner.subscribe(() => {
      if (observedSelf) invalidated = true;
      observedSelf = true;
    });
    try {
      const changed = await this.mutate(async () => {
        const inspected = await this.inspect();
        if (
          invalidated ||
          !requestCurrent() ||
          !inspected.readable ||
          !sameSelection(inspected.selection, want)
        )
          return false;
        await this.write(
          replacement,
          this.service === KEYCHAIN_SERVICE ? inspected : undefined,
        );
        return true;
      });
      if (!changed || invalidated) return null;
      return owner.capture();
    } finally {
      stop();
    }
  }
}

export const providerSelectionStore = new KeychainProviderSelectionStore();
