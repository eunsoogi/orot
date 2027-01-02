import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// One listing interface for a commit tree and a checkout, so both derive inputs with the same rules:
// `paths` names every maintained file, `symlinks` the links among them, `readFile` returns the text.

const UNTRACKED_DIRECTORIES = new Set(['.git', 'node_modules', 'Pods', '.build']);
// Input derivation reads these from every commit, so they come from one Git process.
const COMMONLY_READ =
  /(?:^|\/)package\.json$|^scripts\/nutrition-reference\/|^apps\/mobile\/ios\/.+\.(?:m|mm|h|pbxproj|xcscheme)$/;
const blobs = new Map();

export const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 32e6, timeout: 5000 });

function parseTree(output) {
  const seen = new Set();
  return output
    .split('\0')
    .filter(Boolean)
    .map((raw) => {
      const m = /^([0-7]{6}) (blob|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(raw);
      if (!m || seen.has(m[4])) throw new Error('Invalid or duplicate Git tree entry');
      seen.add(m[4]);
      return { raw, path: m[4], mode: m[1], object: m[3] };
    });
}

/** Read blobs with one `git cat-file --batch`; its output is a header line, the bytes and a newline. */
function readBlobs(cwd, objects) {
  const wanted = [...new Set(objects)].filter((object) => !blobs.has(object));
  if (!wanted.length) return;
  const output = execFileSync('git', ['-C', cwd, 'cat-file', '--batch'], {
    input: wanted.join('\n') + '\n',
    maxBuffer: 128e6,
    timeout: 5000,
  });
  let offset = 0;
  for (const object of wanted) {
    const end = output.indexOf(10, offset);
    const [name, type, size] = output.toString('utf8', offset, end).split(' ');
    if (name !== object || type !== 'blob') throw new Error('Unreadable Git object: ' + object);
    const last = end + 1 + Number(size);
    blobs.set(object, output.toString('utf8', end + 1, last));
    offset = last + 1;
  }
}

/** List a commit without its working copy. Blobs are cached by object ID because an ancestor walk
 * reads almost the same content from every commit. */
export function commitFiles(cwd, commit) {
  const entries = parseTree(git(cwd, 'ls-tree', '-rz', '--full-tree', commit));
  const objects = new Map(entries.map((entry) => [entry.path, entry.object]));
  const common = () =>
    entries.filter(({ path }) => COMMONLY_READ.test(path)).map((entry) => entry.object);
  return {
    entries,
    paths: new Set(objects.keys()),
    symlinks: new Set(entries.filter((entry) => entry.mode === '120000').map(({ path }) => path)),
    /** Read many files with one Git process before they are used. */
    load: (paths) =>
      readBlobs(
        cwd,
        [...paths].map((path) => objects.get(path)),
      ),
    readFile(path) {
      const object = objects.get(path);
      if (!object) throw new Error('Missing repository file: ' + path);
      if (!blobs.has(object)) readBlobs(cwd, [object, ...common()]);
      return blobs.get(object);
    },
  };
}

function walk(root, directory = '') {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    if (UNTRACKED_DIRECTORIES.has(entry.name)) return [];
    const path = directory + entry.name;
    return entry.isDirectory() ? walk(root, path + '/') : [path];
  });
}

/** List a checkout, including new files Git has not indexed and leaving out ignored build output. */
export function checkoutFiles(root) {
  const listed = existsSync(join(root, '.git'))
    ? git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0')
    : walk(root);
  const paths = new Set();
  const symlinks = new Set();
  for (const path of listed) {
    // A tracked file that was deleted locally is still in the index but cannot be read.
    const status = path && lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!status) continue;
    paths.add(path);
    if (status.isSymbolicLink()) symlinks.add(path);
  }
  return { paths, symlinks, readFile: (path) => readFileSync(join(root, path), 'utf8') };
}
