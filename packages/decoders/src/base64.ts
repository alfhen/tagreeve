const ALPHABET = /^[A-Za-z0-9+/_-]+={0,2}$/;

/** The bytes of standard or url-safe base64, padded or not. Returns undefined for anything that is not strict base64 text. */
function base64Bytes(value: string): Buffer | undefined {
  // A raw "+" in a query string arrives as a space.
  const v = value.replace(/ /g, '+');
  if (v.length < 4 || !ALPHABET.test(v)) return undefined;
  const bare = v.replace(/=+$/, '');
  if (bare.length % 4 === 1) return undefined;
  return Buffer.from(bare.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/** Standard or url-safe base64, padded or not. Returns undefined for anything that is not strict base64 text. */
export function decodeBase64Text(value: string): string | undefined {
  const text = base64Bytes(value)?.toString('utf8');
  return text === undefined || text.includes('�') ? undefined : text;
}

/** The same base64 as `decodeBase64Text`, with each byte read as one Latin-1 character, as `btoa` wrote it. Node's `latin1` is exact; `TextDecoder('latin1')` is windows-1252. */
export function decodeBase64Latin1(value: string): string | undefined {
  return base64Bytes(value)?.toString('latin1');
}

/** A decoded value that is a path on the same host: one segment or more, no space or backslash, and no non-ASCII text. */
export const DECODED_PATH = /^\/[^/\s\\][\x21-\x7e]*$/;
