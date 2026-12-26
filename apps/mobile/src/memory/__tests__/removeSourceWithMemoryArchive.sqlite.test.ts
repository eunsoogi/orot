import { createAgentMemory } from '@orot/agent-memory';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import type { AgentMemoryService } from '@orot/agent-memory';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import {
  subscribeLocalSourceDeletion,
  sourceDeletionDetailsInDispatch,
} from '../../storage/localDataClearEvents';
import { removeLocalSourceWithMemory } from '../removeSourceWithMemory';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
const sourceId = '123e4567-e89b-12d3-a456-426614174001';

test.each(['rollback', 'failure', 'commit', 'phase-one'] as const)(
  'linked archived answer and deletion notification follow the actual source %s',
  async mode => {
    const f = await setup(undefined, sourceId);
    const spy = jest.fn();
    const stop = subscribeLocalSourceDeletion(() => {
      spy(sourceDeletionDetailsInDispatch());
    });
    try {
      const saved = await f.save('linked-archive', {
        sources: [f.personal],
        citations: [f.personal.reference],
      });
      const summary = [1, 2, 3, 4, 5].map(
        n => `Synthetic report section ${n}.`,
      );
      let offset = 0;
      const ranges = summary.map(line => {
        const range = [offset, offset + line.length] as const;
        offset += line.length + 1;
        return range;
      });
      const reportAnswer = summary.join('\n');
      const report = await f.save('linked-strict-report', {
        answer: reportAnswer,
        entryIntent: 'possibilities',
        sources: [f.personal],
        citations: [f.personal.reference],
        possibilityOriginal: {
          version: 1,
          revision: fingerprint([1, reportAnswer, ranges]),
          ranges,
        },
      });
      const before = await f.display([saved.id, report.id]);
      expect(await f.storage.read(report.id)).toMatchObject({ id: report.id });
      expect(JSON.stringify(before)).toContain(report.id);
      expect(JSON.stringify(before)).toContain(saved.answer);
      const memory =
        mode === 'phase-one'
          ? await createAgentMemory({
              storage: new SqlCipherAgentMemoryStorage(f.db),
              embedder: {
                embed: async entries =>
                  entries.map(() => Float32Array.of(1, 0)),
              },
            })
          : ({
              async removeSource(_id: string, remove: () => Promise<boolean>) {
                return { sourceDeleted: await remove(), memoriesDeleted: 0 };
              },
            } as AgentMemoryService);
      jest.mocked(openLocalStorage).mockResolvedValue(f.repository);
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.db);
      jest.mocked(createLocalE5RagService).mockReturnValue({
        prepare: async () => {},
        async deleteChunks(_chunks: unknown, _ids: unknown, tx: typeof f.db) {
          if (mode === 'rollback') {
            await tx.execute(
              'DELETE FROM conversation_artifacts WHERE id = ?',
              [saved.id],
            );
            throw new Error('Synthetic rollback');
          }
          if (mode === 'failure' || mode === 'phase-one')
            throw new Error('Synthetic failure');
        },
      } as never);
      const remove = () =>
        removeLocalSourceWithMemory(
          sourceId,
          memory,
          undefined,
          mode === 'phase-one' ? f.repository : undefined,
        );
      if (mode === 'commit') {
        await expect(remove()).resolves.toMatchObject({ sourceDeleted: true });
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]?.[0]?.sourceRecordIds).toContain(sourceId);
        // The saved report outlives its source, so it is not named as removed.
        expect(spy.mock.calls[0]?.[0]?.artifactIds).toEqual(new Set());
        // A committed ordinary answer keeps its archived narrative, but
        // the cited record is withdrawn and the strict read can no longer use it.
        expect(await f.display([saved.id])).toMatchObject([
          { id: saved.id, answer: saved.answer, savedCitationSourceCount: 0 },
        ]);
        await expect(f.storage.read(saved.id)).resolves.toBeNull();
        await expect(f.storage.read(report.id)).resolves.toBeNull();
        expect(await f.display([report.id])).toMatchObject([
          { id: report.id, answer: reportAnswer },
        ]);
      } else if (mode === 'phase-one') {
        // No memory or saved result went before the failure, so nothing was
        // partly removed: the caller gets the plain failure and no notice.
        await expect(remove()).rejects.toThrow('Synthetic failure');
        expect(await f.repository.sourceRecords.get(sourceId)).not.toBeNull();
        expect(spy).not.toHaveBeenCalled();
        expect(await f.storage.read(report.id)).toBeNull();
        expect(await f.display([report.id])).toMatchObject([
          { id: report.id, answer: reportAnswer },
        ]);
        // The answer shows the same as after the finished deletion above.
        expect(await f.display([saved.id])).toMatchObject([
          { id: saved.id, answer: saved.answer, savedCitationSourceCount: 0 },
        ]);
      } else {
        await expect(remove()).rejects.toThrow(/Synthetic/);
        expect(spy).not.toHaveBeenCalled();
        expect(await f.display([saved.id, report.id])).toEqual(before);
        expect(await f.storage.read(report.id)).toMatchObject({
          id: report.id,
        });
      }
    } finally {
      stop();
      f.close();
    }
  },
);
