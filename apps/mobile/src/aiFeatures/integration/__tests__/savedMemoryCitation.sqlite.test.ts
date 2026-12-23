import type { SqlDatabase } from '@orot/storage';
import { appDataReads } from '../../../conversationTools/appDataReads';
import type { SavedRecordSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import {
  memoryKindsIn,
  openStoredMemoryKinds,
} from '../../../memory/testSupport/storedMemoryKinds';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openAiFeatureLocalData } from '../localData';
import { openSavedRecordSource } from '../openSavedRecordSource';
import { restoreRetainedSources } from '../restoreRetainedSources';
import {
  callMemoryTool,
  memoryLookupPurposeNames,
  memoryLookupPurposes,
} from '../testSupport/modelMemoryLookups';
import { saveReportCitingMemories } from '../testSupport/reportCitingMemories';

let mockDatabase: SqlDatabase | undefined;
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').ownedRecordDatabaseMock(
    () => mockDatabase,
  ),
);
jest.mock('../../../rag/localE5NativeBackend', () => ({
  localE5NativeBackend:
    require('../../../memory/testSupport/storedMemoryKinds').statementFirstEmbedding(),
}));
const signal = new AbortController().signal;

async function fixture() {
  const stored = await openStoredMemoryKinds(database => {
    mockDatabase = database;
  });
  try {
    const report = await saveReportCitingMemories(stored.database, [
      await stored.record('statement'),
      await stored.record('history'),
      await stored.record('question'),
    ]);
    return { ...stored, ...report };
  } catch (error) {
    await stored.close();
    throw error;
  }
}

test.each(memoryLookupPurposeNames)(
  '%s follows a saved report to its cited memories, except a statement',
  async purpose => {
    const f = await fixture();
    try {
      const { tools } = await memoryLookupPurposes[purpose]();
      const parent = await callMemoryTool(tools, appDataReads.generated, {
        query: 'Synthetic',
      });
      const { sections } = JSON.parse(parent.items[0]!.content);
      expect(sections).toHaveLength(3);
      const followed = [];
      for (const { supportingSources } of sections)
        followed.push(
          await callMemoryTool(tools, appDataReads.memorySource, {
            evidenceId: supportingSources[0].evidenceId,
          }),
        );
      expect(followed.map(memoryKindsIn)).toEqual([
        [],
        ['history'],
        ['question'],
      ]);
      // A completed empty read: nothing says that a source could not be read.
      expect(followed[0]).toMatchObject({
        items: [],
        conflicts: [],
        coverage: [{ gaps: [], truncated: false, returnedCount: 0 }],
      });
    } finally {
      await f.close();
    }
  },
);

test('a saved citation of a statement still opens and the saved report is unchanged', async () => {
  const f = await fixture();
  try {
    const saved = JSON.stringify(await f.storage.read('synthetic-report'));
    const data = await openAiFeatureLocalData();
    const source = f.sources[0] as SavedRecordSummarySource;
    const open = async () => {
      const opened = await openSavedRecordSource(source, data, signal);
      const registry = new LocalEvidenceReferenceRegistry();
      const restored = await restoreRetainedSources([source], registry, data);
      const [alias] = [...restored.mapping.values()];
      return {
        opened,
        changed: restored.sourceChanged,
        restored: await registry.readSource(alias!, signal),
      };
    };
    const shown = await open();
    expect(shown.changed).toBe(false);
    for (const read of [shown.opened, shown.restored]) {
      expect(read).toMatchObject({
        status: 'available',
        document: { sourceKind: 'reviewed_memory' },
      });
      expect(memoryKindsIn(read)).toEqual(['statement']);
    }
    const before = await f.stored();
    // The app reopens the same citation after it was left or locked.
    expect(await open()).toEqual(shown);
    expect(await f.stored()).toEqual(before);
    expect(JSON.stringify(await f.storage.read('synthetic-report'))).toBe(
      saved,
    );
  } finally {
    await f.close();
  }
});
