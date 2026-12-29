import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { isCurrentLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { runWithDiseaseConversationPhotos } from '../diseaseConversationEvidence';
import { visitNow } from '../testSupport/visitConversationEvidenceFixture';

/** The inventory opens normally; a write during the photo read retires its revision,
 * so the check before sending reads the inventory again and that read fails. */
test.each(['revision', 'owner'] as const)(
  'a failed recheck of a retired photo inventory never falls back to text (%s)',
  async state => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      await f.add('1', [firstJPEG]);
      const read = f.read.getMockImplementation()!;
      f.read.mockImplementation(async (...args: Parameters<typeof read>) => {
        const photo = await read(...args);
        await f.store.createSession(
          'concurrent-session',
          await f.store.currentGeneration(),
        );
        return photo;
      });
      const execute = f.archive.execute.bind(f.archive);
      let inventoryReads = 0;
      jest.spyOn(f.archive, 'execute').mockImplementation(async (sql, args) => {
        if (
          !sql.includes('SELECT MIN(p.attached_at)') ||
          ++inventoryReads === 1
        )
          return execute(sql, args);
        if (state === 'owner')
          jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(false);
        throw new Error('synthetic recheck failure');
      });
      const run = jest.fn(async () => 'synthetic text report');
      await expect(
        runWithDiseaseConversationPhotos({
          selected: f.selected,
          signal: f.photo.controller.signal,
          now: visitNow,
          run,
          stale: () => 'stale',
        }),
      ).rejects.toThrow('synthetic recheck failure');
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(inventoryReads).toBe(2);
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
