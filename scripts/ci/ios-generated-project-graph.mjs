import { execFileSync } from 'node:child_process';

const referenceFields = {
  PBXAggregateTarget: ['buildConfigurationList', 'buildPhases', 'dependencies'],
  PBXBuildFile: ['fileRef', 'productRef'],
  PBXContainerItemProxy: ['containerPortal'],
  PBXGroup: ['children'],
  PBXNativeTarget: [
    'buildConfigurationList',
    'buildPhases',
    'buildRules',
    'dependencies',
    'productReference',
    'packageProductDependencies',
  ],
  PBXProject: ['buildConfigurationList', 'mainGroup', 'productRefGroup', 'targets'],
  PBXReferenceProxy: ['remoteRef'],
  PBXTargetDependency: ['target', 'targetProxy', 'productRef'],
  PBXVariantGroup: ['children'],
  XCBuildConfiguration: ['baseConfigurationReference', 'baseConfigurationReferenceAnchor'],
  XCConfigurationList: ['buildConfigurations'],
  XCVersionGroup: ['children', 'currentVersion'],
};

export function parseGeneratedProject(input) {
  return JSON.parse(
    execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
      input,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
}

/** Assign IDs by walking known local edges from the project root. Keep every
 * property, ordered list, and unvisited object. Unknown fields and external IDs
 * stay literal so unsupported graph shapes cannot silently drop receipt data. */
export function canonicalGeneratedProject(project, normalizeLiteral) {
  const { rootObject, objects, ...metadata } = project;
  if (!objects || !Object.hasOwn(objects, rootObject) || objects[rootObject]?.isa !== 'PBXProject')
    throw new Error('Generated Pods project has no valid root object');

  const indices = new Map();
  const queue = [];
  function literal(value) {
    if (Array.isArray(value)) return ['array', value.map(literal)];
    if (value !== null && typeof value === 'object')
      return ['dictionary', dictionary(value, (_, entry) => literal(entry))];
    return ['literal', typeof value === 'string' ? normalizeLiteral(value) : value];
  }
  function dictionary(value, encode) {
    return Object.keys(value)
      .sort()
      .map((key) => [normalizeLiteral(key), encode(key, value[key])]);
  }
  function reference(value) {
    if (typeof value !== 'string' || !Object.hasOwn(objects, value)) return literal(value);
    if (!indices.has(value)) {
      indices.set(value, queue.length);
      queue.push(value);
    }
    return ['reference', indices.get(value)];
  }
  function encodeObject(object) {
    const fields = referenceFields[object.isa] ?? [];
    return dictionary(object, (key, value) => {
      const localProxy =
        object.isa === 'PBXContainerItemProxy' && object.containerPortal === rootObject;
      const phaseFiles = key === 'files' && /^PBX\w+BuildPhase$/.test(object.isa);
      if (fields.includes(key) || phaseFiles || (localProxy && key === 'remoteGlobalIDString'))
        return Array.isArray(value) ? ['array', value.map(reference)] : reference(value);
      return literal(value);
    });
  }

  const root = reference(rootObject);
  const graph = [];
  for (const id of queue) graph.push(encodeObject(objects[id]));
  const unvisited = Object.keys(objects)
    .filter((id) => !indices.has(id))
    .sort();
  return [literal(metadata), root, graph, unvisited.map((id) => [id, literal(objects[id])])];
}
