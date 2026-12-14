import type { SqlDatabase } from '@orot/storage';

/** Capture identity in the same snapshot as the rendered object. A copied
 * preview, citation or reconstructed body cannot inherit this association. */
type Identity = {
  database: SqlDatabase;
  id: string;
  createdAt: string;
  kind: 'health_summary' | 'daily_report' | 'possibilities';
  version: string;
};
const identities = new WeakMap<object, Identity>();
export const savedReportIdentity = (body: object) => identities.get(body);
export function rememberSavedReport(body: object, identity: Identity) {
  identities.set(body, identity);
}
