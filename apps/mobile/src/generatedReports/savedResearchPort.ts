import { openSecureConversationArchiveDatabase } from '../storage/secureConversationArchiveDatabase';
import {
  listSavedResearchCatalog,
  prepareResearchArtifactDeletion,
  readSavedResearchDetail,
} from '../storage/researchArtifactCatalog';
import { createResearchArtifactStorage } from '../storage/researchArtifactStorage';
import type { SavedResearchBrowserPort } from './SavedResearchBrowser';

/**
 * Create a Records port backed by the shared encrypted archive database so
 * "저장한 조사 결과" lists and deletes snapshots without exposing SQL to UI.
 */
export function createSavedResearchBrowserPort(
  openDb = openSecureConversationArchiveDatabase,
): SavedResearchBrowserPort {
  const ready = async () => {
    const db = await openDb();
    const storage = createResearchArtifactStorage(db);
    // Calling currentGeneration initializes research tables and guards idempotently.
    await storage.currentGeneration();
    return db;
  };
  const noop = async () => {};
  return {
    async list() {
      const db = await ready();
      return listSavedResearchCatalog(db, noop);
    },
    async readDetail(id) {
      const db = await ready();
      return readSavedResearchDetail(db, noop, id);
    },
    async prepareDelete(id, revision) {
      const db = await ready();
      return prepareResearchArtifactDeletion(db, noop, id, revision);
    },
  };
}
