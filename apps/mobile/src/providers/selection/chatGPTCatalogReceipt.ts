import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import {
  chatGPTCredentialMutation,
  readChatGPTConsentCredential,
} from '../chatGPTConsentIdentity';
import { isIssuedClientID } from '../openaiAccountSummary';
import type { ChatGPTSelectionServices } from './chatGPTServices';
import type { ProviderSelectionOption } from './types';

const prefix = 'com.orot.mobile.chatgpt-visible-models.v1';
const itemName = 'chatgpt-visible-models';
type ModelRow = { readonly slug: string; readonly displayName: string };
type Credential = NonNullable<
  Awaited<ReturnType<typeof readChatGPTConsentCredential>>
>;
type CatalogOwner = {
  requested: number;
  published: number;
  readBlocked: boolean;
  write?: Promise<boolean>;
};
const owners = new Map<string, CatalogOwner>();
const reviewCommits = new WeakMap<
  ProviderSelectionOption,
  () => Promise<boolean>
>();

function ownerFor(account: string): CatalogOwner {
  let owner = owners.get(account);
  if (!owner) {
    owner = { requested: 0, published: 0, readBlocked: false };
    owners.set(account, owner);
  }
  return owner;
}

function rowsFrom(value: unknown): readonly ModelRow[] | null {
  if (!Array.isArray(value) || value.length > 256) return null;
  const slugs = new Set<string>();
  const rows: ModelRow[] = [];
  for (const row of value) {
    const { slug, displayName } = (row ?? {}) as Partial<ModelRow>;
    if (
      typeof slug !== 'string' ||
      !slug ||
      slug.length > 256 ||
      slug !== slug.trim() ||
      slugs.has(slug) ||
      typeof displayName !== 'string' ||
      !displayName.trim() ||
      displayName.length > 160
    )
      return null;
    slugs.add(slug);
    rows.push({ slug, displayName });
  }
  return rows;
}

function writeReceipt(service: string, value: string) {
  return setGenericPassword(itemName, value, {
    service,
    accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

/** Serialize same-owner durable changes. No read can consume an uncommitted
 * update or resurrect a removed row after a failed write in this process. */
function publish(
  account: string,
  owner: CatalogOwner,
  credential: Credential,
  rows: readonly ModelRow[],
  current: () => boolean,
) {
  const allowed = () => current() && credential.isCurrent();
  const service = `${prefix}.${account}`;
  const write = (owner.write ?? Promise.resolve(false))
    .then(async () => {
      if (!allowed()) return false;
      const previousBlock = owner.readBlocked;
      owner.published++;
      owner.readBlocked = true;
      try {
        const before = await getGenericPassword({ service });
        if (!allowed()) {
          owner.readBlocked = previousBlock;
          return false;
        }
        if (
          !(await writeReceipt(
            service,
            JSON.stringify({
              version: 1,
              account,
              epoch: credential.epoch,
              rows,
            }),
          ))
        )
          return false;
        if (!allowed()) {
          // A superseded/cancelled write must not become the next launch's receipt.
          const restored = before
            ? await writeReceipt(service, before.password)
            : await resetGenericPassword({ service });
          owner.readBlocked = previousBlock || !restored;
          return false;
        }
        owner.readBlocked = false;
        return true;
      } catch {
        return false;
      }
    })
    .finally(() => {
      if (owner.write === write) owner.write = undefined;
    });
  owner.write = write;
  return write;
}

/** Only the existing explicit native list operation can create a receipt.
 * It already selects the issued account and filters server visibility. No
 * display-cache rows, settled selection, or UI-supplied flags are authority. */
export async function refreshChatGPTCatalog(
  account: string,
  services: Pick<ChatGPTSelectionServices, 'listModels'>,
  routeCurrent: () => boolean,
) {
  const mutation = chatGPTCredentialMutation.capture();
  if (!isIssuedClientID(account) || !mutation || !routeCurrent()) return;
  const owner = ownerFor(account);
  const generation = ++owner.requested;
  const credential = await readChatGPTConsentCredential().catch(() => null);
  const current = () =>
    routeCurrent() &&
    mutation() &&
    owner.requested === generation &&
    (credential?.isCurrent() ?? true);
  if (!current()) return;
  const result = await services.listModels(account);
  if (!current()) return;
  const rows = result.ok ? rowsFrom(result.value) : null;
  if (result.ok && !rows)
    throw new Error('The ChatGPT model catalog is invalid.');
  if (
    credential &&
    (rows || (!result.ok && result.error.code === 'authentication_required'))
  ) {
    if (!(await publish(account, owner, credential, rows ?? [], current))) {
      if (current())
        throw new Error('The ChatGPT model catalog could not be saved.');
      return;
    }
  }
  if (!current()) return;
  // Existing explicit model review can initialize a legacy account's epoch.
  // Until then this candidate is intentionally neither durable nor restorable.
  return {
    result,
    keepForReview(options: readonly ProviderSelectionOption[]) {
      if (credential || !rows || !current()) return;
      for (const option of options) {
        const slug = option.modelId;
        if (
          option.provider.id !== `chatgpt-plan:${account}:${slug}` ||
          !rows.some(row => row.slug === slug)
        )
          continue;
        reviewCommits.set(option, async () => {
          if (!current()) return false;
          const reviewed = await readChatGPTConsentCredential();
          return reviewed?.isCurrent() && current()
            ? publish(account, owner, reviewed, rows, current)
            : false;
        });
      }
    },
  };
}

export async function rememberReviewedChatGPTCatalog(
  option: ProviderSelectionOption,
) {
  const commit = reviewCommits.get(option);
  reviewCommits.delete(option);
  await commit?.();
}

/** Read an exact successful list, never refresh, reauthenticate or grant.
 * Missing or mismatched receipts deliberately leave the saved pair unchanged. */
export async function readSavedChatGPTCatalogModel(
  account: string,
  slug: string,
) {
  if (!isIssuedClientID(account)) return;
  const credential = await readChatGPTConsentCredential();
  if (!credential?.isCurrent()) return;
  const owner = ownerFor(account);
  await owner.write;
  if (owner.write || owner.readBlocked) return;
  const published = owner.published;
  const current = () =>
    published === owner.published &&
    !owner.write &&
    !owner.readBlocked &&
    credential.isCurrent();
  if (!current()) return;
  const raw = await getGenericPassword({ service: `${prefix}.${account}` });
  if (!raw || raw.username !== itemName || !current()) return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw.password);
  } catch {
    return;
  }
  if (!decoded || typeof decoded !== 'object') return;
  const {
    version,
    account: stored,
    epoch,
    rows,
  } = decoded as Record<string, unknown>;
  if (version !== 1 || stored !== account || epoch !== credential.epoch) return;
  const model = rowsFrom(rows)?.find(row => row.slug === slug);
  if (model && current()) return { model, epoch: credential.epoch, current };
}
