import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { startFixtureSite, type FixtureSite } from './index.ts';

let site: FixtureSite;

beforeAll(async () => {
  site = await startFixtureSite();
});

afterAll(async () => {
  await site.close();
});

const get = async (path: string) => {
  const res = await fetch(`${site.url}${path}`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('text/html');
  return res.text();
};

describe('/click-id-handover', () => {
  test.each(['', '?mode=same'])('%s is served as HTML', async (query) => {
    await get(`/click-id-handover${query}`);
  });

  test('the page sends a hit, embeds the frame and loads no site script', async () => {
    const html = await get('/click-id-handover');
    expect(html).toContain('gclid=');
    expect(html).toContain("frame.src = '/click-id-handover-frame?gclid='");
    expect(html).toContain('TEST-GCLID-MAIN-0001');
    expect(html).toContain('TEST-GCLID-FRAME-0002');
    expect(html).not.toContain('/assets/banner.js');
    expect(html).not.toContain('/assets/site.js');
  });

  test('the frame sends a hit with the gclid of its query', async () => {
    const html = await get('/click-id-handover-frame');
    expect(html).toContain('/g/collect?v=2&tid=G-PWTEST0001');
    expect(html).toContain("get('gclid')");
  });

  test('the pages name only the fake tag IDs', async () => {
    for (const path of ['/click-id-handover', '/click-id-handover-frame']) {
      const ids = (await get(path)).match(/\b(?:G|AW|GTM)-[A-Z0-9]{4,}/g) ?? [];
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(['G-PWTEST0001', 'AW-000000001', 'GTM-PWTEST1', 'GTM-PWNOVER']).toContain(id);
    }
  });
});
