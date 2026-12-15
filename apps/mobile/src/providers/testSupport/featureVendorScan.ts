/**
 * Finds the vendor dependencies of one feature source file for the feature vendor
 * boundary check. Every module reference counts: static, type-only, side-effect,
 * re-export, `import()` and `require()`. A reference whose module is not a string
 * literal is recorded as `<dynamic>`, because it could load any vendor module.
 *
 * A dependency is either `<module>#<name>` for a name taken from a vendor module,
 * or `id:<token>=<count>` for vendor provider ids. A neutral `src/providers` module
 * that re-exports a vendor name passes that name on: importing it is recorded as an
 * indirect dependency on the neutral module, so moving a vendor import behind a
 * re-export does not hide it.
 */
export type ReexportMap = ReadonlyMap<string, ReadonlySet<string>>;

interface ModuleReference {
  readonly specifier: string;
  readonly names: readonly string[];
}

const vendorPackage = /^@orot\/provider-(?:openai|apple)$/;
const vendorProviderModule =
  /^providers\/(?:apple(?:\/[\w.-]+)*|openai[\w-]*|directPhotoPort|selection\/(?:chatGPTServices|privateCloudCompute)|apiKey\/(?:anthropic|gemini)[\w-]*)$/;
const providerIdToken =
  /\bAPPLE_(?:PCC_)?PROVIDER_ID\b|'(?:chatgpt-plan:|openai-api-decisions|anthropic-api|gemini-api|apple-foundation-models|apple-private-cloud-compute)'/g;

/** Names bound by an import or export clause; `*` stands for every name. */
function clauseNames(clause: string): string[] {
  const names: string[] = [];
  const body = clause.replace(/^type\s+/, '');
  const braces = body.match(/\{([^}]*)\}/);
  if (braces)
    for (const part of braces[1].split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name) names.push(name);
    }
  if (/\*/.test(body.replace(/\{[^}]*\}/, ''))) names.push('*');
  const head = body.replace(/\{[^}]*\}/, '').replace(/\*\s*as\s+\w+/, '');
  if (/^\s*[A-Za-z_$][\w$]*\s*(,|$)/.test(head)) names.push('default');
  return names;
}

export function moduleReferences(source: string): ModuleReference[] {
  const references: ModuleReference[] = [];
  const statement =
    /\b(?:import|export)\s+((?:type\s+)?[^;'"]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(statement))
    references.push({ specifier: match[2], names: clauseNames(match[1]) });
  for (const match of source.matchAll(/\bimport\s+['"]([^'"]+)['"]/g))
    references.push({ specifier: match[1], names: ['*'] });
  for (const match of source.matchAll(
    /\b(?:import|require)\s*\(\s*([^)]*)\)/g,
  )) {
    const literal = match[1].trim().match(/^['"]([^'"]+)['"]$/);
    references.push({
      specifier: literal ? literal[1] : '<dynamic>',
      names: ['*'],
    });
  }
  return references;
}

/** Resolves a relative specifier against a `src`-relative file path. */
export function resolveSpecifier(file: string, specifier: string): string {
  if (!specifier.startsWith('.')) return specifier;
  const parts = file.split('/').slice(0, -1);
  for (const segment of specifier.split('/'))
    if (segment === '..') parts.pop();
    else if (segment !== '.') parts.push(segment);
  return parts.join('/').replace(/\/index$/, '');
}

export function isVendorModule(module: string): boolean {
  return vendorPackage.test(module) || vendorProviderModule.test(module);
}

// These two native-facing modules also export presentation types and settings
// readers. Only the Live factory and call credentials belong to the audio port.
const liveTransportExports = new Map([
  ['voiceConversation/nativeRealtimeVoice', 'nativeLiveVoice'],
  ['voiceSettings/liveVoicePreferencesKeychain', 'loadLiveCallSettings'],
]);
function vendorBinding(module: string, name: string): boolean {
  const transport = liveTransportExports.get(module);
  return (
    isVendorModule(module) ||
    (transport !== undefined && (name === '*' || name === transport))
  );
}

/**
 * Pairs of `[name in the source module, name bound here]` for a clause. In an
 * import the bound name is the local alias; in an export it is the public name a
 * consumer imports, so `export { a as b }` binds `b`.
 */
function clauseBindings(clause: string): [string, string][] {
  const bindings: [string, string][] = [];
  const body = clause.replace(/^type\s+/, '');
  const braces = body.match(/\{([^}]*)\}/);
  if (braces)
    for (const part of braces[1].split(',')) {
      const [from, alias] = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .map(name => name.trim());
      if (from) bindings.push([from, alias || from]);
    }
  const rest = body.replace(/\{[^}]*\}/, '');
  const namespace = rest.match(/\*\s*as\s+([A-Za-z_$][\w$]*)/);
  if (namespace) bindings.push(['*', namespace[1]]);
  else if (/\*/.test(rest)) bindings.push(['*', '*']);
  const head = rest.match(/^\s*([A-Za-z_$][\w$]*)\s*(,|$)/);
  if (head) bindings.push(['default', head[1]]);
  return bindings;
}

/**
 * Public names through which a neutral `src/providers` module passes on a vendor
 * name: a direct `export ... from` a vendor module, or a vendor import exported
 * again from a local `export { ... }`. Aliases count by their public name, so
 * renaming a vendor export does not hide it.
 */
export function vendorReexports(file: string, source: string): Set<string> {
  const imported = new Set<string>();
  const exported = new Set<string>();
  const exportFrom =
    /\bexport\s+((?:type\s+)?[^;'"]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(exportFrom))
    for (const [from, name] of clauseBindings(match[1]))
      if (vendorBinding(resolveSpecifier(file, match[2]), from))
        exported.add(name);
  const importFrom =
    /\bimport\s+((?:type\s+)?[^;'"]*?)\s+from\s+['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(importFrom))
    for (const [from, local] of clauseBindings(match[1]))
      if (vendorBinding(resolveSpecifier(file, match[2]), from))
        imported.add(local);
  for (const match of source.matchAll(
    /\bexport\s+(?:type\s+)?\{([^}]*)\}\s*;/g,
  ))
    for (const [local, name] of clauseBindings(`{${match[1]}}`))
      if (imported.has(local)) exported.add(name);
  return exported;
}

/** The sorted vendor dependencies of one feature file. */
export function vendorDependencies(
  file: string,
  source: string,
  reexports: ReexportMap,
): string[] {
  const found = new Set<string>();
  for (const { specifier, names } of moduleReferences(source)) {
    const module = resolveSpecifier(file, specifier);
    const passed = reexports.get(module);
    for (const name of names)
      if (module === '<dynamic>' || vendorBinding(module, name))
        found.add(`${module}#${name}`);
      else if (passed && (passed.has('*') || passed.has(name) || name === '*'))
        found.add(`${module}#${name}`);
  }
  const counts = new Map<string, number>();
  for (const [match] of source.matchAll(providerIdToken)) {
    const token = match.replace(/'/g, '');
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  for (const [token, count] of counts) found.add(`id:${token}=${count}`);
  return [...found].sort();
}
