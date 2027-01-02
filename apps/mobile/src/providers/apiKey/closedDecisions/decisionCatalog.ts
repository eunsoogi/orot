import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../../storage/deviceKeychain';
import type { ApiKeyConsentCredential } from '../apiKeyCredentialStore';
import {
  catalogDecisionsModel,
  isGeminiDecisionsModel,
  type GeminiDecisionsModel,
} from './identity';

const service = 'com.orot.mobile.gemini-decisions-catalog.v1';
const account = 'gemini-decisions-catalog';
type Row = { readonly id: GeminiDecisionsModel; readonly displayName: string };
type Saved = { readonly epoch: string; readonly rows: readonly Row[] };
const listeners = new Set<() => void>();
let settled: Saved | undefined;
let revision = 0;
let generation = 0;
let writing: Promise<void> | undefined;
let readBlocked = false;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    value.trim().length > 0
  );
}

/** Use exact known protocol models, and only when the raw account page actually
 * lists them. Do this before GenerateContent purpose filtering. */
export function observeGeminiDecisionModels(page: unknown): readonly Row[] {
  const models = record(page)?.models;
  if (!Array.isArray(models)) return [];
  return models.flatMap(value => {
    const row = record(value);
    const name = row?.name;
    if (typeof name !== 'string' || !name.startsWith('models/')) return [];
    const id = name.slice('models/'.length);
    if (!isGeminiDecisionsModel(id)) return [];
    return [
      { id, displayName: label(row?.displayName) ? row.displayName : id },
    ];
  });
}

/** Legacy single-model inspection remains an exact Decision 2 lookup. */
export function observeGeminiDecisionModel(page: unknown) {
  return observeGeminiDecisionModels(page).find(
    row => row.id === catalogDecisionsModel,
  );
}

function decode(value: string): Saved | undefined {
  const saved = record(JSON.parse(value));
  if (
    !saved ||
    typeof saved.epoch !== 'string' ||
    !/^[a-f0-9]{64}$/.test(saved.epoch)
  )
    return;
  if (saved.version === undefined) {
    // Installed builds only wrote one Decision 2 value. An old record cannot
    // authorize Decision 1, even if a different slug is present in that item.
    if (saved.row === null) return { epoch: saved.epoch, rows: [] };
    const row = record(saved.row);
    if (row?.id === catalogDecisionsModel && label(row.displayName))
      return {
        epoch: saved.epoch,
        rows: [{ id: row.id, displayName: row.displayName }],
      };
    return;
  }
  if (
    saved.version !== 2 ||
    !Array.isArray(saved.rows) ||
    saved.rows.length > 2
  )
    return;
  const rows: Row[] = [];
  for (const entry of saved.rows) {
    const row = record(entry);
    const id = row?.id;
    const displayName = row?.displayName;
    if (
      !isGeminiDecisionsModel(id) ||
      !label(displayName) ||
      rows.some(existing => existing.id === id)
    )
      return;
    rows.push({ id, displayName });
  }
  return { epoch: saved.epoch, rows };
}

export function subscribeGeminiDecisionCatalog(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function store(body: string) {
  return setGenericPassword(account, body, {
    service,
    accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

/** Only a complete explicit list can publish positive choice rows. A confirmed
 * provider denial withdraws them. Both are fenced by this refresh ticket. */
export function beginGeminiDecisionCatalogRefresh(
  credential: ApiKeyConsentCredential,
  signal?: AbortSignal,
) {
  const request = ++generation;
  const rows = new Map<GeminiDecisionsModel, Row>();
  let malformed = false;
  const current = () =>
    request === generation && credential.isCurrent() && !signal?.aborted;
  return {
    current,
    observe(page: unknown) {
      if (!current()) return;
      const cursor = record(page)?.nextPageToken;
      if (
        cursor !== undefined &&
        (typeof cursor !== 'string' || cursor.length > 2048)
      ) {
        malformed = true;
        return;
      }
      for (const row of observeGeminiDecisionModels(page))
        if (!rows.has(row.id)) rows.set(row.id, row);
    },
    publish() {
      return malformed
        ? Promise.resolve()
        : publishRows(credential, [...rows.values()], current);
    },
    withdraw: () => publishRows(credential, [], current),
  };
}

function publishRows(
  credential: ApiKeyConsentCredential,
  rows: readonly Row[],
  current: () => boolean,
) {
  const value = { epoch: credential.epoch, rows };
  const next = (writing ?? Promise.resolve())
    .then(async () => {
      if (!current()) return;
      if (!readBlocked && JSON.stringify(settled) === JSON.stringify(value))
        return;
      const wasBlocked = readBlocked;
      revision++;
      readBlocked = true;
      try {
        const previous = await getGenericPassword({ service });
        if (!current()) {
          readBlocked = wasBlocked;
          return;
        }
        if (!(await store(JSON.stringify({ version: 2, ...value })))) return;
        if (!current()) {
          const restored =
            previous && previous.username === account
              ? await store(previous.password)
              : await resetGenericPassword({ service });
          readBlocked = wasBlocked || !restored;
          return;
        }
        settled = value;
        readBlocked = false;
      } catch {
        // Keep positive receipts blocked in this process if durable storage failed.
      }
    })
    .finally(() => {
      if (writing === next) writing = undefined;
      for (const listener of listeners) listener();
    });
  writing = next;
  return next;
}

/** Compatibility for single exact-row test/setup callers, never a new route. */
export function rememberGeminiDecisionCatalog(
  credential: ApiKeyConsentCredential,
  row: Row | null,
  signal?: AbortSignal,
) {
  const refresh = beginGeminiDecisionCatalogRefresh(credential, signal);
  if (row)
    refresh.observe({
      models: [{ name: `models/${row.id}`, displayName: row.displayName }],
    });
  return refresh.publish();
}

export async function readGeminiDecisionCatalogRows(
  credential: ApiKeyConsentCredential,
) {
  await writing?.catch(() => undefined);
  const valueRevision = revision;
  const isCurrent = () =>
    !writing &&
    !readBlocked &&
    credential.isCurrent() &&
    valueRevision === revision;
  if (!isCurrent()) return;
  let cached = settled?.epoch === credential.epoch ? settled : undefined;
  if (!cached) {
    try {
      const item = await getGenericPassword({ service });
      cached =
        item && item.username === account ? decode(item.password) : undefined;
    } catch {
      return;
    }
  }
  if (cached?.epoch === credential.epoch && isCurrent())
    return { rows: cached.rows, isCurrent };
}

/** A saved choice is matched exactly. It never falls back to another version. */
export async function readGeminiDecisionCatalog(
  credential: ApiKeyConsentCredential,
  model: GeminiDecisionsModel = catalogDecisionsModel,
) {
  const catalog = await readGeminiDecisionCatalogRows(credential);
  const row = catalog?.rows.find(item => item.id === model);
  if (catalog?.isCurrent() && row) return { row, isCurrent: catalog.isCurrent };
}
