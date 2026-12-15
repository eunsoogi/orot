import { decodeOverviewStepChangeReceipt } from '../overviewStepChangeFact';

/** Decode the stored JSON before exercising a typed comparison reader. */
export function comparisonReceipt(value: unknown) {
  const receipt = decodeOverviewStepChangeReceipt(value);
  if (!receipt) throw new Error('Invalid saved comparison receipt.');
  return receipt;
}
