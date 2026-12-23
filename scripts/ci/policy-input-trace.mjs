import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const NEW_PROCESS = /^(?:clone3?|v?fork)\(.*\) = (\d+)/;
const PATH_CALL =
  /^([a-z0-9_]+)\((?:(?:AT_FDCWD|\d+)(?:<((?:[^>\\]|\\.)*)>)?, )?"((?:[^"\\]|\\.)*)"/;
const RESULT = / = (-?\d+)(?:<((?:[^>\\]|\\.)*)>)?(?: ([A-Z]+)\b[^=]*)?$/;
// These calls create or change files; their targets are outputs rather than inputs.
const WRITES = /^(?:mkdir|mknod|unlink|rmdir|chmod|fchmodat|chown|fchownat|lchown|utime|truncate)/;

/** Decode strace's C-style string, including UTF-8 bytes written as octal escapes. */
export function decodeTraceString(text) {
  if (!text.includes('\\')) return text;
  const bytes = [];
  const named = { n: 10, t: 9, r: 13, v: 11, f: 12 };
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== '\\') {
      bytes.push(...Buffer.from(text[index]));
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(text.slice(index + 1, index + 4))?.[0];
    if (octal) {
      bytes.push(Number.parseInt(octal, 8));
      index += octal.length;
    } else {
      index += 1;
      bytes.push(named[text[index]] ?? text.charCodeAt(index));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Interpret one syscall line relative to the process's directory. */
export function parseTraceLine(line, cwd) {
  const child = NEW_PROCESS.exec(line);
  if (child) return { kind: 'process', pid: child[1] };
  const listing = /^getdents(?:64)?\(\d+<((?:[^>\\]|\\.)*)>/.exec(line);
  if (listing) return { kind: 'list', paths: [decodeTraceString(listing[1])] };
  const directory = /^fchdir\(\d+<((?:[^>\\]|\\.)*)>\) = 0/.exec(line);
  if (directory) return { kind: 'cwd', path: decodeTraceString(directory[1]) };
  const call = PATH_CALL.exec(line);
  if (!call || WRITES.test(call[1])) return null;
  const [, name, base, text] = call;
  const path = posix.resolve(base ? decodeTraceString(base) : cwd, decodeTraceString(text));
  const result = RESULT.exec(line);
  if (name === 'chdir') return result?.[1] === '0' ? { kind: 'cwd', path } : null;
  if (/\bO_WRONLY\b/.test(line)) return null;
  // A directory's metadata only shows that it exists, unlike a listing of its entries.
  if (/\bst(?:x)?_mode=S_IFDIR\b/.test(line) || /\bO_DIRECTORY\b/.test(line))
    return { kind: 'directory', paths: [path] };
  // An opened descriptor names the real file behind any symbolic link.
  const opened = result?.[2] ? [decodeTraceString(result[2])] : [];
  return { kind: 'read', paths: [path, ...opened] };
}

/** Combine the repository reads of every process that one policy test started. */
export function readTraces(directory, root) {
  const files = new Map(
    readdirSync(directory).map((name) => [name.slice(name.lastIndexOf('.') + 1), name]),
  );
  const reads = { files: new Set(), lists: new Set(), directories: new Set() };
  const relative = (path) =>
    path === root ? '.' : path.startsWith(`${root}/`) ? path.slice(root.length + 1) : null;
  // Process IDs grow, so the last entry is the first process of this test. A parent killed before
  // its spawn call returns leaves a child without a recorded parent; it is still read here.
  const remaining = [...files.keys()].sort((left, right) => right - left);
  const pending = [];
  while (pending.length || remaining.length) {
    let { pid, cwd } = pending.pop() ?? { pid: remaining.pop(), cwd: root };
    if (!files.has(pid)) continue;
    const lines = readFileSync(join(directory, files.get(pid)), 'utf8').split('\n');
    files.delete(pid);
    for (const line of lines) {
      // The tracer prints the real directory for these calls, whatever the parent was doing.
      const current = /\(AT_FDCWD<((?:[^>\\]|\\.)*)>/.exec(line)?.[1];
      if (current) cwd = decodeTraceString(current);
      const event = parseTraceLine(line, cwd);
      if (!event) continue;
      if (event.kind === 'process') pending.push({ pid: event.pid, cwd });
      else if (event.kind === 'cwd') cwd = event.path;
      else {
        const target = { list: 'lists', directory: 'directories' }[event.kind] ?? 'files';
        for (const path of event.paths.map(relative)) if (path !== null) reads[target].add(path);
      }
    }
  }
  return reads;
}
