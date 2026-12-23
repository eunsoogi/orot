import { basename, dirname, extname } from 'node:path';
import { moduleReferences } from './module-references.mjs';
import { rubyReferences } from './ruby-references.mjs';
import {
  PACKAGE_IMPORT,
  RELATIVE_IMPORT,
  repositoryJoin,
  resolveImport,
} from './script-closure.mjs';
import { shellReferences } from './shell-references.mjs';
import { preloadReferences, workflowReferences } from './workflow-references.mjs';

// Repository tooling lives here. Everything below is about which of it a job can reach.
const TOOL_PATH = /^(?:scripts|\.github)\//;
const RUBY = '.rb';
const READERS = new Map([
  ...['.sh', '.bash', '.env'].map((extension) => [extension, shellReferences]),
  ...['.mjs', '.cjs', '.js', '.mts', '.ts'].map((extension) => [extension, moduleReferences]),
  ...['.yml', '.yaml'].map((extension) => [extension, workflowReferences]),
  [RUBY, rubyReferences],
]);
// Files that a tool reads or compiles. Any other reached tool may load files in a way nothing here reads.
const DATA =
  /\.(?:json|jsonc|lock|txt|md|plist|swift|c|cc|cpp|h|hpp|m|mm|png|patch|sql|csv|tsv|xcconfig|strings)$|(?:^|\/)Gemfile$/;
const NODE_MODULE = new Set(['.mjs', '.cjs', '.js', '.mts', '.ts']);
// Take whole words first: matching the extension inside one expression backtracks on long words.
const WORD = /[\w@.+/-]+/g;
const FILE_NAME = /^.*[\w@+-]\.(?:mjs|cjs|js|mts|ts|sh|bash|rb|py|swift|json|ya?ml|txt|plist)\b/;
const ROOTED = /(?:^|\/)((?:apps|packages|scripts|vendor|\.github)\/.+)$/;
// A whole tool directory, either as a path or as the first quoted part of a joined path.
const DIRECTORY =
  /(?:^|[^\w@.+-])((?:scripts|\.github)(?:\/[\w@.+-]+)+)\/?(?=$|[\s'"`)\],;])|['"`](scripts|\.github)\/?['"`]/gm;
// Names or modules computed at run time cannot be followed from the text.
const COMPUTED_NAME =
  /(?:\$(?:\{[^}]*\}|\w+)|\+\s*['"`])[\w.-]*\.(?:mjs|cjs|js|mts|ts|sh|bash|rb|py|json|ya?ml|txt|plist)\b/;
