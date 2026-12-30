import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import { createConversationListeners } from './conversationListeners';
import type { ConversationFileReceipt } from './conversationFileNativeModule';
import type { RecentMediaRow } from '../routes/recentSourceReader';
import type { pinRecordingChoice } from './savedAttachmentLabel';
import type { generatedMaterialSelection } from './generatedMaterialSelection';
import type { PinnedHealthRecords } from './pinHealthRecords';

export type GeneratedMaterialCatalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;

interface Held {
  /** Ends what only this choice owns, such as the bytes of a chosen file. */
  readonly release?: () => void;
}

/** What each kind needs until its Send. None of it is ever stored. */
interface DocumentKinds {
  readonly file: Held & {
    readonly receipt: ConversationFileReceipt;
    readonly draftKey: string;
  };
  readonly recording: Held & {
    readonly row: RecentMediaRow;
    readonly pin: NonNullable<Awaited<ReturnType<typeof pinRecordingChoice>>>;
  };
  readonly material: Held & {
    readonly choice: NonNullable<
      Awaited<ReturnType<GeneratedMaterialCatalog['pick']>>
    >;
    readonly summary: string;
  };
  readonly health: Held & {
    readonly pin: PinnedHealthRecords;
    readonly label: string;
    /** Every row and source identity whose deletion must end this choice. */
    readonly sources: ReadonlySet<string>;
  };
}

export type ComposerDocumentKind = keyof DocumentKinds;
export type ComposerDocument<
  Kind extends ComposerDocumentKind = ComposerDocumentKind,
> = {
  [K in Kind]: DocumentKinds[K] & {
    readonly kind: K;
    /** The Send that uses it now. An ended one leaves the choice as it was. */
    sending?: AbortController;
    /** The running Send passed its last check and shows the choice itself. */
    admitted?: boolean;
    /** Its source changed or is gone: it stays removable and is never sent. */
    retired?: true;
  };
}[Kind];

/** The files, recordings, saved results and health records of the one composer.
 * Like its text and photos they belong to the app and not to a mounted screen,
 * so they stay when the current conversation or the selected model changes, and
 * this holder alone follows their sources, also while no composer is mounted.
 * Holding one never stores or sends anything. */
export function createComposerDocuments() {
  let held: readonly ComposerDocument[] = [];
  let version = 0;
  let cleared = 0;
  let unfollow: (() => void) | undefined;
  const changes = createConversationListeners();
  const publish = () => {
    version++;
    if (held.length) unfollow ??= follow();
    else {
      unfollow?.();
      unfollow = undefined;
    }
    changes.emit();
  };
  const holds = (document: ComposerDocument) => held.includes(document);
  const drop = (documents: readonly ComposerDocument[]) => {
    if (!documents.length) return;
    held = held.filter(document => !documents.includes(document));
    for (const document of documents) {
      document.sending?.abort();
      document.release?.();
    }
    publish();
  };
  const clear = () => {
    cleared++;
    drop(held);
  };
  const running = (document: ComposerDocument) =>
    document.sending?.signal.aborted === false;
  const retire = (document: ComposerDocument) => {
    if (!holds(document) || document.retired) return;
    document.retired = true;
    // An admitted Send already read its source and finishes with that.
    if (!document.admitted) document.sending?.abort();
    publish();
  };
  /** A deletion without IDs may concern every source. */
  const deleted = (document: ComposerDocument, ids?: ReadonlySet<string>) => {
    switch (document.kind) {
      case 'recording':
        if (ids && !ids.has(document.row.key)) return;
        if (document.admitted && running(document)) retire(document);
        else drop([document]);
        return;
      case 'material':
        // It may cite what is gone; the next Send says why it cannot go.
        retire(document);
        return;
      case 'health': {
        const { pin, sources } = document;
        if (ids) {
          if ([...ids].some(id => sources.has(id))) retire(document);
          return;
        }
        pin
          .check()
          .then(() => {
            if (pin.retired()) retire(document);
          })
          .catch(() => {});
        return;
      }
      default:
      // A chosen file is no record of this app; deleting one does not touch it.
    }
  };
  const follow = () => {
    const stops = [
      subscribeLocalDataClear(clear),
      subscribeLocalSourceDeletion((_origin, ids) => {
        for (const document of held) deleted(document, ids);
      }),
    ];
    return () => stops.forEach(stop => stop());
  };
  return {
    subscribe: changes.subscribe,
    version: () => version,
    all: () => held,
    holds,
    find: <Kind extends ComposerDocumentKind>(kind: Kind) =>
      held.find(document => document.kind === kind) as
        ComposerDocument<Kind> | undefined,
    add(document: ComposerDocument) {
      held = [...held, document];
      publish();
    },
    remove(document: ComposerDocument) {
      if (holds(document)) drop([document]);
    },
    clear,
    /** Changes when the composer was emptied as a whole: its conversation or all
     * data was deleted, or the person stopped it. */
    cleared: () => cleared,
    /** The running Send used the choice up; nothing is left to release. */
    take(document: ComposerDocument) {
      if (!holds(document)) return;
      held = held.filter(item => item !== document);
      publish();
    },
    retire,
    running,
    /** Starts one Send of a held choice, unless one is already running. */
    begin(document: ComposerDocument) {
      if (!holds(document) || running(document)) return undefined;
      const controller = new AbortController();
      document.sending = controller;
      document.admitted = false;
      controller.signal.addEventListener('abort', publish, { once: true });
      publish();
      return controller;
    },
    admit(document: ComposerDocument, controller: AbortController) {
      if (document.sending !== controller) return;
      document.admitted = true;
      publish();
    },
    /** Only an answered Send takes its choice out of the composer. */
    settle(
      document: ComposerDocument,
      controller: AbortController,
      answered: boolean,
    ) {
      controller.abort();
      if (document.sending !== controller) return;
      document.sending = undefined;
      document.admitted = false;
      const gone = document.kind === 'recording' && document.retired;
      if ((answered || gone) && holds(document)) drop([document]);
      else publish();
    },
  };
}
