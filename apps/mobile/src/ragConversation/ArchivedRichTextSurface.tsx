import { useContext, useEffect, useState } from 'react';
import { watchEncounterOperation } from '../encounterReview/encounterOperation';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
} from '../storage/localDataClearEvents';
import { ConversationA2UILocalDraftOwner } from './conversationA2UILocalDraftOwner';
import { ConversationA2UISurface } from './ConversationA2UISurface';
import { archivedRichTextDisplayBinding } from './archivedRichTextDisplayBinding';
import type { ConversationA2UINode } from './conversationA2UI';

/** Confirm the existing selected-page revision before displaying recalled rich
 * text. App phase and lock notifications keep it; no automatic read or retry. */
export function ArchivedRichTextSurface({
  root,
  testID,
}: {
  root: ConversationA2UINode;
  testID?: string;
}) {
  const binding = archivedRichTextDisplayBinding(root);
  const owner = useContext(ConversationA2UILocalDraftOwner);
  const [receipt, setReceipt] = useState<{
    root: ConversationA2UINode;
    owner: typeof owner;
    signal: AbortSignal;
  }>();
  const current = () =>
    binding?.revision.current() === true &&
    owner?.hasArchive?.(root, binding.lease) === true;
  useEffect(() => {
    const isCurrent = () =>
      binding?.revision.current() === true &&
      owner?.hasArchive?.(root, binding.lease) === true;
    if (!binding || !owner || !isCurrent()) return;
    const controller = new AbortController();
    const retire = () => controller.abort();
    const stopRevision = binding.revision.watch(retire);
    if (!stopRevision) return;
    const native = watchEncounterOperation(controller.signal, isCurrent);
    const stopOwner = owner.subscribe(() => {
      if (!isCurrent()) retire();
    });
    const stopClear = subscribeLocalDataClear(retire);
    const stopDelete = subscribeConversationSourceDeletion(retire);
    const invalidate = () => {
      retire();
      setReceipt(undefined);
    };
    native?.signal.addEventListener('abort', invalidate, { once: true });
    const release = () => {
      stopRevision();
      stopOwner();
      stopClear();
      stopDelete();
    };
    controller.signal.addEventListener('abort', release, { once: true });
    if (!native || native.signal.aborted) retire();
    else {
      native.confirm().then(ok => {
        if (
          ok &&
          !native.signal.aborted &&
          !controller.signal.aborted &&
          isCurrent()
        )
          setReceipt({ root, owner, signal: native.signal });
        else retire();
      });
    }
    return () => {
      native?.signal.removeEventListener('abort', invalidate);
      retire();
    };
  }, [binding, owner, root]);
  return receipt?.root === root &&
    receipt.owner === owner &&
    !receipt.signal.aborted &&
    current() ? (
    <ConversationA2UISurface root={root} testID={testID} />
  ) : null;
}
