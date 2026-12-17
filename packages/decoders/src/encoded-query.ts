import { DECODED_PATH, decodeBase64Latin1, decodeBase64Text } from './base64.ts';

export interface EncodedQueryValue {
  /** The query parameter name. */
  name: string;
  /** `json` for an encoded JSON object, `path` for an encoded path with a query. */
  kind: 'json' | 'path';
  /** The decoded text. Held in memory only: it can carry values. */
  text: string;
}

function isJsonObject(text: string): boolean {
  if (!text.trimStart().startsWith('{')) return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

/** The query parameters of `url` whose value decodes as base64 to a JSON object or to a path with a query. Any other value gives nothing, and an invalid URL gives an empty list. */
export function encodedQueryValues(url: string): EncodedQueryValue[] {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return [];
  }
  const out: EncodedQueryValue[] = [];
  for (const [name, value] of params) {
    const text = decodeBase64Text(value);
    if (text === undefined) {
      // Plain `btoa` on text with é writes Latin-1 bytes. Only a JSON object is kept: a decoded path is ASCII.
      const latin1 = decodeBase64Latin1(value);
      if (latin1 !== undefined && isJsonObject(latin1)) out.push({ name, kind: 'json', text: latin1 });
      continue;
    }
    if (isJsonObject(text)) out.push({ name, kind: 'json', text });
    else if (DECODED_PATH.test(text) && text.includes('?')) out.push({ name, kind: 'path', text });
  }
  return out;
}
