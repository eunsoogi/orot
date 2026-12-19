import { modelCatalogResponseSignals } from '../providers/modelCatalogResponseSignals';
import {
  modelLifecycleDates,
  shutdownHasTakenEffect,
  type ModelShutdownDates,
} from '../providers/openAiResponses/openAiModelLifecycle';

/** Only an explicit denial from the verified provider response withdraws a
 * previously observed account catalog, not request or transport failures. */
export class OpenAiCatalogAccessDenied extends Error {
  constructor() {
    super('access');
  }
}

type CatalogRow = { readonly id: string; readonly shutdown_date?: unknown };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function containsContinuation(value: Record<string, unknown>) {
  if (
    (value.has_more !== undefined && value.has_more !== false) ||
    (value.partial !== undefined && value.partial !== false) ||
    (value.truncated !== undefined && value.truncated !== false)
  )
    return true;
  return [
    'next',
    'next_cursor',
    'next_page',
    'next_page_token',
    'nextPageToken',
  ].some(
    key => value[key] !== undefined && value[key] !== null && value[key] !== '',
  );
}

/** Only a full Models list can retire absent rows. Missing legacy object tags
 * are compatible, but contradictory tags and malformed identities are not. */
function completeCatalog(value: unknown): readonly CatalogRow[] | undefined {
  if (
    !record(value) ||
    !Array.isArray(value.data) ||
    (value.object !== undefined && value.object !== 'list') ||
    (value.error !== undefined && value.error !== null) ||
    containsContinuation(value)
  )
    return;

  const rows: CatalogRow[] = [];
  for (const row of value.data) {
    if (
      !record(row) ||
      typeof row.id !== 'string' ||
      !row.id ||
      /\s/.test(row.id) ||
      [...row.id].some(
        part => part.charCodeAt(0) < 0x20 || part.charCodeAt(0) === 0x7f,
      ) ||
      (row.object !== undefined && row.object !== 'model') ||
      (row.created !== undefined &&
        (typeof row.created !== 'number' ||
          !Number.isSafeInteger(row.created) ||
          row.created < 0)) ||
      (row.owned_by !== undefined &&
        (typeof row.owned_by !== 'string' || !row.owned_by.trim()))
    )
      return;
    // This is not the route's model-ID filter. Valid unrelated provider rows
    // may remain in the full list without being eligible in this picker.
    rows.push({ id: row.id, shutdown_date: row.shutdown_date });
  }
  return rows;
}

/** Explicit catalog refresh only. Account access stays in the device credential store. */
export async function discoverApiModels(
  signal: AbortSignal,
  snapshot: () => Promise<{ revision: number; apiKey: string }>,
  isCurrent: (revision: number) => Promise<boolean>,
  validModelId = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-zA-Z0-9._-]{1,200}$/.test(id),
): Promise<{
  revision: number;
  ids: string[];
  shutdownDates?: ModelShutdownDates;
}> {
  const { revision, apiKey } = await snapshot();
  const value = { apiKey };
  if (signal.aborted || !(await isCurrent(revision)))
    throw new Error('account-changed');
  if (!value.apiKey) throw new Error('no-account');
  if (value.apiKey.length > 4096 || !/^[\x21-\x7e]+$/.test(value.apiKey))
    throw new Error('access');
  let response: Response;
  try {
    const options: RequestInit & { redirect: 'error' } = {
      headers: { Authorization: `Bearer ${value.apiKey}` },
      signal,
      redirect: 'error',
    };
    response = await fetch('https://api.openai.com/v1/models', options);
  } catch {
    throw new Error('network');
  }
  // RN iOS drops original headers on redirects; also reject redirected results.
  // Do not treat fetch's redirect option alone as an enforced native boundary.
  if (response.url !== 'https://api.openai.com/v1/models')
    throw new Error('redirect');
  if (response.status === 401 || response.status === 403)
    throw new OpenAiCatalogAccessDenied();
  if (response.status === 429) throw new Error('rate-limit');
  if (!response.ok) throw new Error('server');
  const { contentRange, linkNext } = modelCatalogResponseSignals(
    response.headers,
  );
  if (response.status !== 200 || contentRange || linkNext)
    throw new Error('invalid');
  if (signal.aborted) throw new Error('network');
  // React Native can finish fetching headers before its body reader settles.
  // A cancelled refresh must release the caller even if that reader stays pending.
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('network'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  let payload: unknown;
  try {
    payload = await Promise.race([response.json(), cancelled]);
  } catch {
    throw new Error(signal.aborted ? 'network' : 'invalid');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  if (signal.aborted) throw new Error('network');
  const rows = completeCatalog(payload);
  if (!rows) throw new Error('invalid');
  if (!(await isCurrent(revision))) throw new Error('account-changed');
  const entries = rows.flatMap(item =>
    validModelId(item.id) ? [[item.id, item.shutdown_date] as const] : [],
  );
  const ids = [...new Set(entries.map(([id]) => id))];
  const lifecycle = modelLifecycleDates(entries);
  const current = ids.filter(
    id =>
      !lifecycle.invalid.has(id) &&
      !shutdownHasTakenEffect(lifecycle.dates.get(id)),
  );
  const shutdownDates = current.flatMap(id => {
    const date = lifecycle.dates.get(id);
    return date ? [[id, date] as const] : [];
  });
  return {
    revision,
    ids: current,
    ...(shutdownDates.length ? { shutdownDates } : {}),
  };
}
