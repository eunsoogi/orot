import { expectMaterialArchive } from './expectMaterialArchive';
import type { SqlDatabase } from '@orot/storage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { generatedMaterialSelection } from '../generatedMaterialSelection';
import * as protection from '../conversationRecordingPickerPage';

export async function expectSelectedMaterial(
  database: SqlDatabase,
  kind: string,
) {
  const check = jest
    .spyOn(protection, 'currentRecordingProtection')
    .mockResolvedValue(true);
  try {
    const catalog = await generatedMaterialSelection(
      guardedNativeDatabase(database),
      () => true,
    );
    const row = catalog?.rows.find(candidate => candidate.kind === kind);
    expect(row).toBeDefined();
    const pick = await catalog!.pick(row!);
    const payload = await pick?.read();
    expect(payload?.content).toBeDefined();
    expect(JSON.parse(payload!.content)).toMatchObject({
      kind,
      sections: expect.arrayContaining([
        expect.objectContaining({ title: expect.any(String) }),
      ]),
    });
    expect(payload?.content).not.toMatch(
      /sourceRecordIds|sourceSnapshot|supportingEvidence|archivedSectionCitations|synthetic-unchanged-observation|Synthetic answer based on revision/,
    );
    await expectMaterialArchive(database, pick!, catalog!.remove);
    expect(await pick!.read()).toBeUndefined();
  } finally {
    check.mockRestore();
  }
}
