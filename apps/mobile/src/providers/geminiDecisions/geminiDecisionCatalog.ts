import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import type { ApiKeyConsentCredential } from '../apiKey/apiKeyCredentialStore';
import { geminiDecisionsModel } from './geminiDecisionsIdentity';

const service = 'com.orot.mobile.gemini-decisions-catalog.v1';
const account = 'gemini-decisions-catalog';
type Row = {
  readonly id: typeof geminiDecisionsModel;
  readonly displayName: string;
};
type Saved = { readonly epoch: string; readonly row: Row | null };
const listeners = new Set<() => void>();
let settled: Saved | undefined;
let revision = 0;
let queue: Promise<unknown> = Promise.resolve();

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

/** Read the exact returned model before filtering generic GenerateContent rows.
 * The public Decisions endpoint defines this one route-compatible model ID;
 * returned model metadata—not the docs—proves its presence for this key. */
export function observeGeminiDecisionModel(page: unknown): Row | undefined {
  const rows = record(page)?.models;
  if (!Array.isArray(rows)) return;
  const match = rows.find(
    row => record(row)?.name === 'models/' + geminiDecisionsModel,
  );
  if (!match) return;
  const displayName = record(match)?.displayName;
  return {
    id: geminiDecisionsModel,
    displayName: label(displayName) ? displayName : geminiDecisionsModel,
  };
}
function decode(value: string): Saved | undefined {
  const saved = record(JSON.parse(value));
  if (
    !saved ||
    typeof saved.epoch !== 'string' ||
    !/^[a-f0-9]{64}$/.test(saved.epoch)
  )
    return;
  if (saved.row === null) return { epoch: saved.epoch, row: null };
  const row = record(saved.row);
  if (row?.id !== geminiDecisionsModel || !label(row.displayName)) return;
  return {
    epoch: saved.epoch,
    row: { id: geminiDecisionsModel, displayName: row.displayName },
  };
}

export function subscribeGeminiDecisionCatalog(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Writes only a successful explicit catalog Refresh for the unrotated key. */
export function rememberGeminiDecisionCatalog(
  credential: ApiKeyConsentCredential,
  row: Row | null,
  signal?: AbortSignal,
) {
  const before = () => credential.isCurrent() && !signal?.aborted;
  const next = queue
    .catch(() => undefined)
    .then(async () => {
      if (!before()) return;
      const value: Saved = { epoch: credential.epoch, row };
      if (
        settled?.epoch === value.epoch &&
        settled.row?.id === value.row?.id &&
        settled.row?.displayName === value.row?.displayName
      )
        return;
      const attempt = ++revision;
      try {
        const saved = await setGenericPassword(account, JSON.stringify(value), {
          service,
          accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
        if (!saved) throw new Error('Gemini catalog cache unavailable');
        if (attempt === revision && before()) settled = value;
      } catch {
        // A failed write cannot leave a prior allow record selectable in this process.
        settled = { epoch: credential.epoch, row: null };
        await resetGenericPassword({ service }).catch(() => false);
      } finally {
        if (attempt === revision && before())
          for (const listener of listeners) listener();
      }
    });
  queue = next;
  return next;
}

/** A revisit performs only an exact credential/metadata Keychain read, never a GET. */
export async function readGeminiDecisionCatalog(
  credential: ApiKeyConsentCredential,
) {
  await queue.catch(() => undefined);
  if (!credential.isCurrent()) return;
  const currentRevision = revision;
  let saved = settled?.epoch === credential.epoch ? settled : undefined;
  if (!saved) {
    try {
      const item = await getGenericPassword({ service });
      saved =
        item && item.username === account ? decode(item.password) : undefined;
    } catch {
      return;
    }
  }
  if (
    !saved?.row ||
    saved.epoch !== credential.epoch ||
    !credential.isCurrent() ||
    currentRevision !== revision
  )
    return;
  const result = saved.row;
  return {
    row: result,
    isCurrent: () => credential.isCurrent() && currentRevision === revision,
  };
}
