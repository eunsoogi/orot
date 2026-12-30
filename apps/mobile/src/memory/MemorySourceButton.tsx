import { createContext, useContext, useEffect, useState } from 'react';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';

/** Opens the conversation at the message with this ID. The route supplies it. */
export const OpenMemorySourceContext = createContext<
  ((requestId: string) => void) | undefined
>(undefined);

async function readSource(entryId: string) {
  const { openLocalAgentMemoryDatabase } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  const { readMessageOfItem } =
    require('../storage/conversationMessageOfItem') as typeof import('../storage/conversationMessageOfItem');
  return readMessageOfItem(await openLocalAgentMemoryDatabase(), entryId);
}

/** Leads from a memory to the message in which the person said it. A memory that
 * comes from no stored message has no button. */
export function MemorySourceButton({ entryId }: { readonly entryId: string }) {
  const open = useContext(OpenMemorySourceContext);
  const [source, setSource] = useState<{ entryId: string; message?: string }>();
  const opens = open !== undefined;
  useEffect(() => {
    if (!opens) return;
    let current = true;
    readSource(entryId)
      .then(message => {
        if (current) setSource({ entryId, message });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [entryId, opens]);
  const message = source?.entryId === entryId ? source.message : undefined;
  if (!open || !message) return null;
  return (
    <AppButton
      title={t('conversationChange.openSource')}
      variant="text"
      size="compact"
      accessibilityRole="link"
      testID="history-memory-source"
      onPress={() => open(message)}
    />
  );
}
