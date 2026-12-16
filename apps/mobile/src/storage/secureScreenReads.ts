import { Platform } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { agentMemoryDatabaseFacade } from './agentMemoryDatabaseFacade';
import { configureScreenReads } from './committedScreenRead';
import { openProtectedOverviewReader } from './openProtectedOverviewReader';

/**
 * Screen reads (#4065) use one shared read-only connection of the current,
 * fully opened writer, with the same noncreating key and path as At a Glance.
 * `writer` returns null while the database is not open or is being replaced.
 */
export function bindSecureScreenReads(
  writer: () => SqlDatabase | null,
  readKey: () => Promise<string | null>,
  name: string,
) {
  const opened = () => (Platform.OS === 'ios' ? writer() : null);
  configureScreenReads({
    currentWriter: opened,
    isCurrentOwner: owner => {
      const current = opened();
      return (
        current !== null &&
        (owner === current || owner === agentMemoryDatabaseFacade(current))
      );
    },
    readKey,
    open: key => openProtectedOverviewReader(name, key, true),
  });
}
