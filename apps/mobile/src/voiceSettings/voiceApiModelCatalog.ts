import {
  modelLifecycleDates,
  shutdownHasTakenEffect,
  type ModelShutdownDates,
} from '../providers/openAiResponses/openAiModelLifecycle';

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
    throw new Error('access');
  if (response.status === 429) throw new Error('rate-limit');
  if (!response.ok) throw new Error('server');
  if (signal.aborted) throw new Error('network');
  // React Native can finish fetching headers before its body reader settles.
  // A cancelled refresh must release the caller even if that reader stays pending.
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(new Error('network'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  let payload: { data?: { id?: unknown; shutdown_date?: unknown }[] };
  try {
    payload = await Promise.race([response.json(), cancelled]);
  } catch {
    throw new Error(signal.aborted ? 'network' : 'invalid');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  if (signal.aborted) throw new Error('network');
  if (!Array.isArray(payload?.data)) throw new Error('invalid');
  if (!(await isCurrent(revision))) throw new Error('account-changed');
  const entries = payload.data.flatMap(item =>
    validModelId(item?.id) ? [[item.id, item.shutdown_date] as const] : [],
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
