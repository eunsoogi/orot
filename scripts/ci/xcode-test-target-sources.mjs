import { basename, dirname, extname } from 'node:path';
import { inside, repositoryJoin } from './script-closure.mjs';

const TEST_PRODUCT = /^com\.apple\.product-type\.bundle\.(?:unit-test|ui-testing)$/;
const C_SOURCES = new Set(['.m', '.mm', '.c', '.cc', '.cpp']);
const INCLUDE = /^\s*#\s*(?:include|import|include_next|embed)\s+(.*)$/gm;
const BUILT_ELSEWHERE = new Set(['SDKROOT', 'DEVELOPER_DIR', 'BUILT_PRODUCTS_DIR']);

/** Parse the OpenStep property list of an Xcode project. Linux selection jobs have no `plutil`. */
export function parseOpenStep(text) {
  let index = 0;
  const token =
    /(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*(?:"((?:[^"\\]|\\[\s\S])*)"|([\w./$:+-]+)|([{}()=;,]))/y;
  const next = () => {
    token.lastIndex = index;
    const match = token.exec(text);
    if (!match) throw new Error('Invalid Xcode project at offset ' + index);
    index = token.lastIndex;
    // Paths never need escapes other than quotes; keep the escaped character itself.
    if (match[1] !== undefined) return { value: match[1].replace(/\\([\s\S])/g, '$1') };
    return match[2] !== undefined ? { value: match[2] } : { mark: match[3] };
  };
  const expect = (mark) => {
    if (next().mark !== mark) throw new Error(`Expected ${mark} in Xcode project`);
  };
  const read = ({ value, mark } = next()) => {
    if (value !== undefined) return value;
    if (mark === '{') {
      const result = Object.create(null);
      for (let key = next(); key.mark !== '}'; key = next()) {
        if (key.value === undefined || key.value in result)
          throw new Error('Invalid Xcode project key');
        expect('=');
        result[key.value] = read();
        expect(';');
      }
      return result;
    }
    if (mark !== '(') throw new Error('Unexpected Xcode project token');
    const result = [];
    for (let item = next(); item.mark !== ')'; item = next()) {
      result.push(read(item));
      const separator = next();
      if (separator.mark === ')') break;
      if (separator.mark !== ',') throw new Error('Invalid Xcode project list');
    }
    return result;
  };
  const result = read();
  if (text.slice(index).trim()) throw new Error('Trailing Xcode project content');
  return result;
}

/** Resolve each file reference and folder of the group tree to its repository path. */
function referencePaths(project, objects, directory) {
  const located = new Map();
  const visit = (id, base) => {
    const object = objects[id];
    if (!object || located.has(id)) throw new Error('Invalid Xcode group tree');
    const { sourceTree, path = '', children = [] } = object;
    let resolved = null;
    if (sourceTree === '<group>') resolved = base === null ? null : repositoryJoin(base, path);
    else if (sourceTree === 'SOURCE_ROOT') resolved = repositoryJoin(directory, path);
    else if (!BUILT_ELSEWHERE.has(sourceTree)) throw new Error('Unknown Xcode source tree');
    if (path.includes('$(')) throw new Error('Unresolved Xcode path');
    located.set(id, resolved);
    for (const child of children) visit(child, resolved);
  };
  visit(project.mainGroup, directory);
  return located;
}

