import { recordedDiff } from './change-record.mjs';

// Resolve which paths an event changed. This stays apart from the check policies and test inventories
// so that a caller needing only the comparison, such as the iOS compile selection, does not load them.
function validSha(value) {
  return typeof value === 'string' && /^[a-f0-9]{40,64}$/i.test(value) && !/^0+$/.test(value);
}

export function parseNameStatusOutput(output) {
  if (typeof output !== 'string') throw new TypeError('git diff output must be text');
  if (output && !output.endsWith('\0')) throw new Error('truncated git diff');
  const fields = output.split('\0');
  if (fields.at(-1) === '') fields.pop();
  const paths = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    // Git rename/copy similarity scores are percentages 0..100 (000..100); reject impossible scores such as R999.
    if (!/^(?:[AMDT]|[RC](?:100|0?\d{1,2}))$/.test(status ?? '')) {
      throw new Error('git diff returned an invalid name-status record');
    }
    const count = status.startsWith('R') || status.startsWith('C') ? 2 : 1;
    const record = fields.slice(index, index + count);
    if (record.length !== count || record.some((path) => !path)) {
      throw new Error('git diff returned an incomplete name-status record');
    }
    paths.push(...record);
    index += count;
  }
  return paths;
}

export function resolveChangedPaths(eventName, payload, runDiff = recordedDiff) {
  // Full inventory triggers and known metadata edits bypass diffs; unknown comparisons select every check.
  if (eventName === 'workflow_dispatch') {
    return { complete: true, forceAll: true, paths: [], reason: 'manual-full-inventory-selection' };
  }
  if (eventName === 'schedule') {
    return {
      complete: true,
      forceAll: true,
      paths: [],
      reason: 'scheduled-full-inventory-selection',
    };
  }
  try {
    let args;
    if (eventName === 'pull_request') {
      if (payload?.action === 'edited') {
        const changes = payload.changes;
        if (!changes || typeof changes !== 'object')
          throw new Error('incomplete edited PR comparison');
        const changedFields = Object.keys(changes);
        if (
          changedFields.length === 0 ||
          changedFields.some((field) => !['base', 'body', 'title'].includes(field))
        ) {
          throw new Error('unknown or incomplete edited PR comparison');
        }
        if (!Object.hasOwn(changes, 'base')) {
          return {
            complete: true,
            forceAll: false,
            paths: [],
            reason: 'metadata-only-pr-edit',
            metadataOnlyEdit: true,
          };
        }
        if (
          typeof changes.base?.ref?.from !== 'string' ||
          typeof changes.base?.ref?.to !== 'string'
        )
          throw new Error('incomplete PR base edit comparison');
      }
      const base = payload?.pull_request?.base?.sha;
      const head = payload?.pull_request?.head?.sha;
      if (!validSha(base) || !validSha(head)) throw new Error('incomplete PR comparison');
      args = [base + '...' + head];
    } else if (eventName === 'push') {
      const before = payload?.before;
      const after = payload?.after;
      if (!validSha(before) || !validSha(after)) throw new Error('incomplete push comparison');
      args = [before, after];
    } else {
      throw new Error('unsupported event');
    }
    const paths = parseNameStatusOutput(runDiff(args));
    return {
      complete: true,
      forceAll: false,
      paths,
      reason: paths.length ? 'changed-paths' : 'no-changes',
    };
  } catch {
    return { complete: false, forceAll: true, paths: [], reason: 'comparison-unavailable' };
  }
}
