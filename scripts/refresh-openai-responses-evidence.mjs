import { pathToFileURL } from 'node:url';

/** Import factual capability declarations from OpenAI's public documentation.
 * Model IDs from an account never enter the importer or a documentation URL. */
const source = 'https://developers.openai.com/api/docs/models/all.md';
const lifecycleSource = 'https://developers.openai.com/api/docs/deprecations.md';
const endpoint = 'v1/responses';
const modelId = '[a-zA-Z0-9._-]{1,200}';

function sections(markdown) {
  return new Map(
    markdown
      .split(/^## /m)
      .slice(1)
      .map((section) => {
        const newline = section.indexOf('\n');
        return [section.slice(0, newline).trim(), section.slice(newline + 1)];
      }),
  );
}

export function documentedModels(index) {
  const pattern = /^- \[[^\]\n]+\]\((\/api\/docs\/models\/[a-zA-Z0-9._-]+\.md)\):([^\n]*)$/gm;
  const names = new Set();
  for (const [, path, label] of index.matchAll(pattern)) {
    if (!label.trimStart().startsWith('Shut down.')) names.add(path);
  }
  if (!names.size || names.size > 256) throw new Error('Unexpected official model index size');
  return [...names];
}

export function parseModelPage(markdown) {
  const parts = sections(markdown);
  const ident = new RegExp('^Model ID: \x60(' + modelId + ')\x60$', 'm');
  const id = markdown.match(ident)?.[1];
  const details = parts.get('Model details');
  const endpoints = parts.get('Endpoints');
  if (!id || !details || !endpoints) throw new Error('Incomplete official model page');
  const column = (key) => {
    const prefix = '- ' + key + ' modalities: ';
    return details
      .split('\n')
      .find((line) => line.startsWith(prefix))
      ?.slice(prefix.length)
      .split(',')
      .map((item) => item.trim());
  };
  const cells = endpoints
    .split('\n')
    .map((line) => line.split('|').map((cell) => cell.trim()))
    .filter((row) => row[2] === '\x60' + endpoint + '\x60');
  if (cells.length !== 1) throw new Error('Missing official Responses support');
  if (cells[0][3] === 'Not supported') return;
  if (cells[0][3] !== 'Supported') throw new Error('Unknown endpoint support');
  const input = column('Input');
  const output = column('Output');
  const features = parts.get('Supported features');
  if (!input || !output || features === undefined)
    throw new Error('Missing official Responses capabilities');
  const listed = new Set(
    features
      .split('\n')
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2)),
  );
  const ids = new Set([id]);
  const alias = new RegExp('^- \x60(' + modelId + ')\x60(?: — (Deprecated|Shut down))?$', 'gm');
  for (const title of ['Snapshots', 'Model IDs'])
    for (const [, name, status] of (parts.get(title) ?? '').matchAll(alias))
      if (status !== 'Shut down') ids.add(name);
  const defaultId = details.match(
    new RegExp('^- Default snapshot: \x60(' + modelId + ')\x60$', 'm'),
  )?.[1];
  if (defaultId) ids.add(defaultId);
  return {
    ids: [...ids],
    textInput: input.includes('text'),
    imageInput: input.includes('image'),
    textOutput: output.includes('text'),
    streaming: listed.has('streaming'),
    structured: listed.has('structured_outputs'),
    tools: listed.has('function_calling'),
  };
}

export function parseShutdownDates(markdown) {
  const dates = new Map();
  const affected = new RegExp('^\x60' + modelId + '\x60(?:,\\s*\x60' + modelId + '\x60)*$');
  const id = new RegExp('\x60(' + modelId + ')\x60', 'g');
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) continue;
    const [, first = '', raw = ''] = line.split('|');
    const exact = raw.replace(/^ *<a id="[a-zA-Z0-9._-]+"><\/a>/, '').trim();
    const date = first.trim().match(/^\*\*([A-Z][a-z]{2} \d{1,2}, \d{4})\*\*$/)?.[1];
    // Do not turn a regional/feature-specific deprecation into a global shutdown.
    if (!date || !affected.test(exact)) continue;
    const stamp = Date.parse(date + ' UTC');
    if (!Number.isFinite(stamp)) throw new Error('Invalid official shutdown date');
    const iso = new Date(stamp).toISOString().slice(0, 10);
    for (const [, name] of exact.matchAll(id))
      if (!dates.has(name) || dates.get(name) > iso) dates.set(name, iso);
  }
  if (!dates.size) throw new Error('Missing official model lifecycle entries');
  return dates;
}

export function assembleModelEvidence(index, pages, deprecations) {
  const dates = parseShutdownDates(deprecations);
  const records = new Map();
  for (const path of documentedModels(index)) {
    const body = pages.get(path);
    if (body === undefined) throw new Error('Missing model document in batch');
    const parsed = parseModelPage(body);
    if (!parsed) continue;
    const { ids, ...capabilities } = parsed;
    for (const id of ids) {
      const old = records.get(id);
      if (old && JSON.stringify(old) !== JSON.stringify(capabilities))
        throw new Error('Conflicting official alias capability');
      records.set(id, capabilities);
    }
  }
  if (!records.size) throw new Error('Missing official endpoint capability records');
  const idOrder = ([a], [b]) => (a < b ? -1 : a === b ? 0 : 1);
  return [...records].sort(idOrder).map(([id, caps]) => ({
    id,
    ...caps,
    shutdown: dates.get(id) ?? null,
  }));
}

const modelIndex = () => new URL(source);
async function publicDoc(path) {
  const url = new URL(path, modelIndex());
  if (url.origin !== modelIndex().origin) throw new Error('Invalid public document');
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok || response.url !== url.href)
    throw new Error('Public model metadata unavailable');
  const body = await response.text();
  if (body.length > 512_000) throw new Error('Oversized public model document');
  return body;
}

// Regenerate in the build/review lane, not inside iOS or an account refresh.
export async function fetchOfficialModelEvidence() {
  const index = await publicDoc(source);
  const paths = documentedModels(index);
  const pages = new Map();
  for (let i = 0; i < paths.length; i += 4)
    await Promise.all(
      paths.slice(i, i + 4).map(async (path) => {
        pages.set(path, await publicDoc(path));
      }),
    );
  return assembleModelEvidence(index, pages, await publicDoc(lifecycleSource));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Review the generated diff before saving it. No key or account is needed.
  const models = await fetchOfficialModelEvidence();
  process.stdout.write(
    JSON.stringify({ sources: [source, lifecycleSource], models }, null, 2) + '\n',
  );
}