/** Blueprint IDs that running the scheme's build action compiles, not only its tests. */
function builtBySchemeBuild(schemeText) {
  const entries = schemeText.match(/<BuildActionEntry\b[\s\S]*?<\/BuildActionEntry>/g);
  if (!entries) throw new Error('Xcode scheme has no build entries');
  return new Set(
    entries
      .filter((entry) => !/\bbuildForRunning\s*=\s*"NO"/.test(entry))
      .flatMap((entry) => [...entry.matchAll(/\bBlueprintIdentifier\s*=\s*"([^"]+)"/g)])
      .map((match) => match[1]),
  );
}

/** Map each path the project's targets use to every (target, phase) that uses it. */
function targetUses(project, objects, located) {
  const uses = new Map();
  const add = (path, target, phase) => {
    if (!path) return;
    const key = path.toLowerCase();
    uses.set(key, [...(uses.get(key) ?? []), { target, phase }]);
  };
  for (const target of project.targets) {
    for (const id of objects[target].fileSystemSynchronizedGroups ?? [])
      add(located.get(id), target, 'folder');
    for (const phaseId of objects[target].buildPhases) {
      const phase = objects[phaseId];
      for (const fileId of phase.files ?? []) {
        const { fileRef } = objects[fileId];
        if (!fileRef) continue; // A Swift package product has no file.
        if (!located.has(fileRef)) throw new Error('Build file outside the Xcode group tree');
        for (const reference of [fileRef, ...(objects[fileRef].children ?? [])])
          add(located.get(reference), target, phase.isa);
      }
    }
  }
  return uses;
}

/** Test bundles that the app build neither runs nor depends on. */
function isolatedTestTargets(project, objects, schemeText) {
  const built = builtBySchemeBuild(schemeText);
  const isTest = (id) =>
    objects[id].isa === 'PBXNativeTarget' && TEST_PRODUCT.test(objects[id].productType);
  const needed = new Set(
    project.targets
      .filter((id) => !isTest(id) || built.has(id))
      .flatMap((id) => objects[id].dependencies ?? [])
      .map((id) => objects[id].target),
  );
  return new Set(project.targets.filter((id) => isTest(id) && !built.has(id) && !needed.has(id)));
}

/** C sources can enter another target by textual inclusion, which the project does not record. */
function withoutIncludedSources(files, directory, sources) {
  const included = new Set();
  for (const path of files.paths) {
    if (!path.startsWith(directory + '/') || sources.has(path)) continue;
    if (!C_SOURCES.has(extname(path)) && !/\.(?:h|hpp|pch|inc)$/.test(path)) continue;
    for (const [, operand] of files.readFile(path).matchAll(INCLUDE)) {
      const name = /^["<]([^">]+)[">]/.exec(operand)?.[1];
      if (!name) return new Set([...sources].filter((source) => source.endsWith('.swift')));
      included.add(basename(name).toLowerCase());
    }
  }
  return new Set([...sources].filter((path) => !included.has(basename(path).toLowerCase())));
}

/**
 * Sources that the project proves are compiled by exactly one test target. A source shared by two
 * targets, a header, a resource, a folder reference and a file missing from the project are not
 * proven. An unreadable project or scheme, or any tracked symbolic link, proves nothing.
 */
export function testTargetSources(files, projectFile, schemeFile) {
  try {
    if (files.symlinks.size) return new Set();
    const directory = dirname(dirname(projectFile));
    const { objects, rootObject } = parseOpenStep(files.readFile(projectFile));
    const project = objects[rootObject];
    if (project.projectDirPath || project.projectRoot) return new Set();
    const uses = targetUses(project, objects, referencePaths(project, objects, directory));
    const tests = isolatedTestTargets(project, objects, files.readFile(schemeFile));
    // Build settings and script phases can name a file without a build phase entry.
    const settings = JSON.stringify(
      Object.values(objects).filter((object) =>
        /^(?:XCBuildConfiguration|PBXShellScriptBuildPhase|PBXBuildRule)$/.test(object.isa),
      ),
    );
    const proven = (path) => {
      const extension = extname(path);
      if (extension !== '.swift' && !C_SOURCES.has(extension)) return false;
      const own = uses.get(path.toLowerCase()) ?? [];
      if (own.length !== 1 || own[0].phase !== 'PBXSourcesBuildPhase') return false;
      if (!tests.has(own[0].target) || settings.includes(basename(path))) return false;
      for (let parent = dirname(path); parent !== '.'; parent = dirname(parent))
        if (uses.has(parent.toLowerCase())) return false;
      return true;
    };
    const sources = [...files.paths].filter(
      (path) => inside(path) && path.startsWith(directory + '/') && proven(path),
    );
    return withoutIncludedSources(files, directory, new Set(sources));
  } catch {
    return new Set();
  }
}
