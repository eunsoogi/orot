import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, relative, resolve } from 'node:path';

const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'));

// Build-only readback of the normal frozen pnpm graph. Use the official YAML parser
// already declared by the root's ESLint dependency; missing metadata fails closed.
export function readOfficialPnpmGraph(repositoryRoot, parserRoot = repositoryRoot) {
  const eslint = realpathSync(
    createRequire(resolve(parserRoot, 'package.json')).resolve('eslint/package.json'),
  );
  const yaml = createRequire(eslint)('js-yaml');
  const load = (path) => yaml.load(readFileSync(path, 'utf8'), { schema: yaml.JSON_SCHEMA });
  // pnpm 12 keeps its manager dependencies in a separate YAML document.
  const documents = yaml.loadAll(
    readFileSync(resolve(repositoryRoot, 'pnpm-lock.yaml'), 'utf8'),
    null,
    { schema: yaml.JSON_SCHEMA },
  );
  const applicationLocks = documents.filter((doc) => doc?.importers?.['apps/mobile']);
  if (applicationLocks.length !== 1) throw new Error('Unverified application lock document');
  const [canonical] = applicationLocks;
  const installed = load(resolve(repositoryRoot, 'node_modules/.pnpm/lock.yaml'));
  const workspace = load(resolve(repositoryRoot, 'pnpm-workspace.yaml'));
  const modules = load(resolve(repositoryRoot, 'node_modules/.modules.yaml'));
  const rootManifest = readJSON(resolve(repositoryRoot, 'package.json'));
  const packageRoot = realpathSync(resolve(repositoryRoot, 'node_modules/.pnpm'));
  if (
    canonical.lockfileVersion !== '9.0' ||
    installed.lockfileVersion !== canonical.lockfileVersion ||
    modules.nodeLinker !== 'isolated' ||
    modules.packageManager !== rootManifest.packageManager ||
    !modules.packageManager.startsWith('pnpm@') ||
    realpathSync(resolve(repositoryRoot, 'node_modules', modules.virtualStoreDir)) !== packageRoot
  )
    throw new Error('Unverified installed pnpm graph');
  return { canonical, installed, workspace, packageRoot };
}

function registryIntegrity(record) {
  const resolution = record?.resolution;
  const integrity = resolution?.integrity;
  return resolution &&
    Object.keys(resolution).length === 1 &&
    typeof integrity === 'string' &&
    /^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity) &&
    Buffer.from(integrity.slice(7), 'base64').length === 64
    ? integrity
    : null;
}

function hasPatch(graph, name) {
  return [graph.canonical, graph.installed, graph.workspace].some((lock) =>
    Object.keys(lock.patchedDependencies ?? {}).some(
      (key) => key === name || key.startsWith(`${name}@`),
    ),
  );
}

function hasFrozenSnapshot(graph, identity) {
  const matching = (lock) =>
    Object.keys(lock.snapshots ?? {}).filter(
      (key) => key === identity || key.startsWith(`${identity}(`),
    );
  const canonical = matching(graph.canonical);
  const installed = matching(graph.installed);
  return (
    ![...canonical, ...installed].some((key) => key.includes('patch_hash=')) &&
    installed.some((key) => canonical.includes(key))
  );
}

/** A physical original file must be owned by the same unpatched registry package in both lockfiles. */
export function officialPnpmOwner(graph, originalPath) {
  try {
    const packageRelative = relative(graph.packageRoot, realpathSync(originalPath));
    if (
      isAbsolute(packageRelative) ||
      packageRelative === '..' ||
      packageRelative.startsWith('../')
    )
      return null;
    const [virtualFolder, nodeModules, ...segments] = packageRelative.split('/');
    if (nodeModules !== 'node_modules' || !segments[0] || virtualFolder.includes('patch_hash='))
      return null;
    const nameLength = segments[0].startsWith('@') ? 2 : 1;
    const name = segments.slice(0, nameLength).join('/');
    const sourceParts = segments.slice(nameLength);
    if (!sourceParts.length || sourceParts.includes('node_modules')) return null;
    const packageDirectory = resolve(graph.packageRoot, virtualFolder, nodeModules, name);
    if (realpathSync(packageDirectory) !== packageDirectory) return null;
    // Frozen installs may leave unused prior virtual folders on disk. Admit only the
    // actual current pnpm-owned hoisted package, not arbitrary or stale peer folders.
    if (realpathSync(resolve(graph.packageRoot, 'node_modules', name)) !== packageDirectory)
      return null;
    const manifestPath = resolve(packageDirectory, 'package.json');
    if (realpathSync(manifestPath) !== manifestPath) return null;
    const manifest = readJSON(manifestPath);
    if (manifest.name !== name || typeof manifest.version !== 'string' || manifest.private === true)
      return null;
    const identity = `${name}@${manifest.version}`;
    const folderPrefix = identity.replace('/', '+');
    if (virtualFolder !== folderPrefix && !virtualFolder.startsWith(`${folderPrefix}_`))
      return null;
    const integrity = registryIntegrity(graph.canonical.packages?.[identity]);
    if (
      !integrity ||
      integrity !== registryIntegrity(graph.installed.packages?.[identity]) ||
      hasPatch(graph, name) ||
      !hasFrozenSnapshot(graph, identity)
    )
      return null;
    return { packageName: name, packageVersion: manifest.version, registryIntegrity: integrity };
  } catch {
    return null;
  }
}