const OWN_DIRECTORY_LISTING =
  /\b(?:readdir|opendir|glob)(?:Sync)?\(\s*(?:import\.meta|new URL|__dirname|dirname\(|fileURLToPath)/;
const INSTALL_SCRIPTS = new Set(['preinstall', 'install', 'postinstall', 'prepare']);

// The main fingerprint walks many commits whose tools hardly differ.
const results = new Map();
function remembered(reader, text) {
  if (!results.has(reader)) results.set(reader, new Map());
  const known = results.get(reader);
  if (!known.has(text)) known.set(text, reader(text));
  return known.get(text);
}

const isWorkspaceManifest = (path) =>
  basename(path) === 'package.json' && !path.startsWith('vendor/');

/** Commands that `pnpm install` runs, plus package scripts a pnpm command line names. */
function packageCommands(files) {
  const scripts = [...files.paths]
    .filter(isWorkspaceManifest)
    .flatMap((path) => Object.entries(JSON.parse(files.readFile(path)).scripts ?? {}));
  return {
    packages: new Set(
      [...files.paths]
        .filter(isWorkspaceManifest)
        .map((path) => JSON.parse(files.readFile(path)).name),
    ),
    installed: scripts.filter(([name]) => INSTALL_SCRIPTS.has(name)).map(([, command]) => command),
    named(text) {
      const words = new Set(
        text.split('\n').flatMap((line) => (/\bpnpm\b/.test(line) ? line.split(/[\s'"]+/) : [])),
      );
      return scripts.filter(([name]) => words.has(name)).map(([, command]) => command);
    },
  };
}

/**
 * Follow the repository tools reachable from entry files and command texts. A tool counts when a
 * reached file imports it, runs it through a local action or package script, or mentions its file name
 * at all, so sibling lookups such as join(directory, 'helper.mjs') are covered without evaluating code.
 * Mentions in comments only add inputs. `names` and `directories` also match files that a change
 * deleted. `unresolved` lists what could not be followed; callers must then treat all paths as inputs.
 */
export function toolClosure(files, entries, { texts = [], shellTexts = [] } = {}) {
  const tools = { paths: new Set(), names: new Set(), directories: new Set(), unresolved: [] };
  const byName = new Map();
  for (const path of files.paths) {
    if (!TOOL_PATH.test(path)) continue;
    byName.set(basename(path), [...(byName.get(basename(path)) ?? []), path]);
  }
  const commands = packageCommands(files);
  const scanned = new Set();
  const pending = [...entries];
  const imported = new Set();
  const loaded = new Set();
  const scan = (text) => {
    if (scanned.has(text)) return;
    scanned.add(text);
    for (const [word] of text.matchAll(WORD)) {
      const token = FILE_NAME.exec(word)?.[0];
      if (!token) continue;
      const rooted = ROOTED.exec(token)?.[1];
      if (rooted) {
        pending.push(repositoryJoin(rooted));
        continue;
      }
      const name = basename(token);
      tools.names.add(name);
      pending.push(...(byName.get(name) ?? []));
    }
    for (const match of text.matchAll(DIRECTORY)) {
      const directory = repositoryJoin(match[1] ?? match[2]);
      // Without an extension the same text can also name a program.
      pending.push(directory);
      if (tools.directories.has(directory + '/')) continue;
      tools.directories.add(directory + '/');
      for (const path of files.paths) if (path.startsWith(directory + '/')) pending.push(path);
    }
    commands.named(text).forEach(run);
  };
  // Keep what a text loads or runs by name, and what it does not show.
  const read = (reader, text, source) => {
    const references = remembered(reader, text);
    for (const name of references.names) {
      tools.names.add(name);
      pending.push(...(byName.get(name) ?? []));
    }
    for (const reason of references.unresolved) tools.unresolved.push(`${source}: ${reason}`);
    return references;
  };
  const run = (command) => {
    if (scanned.has(command)) return;
    scan(command);
    read(shellReferences, command, 'command');
  };
  texts.forEach(scan);
  [...shellTexts, ...commands.installed].forEach(run);
  // One unresolved read already makes every path an input, so stop there.
  while (pending.length && !tools.unresolved.length) {
    const path = pending.pop();
    const tool = TOOL_PATH.test(path) && !DATA.test(path);
    // A module first seen as data is still followed once something imports it.
    const loads = NODE_MODULE.has(extname(path)) && (tool || imported.has(path));
    if (loads ? loaded.has(path) : tools.paths.has(path)) continue;
    tools.paths.add(path);
    if (!files.paths.has(path)) continue;
    // Entries outside the tool directories are followed too, except TypeScript: a script phase lists
    // the modules it reads as data, and those it runs are already followed by scriptPhaseClosure.
    const entry = entries.includes(path) && extname(path) !== '.ts';
    if (entry || tool) followTool(path, files, tools, pending, { scan, read });
    if (!loads) continue;
    loaded.add(path);
    if (!entry && !tool) read(moduleReferences, files.readFile(path), path);
    followImports(path, files, tools, pending, { imported, packages: commands.packages });
  }
  return tools;
}

function followTool(path, files, tools, pending, { scan, read }) {
  const text = files.readFile(path);
  scan(text);
  const reader =
    basename(path) === 'Podfile' ? rubyReferences : READERS.get(extname(path) || '.none');
  // A new language, a program without an extension or a link must not pass as a file that loads nothing.
  if (!reader && !DATA.test(path)) tools.unresolved.push(`${path}: unknown kind of tool`);
  for (const reason of preloadReferences(text)) tools.unresolved.push(`${path}: ${reason}`);
  if (files.symlinks?.has(path)) tools.unresolved.push(`${path}: symbolic link`);
  for (const target of reader ? (read(reader, text, path).relative ?? []) : []) {
    const helper = repositoryJoin(dirname(path), target.endsWith(RUBY) ? target : target + RUBY);
    if (!files.paths.has(helper)) tools.unresolved.push(`${path}: ${target}`);
    pending.push(helper);
  }
  for (const [, action] of text.matchAll(/\buses:\s*['"]?\.\/([^\s'"#]+)/g)) {
    // Naming the action already queued its whole directory, or the file of a reusable workflow.
    const manifests = [action, ...['yml', 'yaml'].map((end) => `${action}/action.${end}`)];
    if (!manifests.some((manifest) => files.paths.has(manifest)))
      tools.unresolved.push(`${path}: ${action}`);
  }
  if (COMPUTED_NAME.test(text)) tools.unresolved.push(`${path}: computed file name`);
  if (OWN_DIRECTORY_LISTING.test(text)) tools.unresolved.push(`${path}: lists its own directory`);
}

/** Queue the modules a module loads. Application modules imported by a tool run too, but only their
 * imports are followed: the text of application code does not name repository tools. */
function followImports(path, files, tools, pending, { imported, packages }) {
  const text = files.readFile(path);
  // Workspace packages resolve to repository files through manifests, which nothing here follows.
  for (const [, specifier] of text.matchAll(PACKAGE_IMPORT))
    if (
      /^(?:[#/]|file:)/.test(specifier) ||
      packages.has(/^(?:@[^/]+\/)?[^/]+/.exec(specifier)?.[0])
    )
      tools.unresolved.push(`${path}: ${specifier}`);
  for (const [, specifier] of text.matchAll(RELATIVE_IMPORT))
    for (const target of resolveImport(files.paths, path, specifier)) {
      if (!files.paths.has(target)) tools.unresolved.push(`${path}: ${specifier}`);
      imported.add(target);
      pending.push(target);
    }
}

/** Whether a present, deleted or renamed path is one the followed tools load, read or may look up. */
export function isToolInput(path, tools) {
  if (tools.paths.has(path)) return true;
  if ([...tools.directories].some((directory) => path.startsWith(directory))) return true;
  return TOOL_PATH.test(path) && tools.names.has(basename(path));
}
