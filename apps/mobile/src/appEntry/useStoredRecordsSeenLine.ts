import { useEffect, useState } from 'react';
import { formatDate, t } from '../i18n';
import { readStoredRecordsSeenDate } from '../storage/storedRecordsSeenDate';

/** The sentence saying when records were last seen on this iPhone. Read once
 * per visit to the stored-records screen; the text then stays as shown.
 * Without a usable date there is no line, since that says nothing about
 * whether records existed. */
export function useStoredRecordsSeenLine(): string | undefined {
  const [line, setLine] = useState<string>();
  useEffect(() => {
    let current = true;
    readStoredRecordsSeenDate()
      .then(seen => {
        if (current && seen)
          setLine(
            t('storageRecovery.check.lastSeen', { date: formatDate(seen) }),
          );
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return line;
}
