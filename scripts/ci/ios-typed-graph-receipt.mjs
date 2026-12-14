import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const maxSource = 32 * 1024 * 1024;
const profile = 'orot-typed-graph-single-realm-v1';
const entry = 'main.jsbundle';
const marker = Buffer.from(`/* ${profile} */\n`);

export function typedGraphReceipt(source, appBundleID) {
  if (
    typeof appBundleID !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]+$/.test(appBundleID) ||
    source.length <= marker.length ||
    source.length > maxSource ||
    source.includes(0) ||
    !source.subarray(-marker.length).equals(marker)
  ) {
    throw new Error('Typed Graph requires its plain single-realm Metro output');
  }
  // Refuse malformed byte sequences rather than attest lossy-decoded JS.
  new TextDecoder('utf-8', { fatal: true }).decode(source);
  return {
    schema: 2,
    profile,
    entry,
    appBundleID,
    sourceByteLength: source.length,
    sourceSHA256: createHash('sha256').update(source).digest('hex'),
  };
}

function sameFile(a, b) {
  return (
    b.isFile() &&
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeNs === b.mtimeNs &&
    a.ctimeNs === b.ctimeNs
  );
}

function readArchiveSource(product) {
  if (
    !isAbsolute(product) ||
    basename(product) !== 'Orot.app' ||
    !lstatSync(product).isDirectory() ||
    realpathSync(product) !== product
  ) {
    throw new Error('Expected the original canonical archive app directory');
  }
  const path = join(product, entry);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const first = fstatSync(fd, { bigint: true });
    if (!first.isFile() || first.size <= 0n || first.size > BigInt(maxSource)) {
      throw new Error(
        'Typed Graph source is missing or exceeds its code budget',
      );
    }
    const source = Buffer.alloc(Number(first.size));
    for (let total = 0; total < source.length;) {
      const count = readSync(fd, source, total, source.length - total, null);
      if (count === 0) throw new Error('Typed Graph source became short');
      total += count;
    }
    const extra = Buffer.alloc(1);
    if (
      readSync(fd, extra) !== 0 ||
      !sameFile(first, fstatSync(fd, { bigint: true })) ||
      !sameFile(first, lstatSync(path, { bigint: true }))
    ) {
      throw new Error('Typed Graph source changed during archive verification');
    }
    return source;
  } finally {
    closeSync(fd);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [product, appBundleID, destination] = process.argv.slice(2);
  if (process.argv.length !== 5 || !isAbsolute(destination)) {
    throw new Error(
      'Expected archive app, app bundle identifier and private receipt path',
    );
  }
  const receipt = typedGraphReceipt(readArchiveSource(product), appBundleID);
  writeFileSync(destination, JSON.stringify(receipt) + '\n', {
    flag: 'wx',
    mode: 0o644,
  });
}
