// Read only the public Gemini Developer schedules; Vertex rules do not apply.
export const googleModelId = '[a-z0-9.-]{1,200}';
const exactModelId = new RegExp(
  '^(?:\\[)?`(' + googleModelId + ')`(?:\\]\\(/docs/models/[a-z0-9.-]+\\))?$',
);
const date =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/;
const forwarded =
  /(?:automatically\s+(?:routes?|redirects?|forwards?)|automatically\s+(?:routed|redirected|forwarded))/i;

/** Dates in active/preview sections are earliest possible shutdowns, not
 * availability decisions. The provider explicitly identifies confirmed
 * shutdowns separately from endpoints that now serve a replacement. */
export function readGoogleModelLifecycles(markdown) {
  const rows = new Map();
  const quoted = [];
  for (const chunk of markdown.split(/^#{2,3} /m)) {
    const retiredSection = /^Deprecated models \{#/i.test(chunk);
    for (const [, body] of chunk.matchAll(/<tr>([\s\S]*?)<\/tr>/g)) {
      const cells = [...body.matchAll(/<t[dh]>([\s\S]*?)<\/t[dh]>/g)].map(([, cell]) =>
        cell.trim(),
      );
      const id = cells[0]?.match(exactModelId)?.[1];
      if (!id) continue;
      const earliestShutdown = date.test(cells[2]) ? cells[2] : undefined;
      const lifecycle = forwarded.test(cells[3] ?? '')
        ? 'forwarded'
        : retiredSection
          ? 'retired'
          : 'active';
      rows.set(id, { lifecycle, earliestShutdown });
    }
    for (const comment of chunk.match(/(?:^>[^\n]*\n?)+/gm) ?? [])
      quoted.push(comment.replace(/^> ?/gm, '').replace(/\s+/g, ' '));
  }
  if (![...rows.values()].some((row) => row.lifecycle === 'retired'))
    throw new Error('Missing Google confirmed shutdown rows');
  for (const comment of quoted) {
    const restricted = new RegExp('Access to `(' + googleModelId + ')` requires prior ', 'i').exec(
      comment,
    )?.[1];
    if (restricted)
      rows.set(restricted, {
        ...rows.get(restricted),
        lifecycle: 'restricted',
      });
    const announced = new RegExp('`(' + googleModelId + ')` is deprecated\\b', 'i').exec(
      comment,
    )?.[1];
    if (!announced) continue;
    const prior = rows.get(announced);
    // Negative status wins. A provider reroute violates exact identity, even
    // if the original endpoint technically continues to answer.
    if (forwarded.test(comment)) rows.set(announced, { ...prior, lifecycle: 'forwarded' });
    else if (!prior || prior.lifecycle === 'active')
      rows.set(announced, { ...prior, lifecycle: 'deprecated' });
  }
  return rows;
}
