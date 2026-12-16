import { describe, expect, test } from 'vitest';
import { containerPathFor } from './loader-path.ts';

const b64 = (text: string) => Buffer.from(text).toString('base64');
const loader = (inner: string, extra = '') => `https://sgtm.example.invalid/pwloader?k=${encodeURIComponent(b64(inner))}${extra}`;

describe('containerPathFor', () => {
  test('unwraps a /g/collect loader to its decoded path and query', () => {
    expect(containerPathFor(loader('/g/collect?v=2&tid=G-PWTEST0001'))).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test('unwraps a /data loader', () => {
    expect(containerPathFor(loader('/data?v=2&tid=G-PWTEST0001'))).toEqual({ pathAndQuery: '/data?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test.each(['https://sgtm.example.invalid/pwpath/pwloader', 'https://sgtm.example.invalid/a/b/pwloader'])('unwraps a loader under a path prefix: %s', (base) => {
    const wrap = (inner: string) => `${base}?k=${encodeURIComponent(b64(inner))}`;
    expect(containerPathFor(wrap('/g/collect?x=1'))).toEqual({ pathAndQuery: '/g/collect?x=1', unwrapped: true });
    expect(containerPathFor(wrap('/data?x=1'))).toEqual({ pathAndQuery: '/data?x=1', unwrapped: true });
    const other = wrap('/s?v=2');
    const live = new URL(other);
    expect(containerPathFor(other)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a direct /g/collect request with an encoded path value unchanged', () => {
    const url = `https://sgtm.example.invalid/g/collect?v=2&tid=G-PWTEST0001&ep.payload=${encodeURIComponent(b64('/data?event=purchase'))}`;
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a POST whose body is a Data Tag hit to /data unchanged, as the hit registry reads it', () => {
    const url = `https://sgtm.example.invalid/data?k=${encodeURIComponent(b64('/g/collect?v=2&tid=G-PWTEST0001'))}`;
    const live = new URL(url);
    const body = JSON.stringify({ event_name: 'purchase', page_location: 'https://shop.example.invalid/' });
    expect(containerPathFor(url, 'POST', body)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
    expect(containerPathFor(url, 'POST', '')).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test('keeps no other query parameter', () => {
    expect(containerPathFor(loader('/g/collect?v=2&tid=G-PWTEST0001', '&x=1'))).toEqual({ pathAndQuery: '/g/collect?v=2&tid=G-PWTEST0001', unwrapped: true });
  });

  test.each(['/s?v=2', '/g/collect/extra?v=2'])('sends a loader that decodes to %s unchanged', (inner) => {
    const url = loader(inner);
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a URL with two decodable values unchanged', () => {
    const url = `https://sgtm.example.invalid/pwloader?k=${encodeURIComponent(b64('/g/collect?v=2'))}&j=${encodeURIComponent(b64('/data?v=2'))}`;
    const live = new URL(url);
    expect(containerPathFor(url)).toEqual({ pathAndQuery: `${live.pathname}${live.search}`, unwrapped: false });
  });

  test('sends a plain request unchanged', () => {
    expect(containerPathFor('https://sgtm.example.invalid/g/collect?v=2')).toEqual({ pathAndQuery: '/g/collect?v=2', unwrapped: false });
  });

  test('does not throw on a bad URL', () => {
    expect(containerPathFor('not a url').unwrapped).toBe(false);
  });
});
