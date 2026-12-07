import { createReadStream } from 'node:fs';

/**
 * Streams RFC 4180 CSV records from a UTF-8 file as objects keyed by the header row.
 *
 * The public nutrition files are UTF-8 with a byte-order mark, use CRLF or LF line endings, and quote fields that
 * contain commas or quotes. The processed-food file is larger than 100 MB, so records are yielded one at a time
 * instead of loading the whole file.
 */
export async function* readCsvRecords(path) {
  let header = null;
  for await (const fields of readCsvRows(path)) {
    if (!header) {
      header = fields.map((name, index) =>
        (index === 0 ? name.replace(/^\ufeff/, '') : name).trim(),
      );
      continue;
    }
    if (fields.length === 1 && fields[0] === '') continue;
    yield Object.fromEntries(header.map((name, index) => [name, fields[index] ?? '']));
  }
}

/** Yields raw field arrays; a quoted field may span chunk boundaries and line breaks. */
export async function* readCsvRows(path) {
  let field = '';
  let row = [];
  let quoted = false;
  let pendingQuote = false;
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    for (let index = 0; index < chunk.length; index += 1) {
      const character = chunk[index];
      if (quoted) {
        if (pendingQuote) {
          pendingQuote = false;
          if (character === '"') {
            field += '"';
            continue;
          }
          quoted = false;
        } else if (character === '"') {
          pendingQuote = true;
          continue;
        } else {
          field += character;
          continue;
        }
      }
      if (character === '"' && field === '') quoted = true;
      else if (character === ',') {
        row.push(field);
        field = '';
      } else if (character === '\n') {
        row.push(field.endsWith('\r') ? field.slice(0, -1) : field);
        yield row;
        row = [];
        field = '';
      } else field += character;
    }
  }
  if (field !== '' || row.length) {
    row.push(field.endsWith('\r') ? field.slice(0, -1) : field);
    yield row;
  }
}
