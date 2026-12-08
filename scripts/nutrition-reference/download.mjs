import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Downloads the public source files pinned in the manifest into a local cache and verifies each one.
 *
 * A cached file is reused only when its SHA-256 still matches the manifest. A download that fails, returns a
 * non-200 status, or produces different bytes throws; nothing is skipped silently and a mismatched file never
 * stays in the cache.
 */

export class SourceVerificationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SourceVerificationError';
  }
}

export async function sha256OfFile(path) {
  const hash = createHash('sha256');
  let byteCount = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    byteCount += chunk.length;
  }
  return { sha256: hash.digest('hex'), byteCount };
}

/** Finds the manifest entry pinning one source file declared in `sources.mjs`. */
export function pinnedFile(manifest, file) {
  for (const dataset of manifest.datasets) {
    const pinned = dataset.files.find((item) => item.fileDataId === file.fileDataId);
    if (pinned) return pinned;
  }
  throw new SourceVerificationError(`The manifest does not pin ${file.originalName}.`);
}

function mismatch(file, pinned, actual) {
  return new SourceVerificationError(
    `${file.originalName}: expected SHA-256 ${pinned.sha256} (${pinned.byteCount} bytes), ` +
      `got ${actual.sha256} (${actual.byteCount} bytes) from ${pinned.downloadUrl}. ` +
      'The portal file changed; review it and rebuild the manifest as described in docs/nutrition-reference.md.',
  );
}

/**
 * Makes `<directory>/<file.name>` hold the exact pinned bytes, downloading with `fetchImpl` when needed.
 * Returns `'cached'` or `'downloaded'`.
 */
export async function ensureSourceFile(
  file,
  pinned,
  directory,
  { fetchImpl = fetch, log = () => {} } = {},
) {
  mkdirSync(directory, { recursive: true });
  const path = join(directory, file.name);
  if (existsSync(path)) {
    const cached = await sha256OfFile(path);
    if (cached.sha256 === pinned.sha256) return 'cached';
    log(`${file.name}: cached copy does not match the manifest; downloading again`);
    rmSync(path, { force: true });
  }
  const partial = `${path}.part`;
  rmSync(partial, { force: true });
  log(`${file.name}: downloading ${pinned.byteCount} bytes from ${pinned.downloadUrl}`);
  let response;
  try {
    response = await fetchImpl(pinned.downloadUrl, { redirect: 'follow' });
  } catch (error) {
    throw new SourceVerificationError(
      `${file.originalName}: download failed (${[error.message, error.cause?.code ?? error.cause?.message].filter(Boolean).join(': ')}) from ${pinned.downloadUrl}.`,
    );
  }
  if (response.status !== 200 || !response.body) {
    throw new SourceVerificationError(
      `${file.originalName}: download returned HTTP ${response.status} from ${pinned.downloadUrl}.`,
    );
  }
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial));
  } catch (error) {
    rmSync(partial, { force: true });
    throw new SourceVerificationError(
      `${file.originalName}: download was interrupted (${error.message}).`,
    );
  }
  const actual = await sha256OfFile(partial);
  if (actual.sha256 !== pinned.sha256 || actual.byteCount !== pinned.byteCount) {
    rmSync(partial, { force: true });
    throw mismatch(file, pinned, actual);
  }
  renameSync(partial, path);
  return 'downloaded';
}
