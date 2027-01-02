import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from '../storage/deviceKeychain';
import { confirmFirstExport } from './dietPrompts';

const service = 'com.orot.mobile.diet-export-acknowledged.v1';
const account = 'diet-export';

/**
 * The first export explains once that exported photos live outside 오롯 (SPEC 4.4). "계속" is
 * kept on the device; a store that cannot be read asks again rather than skip the notice.
 * Resolves false when the person cancels.
 */
export async function acknowledgeMealExport(): Promise<boolean> {
  const saved = await getGenericPassword({ service }).catch(() => null);
  if (saved && typeof saved === 'object' && saved.password === 'true')
    return true;
  if (!(await confirmFirstExport())) return false;
  try {
    await setGenericPassword(account, 'true', {
      service,
      accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch {
    // Not kept: the notice shows again next time, which is safe.
  }
  return true;
}
