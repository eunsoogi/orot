import '../../../test-support/mocks/conversationExecution';
import { createConversationArtifactTool } from '../../aiFeatures/integration/conversationArtifactTool';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createResearchArtifactTool } from '../../aiFeatures/integration/researchArtifactTool';
import { createSummaryArtifactTool } from '../../conversationTools/summaryArtifactTool';
import { withSavedReports } from '../../storage/testSupport/savedReportsOverOneRecord';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import {
  expectClosed,
  saveResearch,
} from '../../storage/testSupport/savedResearchOverOneRecord';
import {
  saveNamedSummary,
  searchPages,
} from '../../storage/testSupport/savedResultsInSearch';
import { openApp, phoneLock } from '../testSupport/stoppedSourceDeletion';
import {
  deletionRecords,
  kinds,
  rowsOf,
  save,
  type Files,
} from '../testSupport/syntheticSources';

test.each(kinds)(
  'after a stopped deletion of a %s is finished, its research and a summary made again from it are closed',
  kind =>
    withSavedReports(
      async f => {
        phoneLock();
        const id = await save(f.db, kind);
        const files: Files = { [id]: 'original' };
        const revision = fingerprint(
          await f.repository.get('source_record', id),
        );
        const { source } = await saveResearch(f, {
          reference: {
            ...f.personal.reference,
            sourceId: id,
            evidenceId: id,
            sourceRevision: revision,
            evidenceRevision: revision,
          },
          records: [{ kind: 'source_record', id, revision }],
        });
        await saveNamedSummary(f, 'made-again', source);
        const broken = openApp({
          database: f.db,
          files,
          kind,
          inStep2: () => {
            throw new Error('Synthetic step 2 failure');
          },
        });
        await expect(broken.delete(id, 'list')).rejects.toThrow();
        expect(await rowsOf(f.db, id)).toEqual(['source', 'text']);

        // This fixture saved reports using individual stores. The real app
        // publishes its repository only after the canonical startup schema.
        await launch(f.db);
        expect(await rowsOf(f.db, id)).toEqual(['source', 'text']);
        await openApp({ database: f.db, files, kind }).start();
        expect(await rowsOf(f.db, id)).toEqual([]);
        expect(await deletionRecords(f.db)).toEqual([id]);
      },
      async opened => {
        await expectClosed(opened);
        for (const tool of [
          createResearchArtifactTool,
          createSummaryArtifactTool,
          createConversationArtifactTool,
        ] as Parameters<typeof searchPages>[1][]) {
          const pages = await searchPages(opened.data, tool);
          const found = JSON.stringify(pages);
          for (const closed of ['made-again', 'built-summary', 'research-1'])
            expect(found).not.toContain(closed);
        }
      },
    ),
);
