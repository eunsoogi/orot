import type { SqlDatabase } from '@orot/storage';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { listGeneratedReports } from '../../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../../generatedReports/protectedConversationCatalogRemoval';
import { now, openFixture } from './overviewPossibilityFixture';

/** Exercise the stock catalog writer and publish its actual committed owner receipt. */
export async function removeFixtureCatalogReport(
  database: SqlDatabase,
  id: string,
) {
  const row = (await listGeneratedReports(database, undefined, true)).find(
    item => item.id === id,
  );
  if (!row) throw new Error('Missing exact synthetic catalog selection');
  const remove = await protectedConversationCatalogRemoval(
    database,
    owner => owner === database,
  )(row, new AbortController().signal, () => true);
  if (!remove) throw new Error('Exact catalog authority unavailable');
  return remove();
}

/** A second SQLite owner can independently contain the same artifact ID. */
export async function commitForeignCatalogReportRemoval(artifactId: string) {
  const fixture = await healthContextFixture();
  const { newStore, storage, database } = await openFixture(fixture);
  const store = newStore();
  try {
    await store.attachExisting('selected', 0, now);
    const question = 'Synthetic question in the other database';
    await storage.startRequest({
      id: artifactId,
      sessionId: 'selected',
      sessionVersion: 0,
      question,
      createdAt: now,
    });
    await storage.append({
      id: artifactId,
      sessionId: 'selected',
      createdAt: now,
      providerId: 'sample',
      modelId: 'sample',
      status: 'complete',
      entryIntent: 'possibilities',
      question,
      answer: 'Synthetic answer in the other database',
      citations: [],
      sources: [],
    });
    if (
      !(await removeFixtureCatalogReport(database, artifactId)) ||
      (await storage.read(artifactId)) !== null
    )
      throw new Error('Foreign synthetic catalog removal did not commit.');
  } finally {
    store.dispose();
    fixture.close();
  }
}
