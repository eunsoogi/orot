import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { createRecordsRootPaintOwner } from '../useRecordsRootPaintOwner';

const database = {} as RecentMaterialReadyLease['database'];
const replacement = {} as RecentMaterialReadyLease['database'];

test('only a live admitted canonical database can grant retained paint', () => {
  let canonical = database;
  let readAdmitted = true;
  const receipts = createRecordsRootPaintOwner(target => target === canonical);
  const first = { database, isCurrent: () => readAdmitted };
  const paint = receipts.observe(first);
  expect(paint?.isCurrent()).toBe(true);

  // An ordinary cover parks the display witness but expires the read grant.
  readAdmitted = false;
  expect(first.isCurrent()).toBe(false);
  expect(paint?.isCurrent()).toBe(true);
  expect(receipts.observe(first)).toBeUndefined();
  const afterCover = { database, isCurrent: () => true };
  expect(receipts.observe(afterCover)).toBe(paint);

  // Real privacy revocation cannot revive a previously admitted grant.
  receipts.retire(afterCover);
  expect(paint?.isCurrent()).toBe(false);
  expect(receipts.observe(afterCover)).toBeUndefined();
  const newGrant = { database, isCurrent: () => true };
  expect(receipts.observe(newGrant)).not.toBe(paint);
  const afterUnlock = receipts.observe(newGrant);
  expect(afterUnlock?.isCurrent()).toBe(true);

  canonical = replacement;
  expect(afterUnlock?.isCurrent()).toBe(false);
  canonical = database;
  expect(afterUnlock?.isCurrent()).toBe(false);
});
