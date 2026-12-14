import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

export const plist = (fields) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">' +
  encode(fields) +
  '</plist>\n';

function encode(value) {
  if (typeof value === 'string') {
    if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error('Invalid fixed plist value');
    return '<string>' + value + '</string>';
  }
  if (Array.isArray(value)) return '<array>' + value.map(encode).join('') + '</array>';
  return (
    '<dict>' +
    Object.entries(value)
      .map(([key, entry]) => '<key>' + key + '</key>' + encode(entry))
      .join('') +
    '</dict>'
  );
}

export function samePathDirectory(path) {
  if (
    !isAbsolute(path) ||
    resolve(path) !== path ||
    realpathSync(path) !== path ||
    !lstatSync(path).isDirectory()
  ) {
    throw new Error('Expected an absolute, canonical directory without links');
  }
  return path;
}

export function readPinned(root, relative, expected, limit) {
  if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw new Error('Missing exact runtime pin');
  const source = join(root, relative);
  if (realpathSync(source) !== source) throw new Error('Linked input is not permitted');
  const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = fstatSync(fd);
    if (!file.isFile() || file.size <= 0 || file.size > limit)
      throw new Error('Invalid pinned input file bounds');
    const bytes = Buffer.alloc(file.size);
    let offset = 0;
    while (offset < bytes.length) {
      const size = readSync(fd, bytes, offset, bytes.length - offset);
      if (size === 0) break;
      offset += size;
    }
    if (
      offset !== file.size ||
      readSync(fd, Buffer.alloc(1), 0, 1) !== 0 ||
      createHash('sha256').update(bytes).digest('hex') !== expected
    ) {
      throw new Error('Runtime input did not match the reviewed pin: ' + relative);
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function copyPinned(root, relative, expected, output, limit, executable = false) {
  const bytes = readPinned(root, relative, expected, limit);
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
  writeFileSync(output, bytes, { flag: 'wx', mode: executable ? 0o700 : 0o600 });
}
