import { pathToFileURL } from 'node:url';

const indexUrl = 'https://aistudio.google.com/docs/models.md';
const lifecycleUrl = 'https://aistudio.google.com/docs/deprecations.md';
const modelId = '[a-z0-9.-]{1,200}';

/** Derive identifiers from official pages, never an app or account model list. */
export function modelPages(index) {
  const links = new Set();
  for (const [, path] of index.matchAll(/\]\((\/docs\/models\/[a-z0-9.-]+)\)/g)) links.add(path);
  if (!links.size || links.size > 200) throw new Error('Unexpected Google model index');
  return [...links];
}

export function confirmedRetired(markdown) {
  const ids = new Set();
  const lint = new RegExp(
    '^(?:\\[)?\x60(' + modelId + ')\x60(?:\\]\\(/docs/models/[a-z0-9.-]+\\))?$',
  );
  for (const chunk of markdown.split(/^#{2,3} /m)) {
    if (!/^Deprecated models \{#/i.test(chunk)) continue;
    for (const [, body] of chunk.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...body.matchAll(/<t[dh]>([\s\S]*?)<\/t[dh]>/g)];
      const exact = cells[0]?.[1].trim().match(lint)?.[1];
      if (exact) ids.add(exact);
    }
  }
  if (!ids.size) throw new Error('Missing Google confirmed shutdown rows');
  return ids;
}

function exactItem(lines, label) {
  const index = lines.findIndex((line) => line === label);
  if (index === -1) return undefined;
  return lines.slice(index + 1).find((line) => line.length > 0);
}

function declaredFeature(lines, label) {
  const key = '[**' + label + '**]';
  const index = lines.findIndex((line) => line.startsWith(key + '('));
  if (index < 0) return false;
  return (
    lines
      .slice(index + 1)
      .find(Boolean)
      ?.toLowerCase() === 'supported'
  );
}

export function parseTextModel(markdown) {
  const lines = markdown.split('\n').map((l) => l.trim());
  const exactModel = markdown.match(
    new RegExp('(?:^|\\n)Model code\\s*</t[dh]>\\s*<t[dh]>\\s*\x60(' + modelId + ')\x60'),
  )?.[1];
  const inputs = exactItem(lines, '**Inputs**');
  const output = exactItem(lines, '**Output**');
  if (!exactModel || !inputs || output?.toLowerCase() !== 'text') return;
  const types = inputs.toLowerCase().split(/[,\s]+/u);
  if (!types.includes('text') || !declaredFeature(lines, 'Structured outputs')) return;
  const ids = new Set([exactModel]);
  const version = new RegExp(
    '^\\*\\s+(?:Stable|Preview|Experimental):\\s+\x60(' + modelId + ')\x60$',
  );
  // Only the explicit official Versions cell can attest an additional version.
  const versionHeader = lines.indexOf('Versions');
  const versionEnd = lines.indexOf('</tr>', versionHeader);
  if (versionHeader >= 0 && versionEnd > versionHeader)
    for (const line of lines.slice(versionHeader + 1, versionEnd)) {
      const model = line.match(version)?.[1];
      if (model) ids.add(model);
    }
  return {
    ids: [...ids],
    conversation: declaredFeature(lines, 'Function calling'),
    structuredImage: types.includes('image'),
  };
}

export function assembleGoogleCatalog(index, lifecycle, pages) {
  const retired = confirmedRetired(lifecycle);
  // ListModels is not evidence of a separate prior-usage/account entitlement.
  const restricted = new Set(
    [...lifecycle.matchAll(/^> Access to `([a-z0-9.-]+)` requires prior [^\n]+ usage\.$/gm)].map(
      ([, id]) => id,
    ),
  );
  const entries = new Map();
  for (const path of modelPages(index)) {
    const proof = parseTextModel(pages.get(path) ?? '');
    if (!proof) continue;
    const { ids, ...caps } = proof;
    for (const id of ids) {
      if (retired.has(id) || restricted.has(id)) continue;
      const before = entries.get(id);
      if (before && JSON.stringify(before) !== JSON.stringify(caps))
        throw new Error('Conflicting Google model capability on exact ID');
      entries.set(id, caps);
    }
  }
  if (!entries.size) throw new Error('No Google text capability evidence');
  return [...entries]
    .sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1))
    .map(([id, caps]) => ({ id, ...caps }));
}

async function publicDoc(path, optional = false) {
  const url = new URL(path, indexUrl);
  if (url.origin !== new URL(indexUrl).origin) throw new Error('Invalid Google source');
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (optional && (response.status === 404 || response.status === 410)) return;
  if (!response.ok || response.url !== url.href)
    throw new Error('Google public catalog source unavailable');
  const text = await response.text();
  if (text.length > 600_000) throw new Error('Oversized Google model document');
  return text;
}

export async function generateGoogleCatalog() {
  const index = await publicDoc(indexUrl);
  const lifecycle = await publicDoc(lifecycleUrl);
  const paths = modelPages(index);
  const pages = new Map();
  for (let i = 0; i < paths.length; i += 4)
    await Promise.all(
      paths.slice(i, i + 4).map(async (path) => {
        const body = await publicDoc(path + '.md', true);
        if (body) pages.set(path, body);
      }),
    );
  return {
    sources: [indexUrl, lifecycleUrl],
    models: assembleGoogleCatalog(index, lifecycle, pages),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // Review generated changes. Neither the app nor a user account runs this.
  process.stdout.write(JSON.stringify(await generateGoogleCatalog(), null, 2) + '\n');
}
