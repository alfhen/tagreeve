import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const markerLine = /^<!-- [A-Z]\d{2} -->$/;
const versionHeading = /^## (\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/;

type Version = [number, number, number, number];

// A final release sorts after its own release candidates.
function parseVersion(match: RegExpMatchArray): Version {
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] === undefined ? Infinity : Number(match[4])];
}

function isOlder(a: Version, b: Version): boolean {
  for (let i = 0; i < 4; i++) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]!;
  }
  return false;
}

export function markerProblems(text: string, packageVersion: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith('## '));
  if (start === -1) return ['no ## version heading'];
  const heading = versionHeading.exec(lines[start]!);
  if (!heading) return [`line ${start + 1}: ${lines[start]} is not a version heading`];
  const pkg = versionHeading.exec(`## ${packageVersion}`);
  if (!pkg) return [`package version ${packageVersion} is not a version`];
  if (isOlder(parseVersion(heading), parseVersion(pkg))) {
    return [`line ${start + 1}: ${lines[start]} is older than package version ${packageVersion}`];
  }
  const next = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  const end = next === -1 ? lines.length : next;
  const problems: string[] = [];
  for (let i = start + 1; i < end; i++) {
    if (!markerLine.test(lines[i]!)) continue;
    const before = lines[i - 1];
    const after = lines[i + 1];
    if (before !== undefined && before.trim() !== '') {
      problems.push(`line ${i + 1}: ${lines[i]} has no blank line before it`);
    }
    if (after !== undefined && after.trim() !== '') {
      problems.push(`line ${i + 1}: ${lines[i]} has no blank line after it`);
    }
  }
  return problems;
}

describe('markerProblems', () => {
  const v = '1.0.0';

  it('accepts markers with blank lines around them', () => {
    expect(
      markerProblems('# Changelog\n\n## 1.0.0\n\n<!-- A01 -->\n\n<!-- B01 -->\n\n## 0.9.0\n', v),
    ).toEqual([]);
  });

  it('accepts a section with no markers', () => {
    expect(markerProblems('# Changelog\n\n## 1.0.0\n\n- A change.\n', v)).toEqual([]);
  });

  it('flags a marker glued to the line above', () => {
    const problems = markerProblems('## 1.0.0\n\n- A change.\n<!-- A01 -->\n\n- Next.\n', v);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('before');
  });

  it('flags a marker glued to the line below', () => {
    const problems = markerProblems('## 1.0.0\n\n<!-- A01 -->\n- A change.\n', v);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('after');
  });

  it('flags two markers on neighbouring lines', () => {
    expect(markerProblems('## 1.0.0\n\n<!-- A01 -->\n<!-- B01 -->\n\n## 0.9.0\n', v)).toHaveLength(2);
  });

  it('flags a changelog with no ## heading', () => {
    expect(markerProblems('# Changelog\n\n- A.\n', v)).toHaveLength(1);
  });

  it('reads CRLF line endings', () => {
    expect(markerProblems('## 1.0.0\r\n\r\n<!-- A01 -->\r\n\r\n- A.\r\n', v)).toEqual([]);
    expect(markerProblems('## 1.0.0\r\n\r\n<!-- A01 -->\r\n- A.\r\n', v)).toHaveLength(1);
  });

  it('ignores markers in older sections', () => {
    expect(markerProblems('## 1.0.0\n\n- A.\n\n## 0.9.0\n- B.\n<!-- A01 -->\n- C.\n', v)).toEqual([]);
  });

  describe('first heading', () => {
    it('accepts the package version', () => {
      expect(markerProblems('## 1.0.0-rc.1\n\n<!-- A01 -->\n', '1.0.0-rc.1')).toEqual([]);
    });

    it('accepts a later version', () => {
      expect(markerProblems('## 1.0.0-rc.2\n\n<!-- A01 -->\n', '1.0.0-rc.1')).toEqual([]);
      expect(markerProblems('## 1.0.0\n\n<!-- A01 -->\n', '1.0.0-rc.9')).toEqual([]);
    });

    it('flags an older version', () => {
      const problems = markerProblems('## 1.0.0-rc.1\n\n<!-- A01 -->\n', '1.0.0');
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('older');
    });

    it('flags a heading that is not a version', () => {
      const problems = markerProblems('## Unreleased\n\n<!-- A01 -->\n', v);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('not a version heading');
    });

    it('flags a heading with trailing text', () => {
      expect(markerProblems('## 1.0.0 (draft)\n\n<!-- A01 -->\n', v)).toHaveLength(1);
    });
  });
});

describe('CHANGELOG.md', () => {
  const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

  const sectionOf = (version: string) => {
    const start = text.indexOf(`## ${version}\n`);
    const next = text.indexOf('\n## ', start + 1);
    return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
  };
  const sectionPart = (section: string, heading: string) => {
    const start = section.indexOf(`### ${heading}\n`);
    const end = section.indexOf('\n### ', start + 1);
    return start === -1 ? '' : section.slice(start, end === -1 ? undefined : end);
  };

  it('starts with a real version section and has blank lines around every marker', () => {
    expect(markerProblems(text, pkg.version)).toEqual([]);
  });

  describe('0.18.0-rc.1', () => {
    const release = sectionOf('0.18.0-rc.1');
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('has the 0.18.0-rc.1 section above 0.17.1, with the install line', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.18.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.17.1\n'));
      const opening = release.slice(0, release.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve@next` installs this release candidate,');
    });

    it('has the three parts, in order', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Changed in 0.18.0-rc.1', 'Upgrading from 0.17.1', 'Not shipped in 0.18.0-rc.1']);
    });

    it('names the read-only fix and the [*] rule change, and no other issue', () => {
      const changed = sectionPart(release, 'Changed in 0.18.0-rc.1');
      expect(issuesIn(changed)).toEqual(['#1898', '#1940', '#1941']);
      expect(changed).toContain('readOnlyBlocked');
    });

    it('names J160 as not shipped, with its issue open and no other issue', () => {
      const notShipped = sectionPart(release, 'Not shipped in 0.18.0-rc.1');
      expect(issuesIn(notShipped)).toEqual(['#1899']);
      expect(notShipped).toContain('stays open');
    });
  });

  describe('0.17.1', () => {
    const release = sectionOf('0.17.1');

    it('has the 0.17.1 section above 0.17.0, with the install line', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.17.1\n')).toBeLessThan(text.indexOf('## 0.17.0\n'));
      const opening = release.slice(0, release.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the three parts, in order', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Fixed in 0.17.1', 'Upgrading from 0.17.0', 'Known in 0.17.1']);
    });

    it('names the blocked-load fix and its message', () => {
      const fixed = sectionPart(release, 'Fixed in 0.17.1');
      expect(fixed).toContain('#1947');
      expect(fixed).toContain('blocked by the browser, status unknown');
    });
  });

  describe('0.17.0', () => {
    const release = sectionOf('0.17.0');
    const partOf = (heading: string) => sectionPart(release, heading);
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();
    const readOnlyIssues = ['#1940', '#1941'];

    it('has the 0.17.0 section above 0.17.0-rc.1, with the install line in its opening paragraph', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.17.0\n')).toBeLessThan(text.indexOf('## 0.17.0-rc.1\n'));
      const opening = release.slice(0, release.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve` installs this release.');
      expect(opening).toContain('Its code is the same as 0.17.0-rc.1');
    });

    it('has the four parts, in order', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual([
        'New in 0.17.0',
        'Field test of 0.17.0-rc.1',
        'Upgrading from 0.16.0',
        'Known in 0.17.0',
      ]);
    });

    it('names the shipped issues in New, and no parked one', () => {
      expect(issuesIn(partOf('New in 0.17.0'))).toEqual([
        '#1868', '#1869', '#1870', '#1902', '#1911', '#1912', '#1925', '#1926', '#1927', '#1928',
      ]);
    });

    it('gives the read-only result of the field test and its two issues', () => {
      const fieldTest = partOf('Field test of 0.17.0-rc.1');
      expect(fieldTest).toContain('0 of 4 runs got past the first step');
      expect(issuesIn(fieldTest)).toEqual(readOnlyIssues);
    });

    it('names the read-only limit with its 0.18.0 fix, and each parked or open item, under Known', () => {
      const known = partOf('Known in 0.17.0');
      expect(issuesIn(known)).toEqual(['#1870', '#1898', '#1899', '#1914', ...readOnlyIssues]);
      const readOnly = known.split('\n').find((line) => line.startsWith('- Read-only mode')) ?? '';
      expect(readOnly).toContain('0 of 4 read-only runs got past the first step');
      expect(readOnly).toContain('The fix is planned for 0.18.0.');
      expect(issuesIn(readOnly)).toEqual(readOnlyIssues);
      expect(known).toMatch(/A160.*\(#1898\), is parked and not in 0\.17\.0/);
      expect(known).toMatch(/J160.*\(#1899\), is parked and not in 0\.17\.0/);
    });

    it('says a 0.16.0 record, baseline, suite manifest and config read as before', () => {
      expect(partOf('Upgrading from 0.16.0')).toContain(
        'A 0.16.0 record, baseline, suite manifest and config read as before.',
      );
    });

    it('has the README In 0.17.0 line above In 0.17.0-rc.1, with the read-only limit', () => {
      const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
      const line = readme.split('\n').find((l) => l.startsWith('> **In 0.17.0:**')) ?? '';
      expect(readme.indexOf('> **In 0.17.0:**')).toBeGreaterThan(-1);
      expect(readme.indexOf('> **In 0.17.0:**')).toBeLessThan(readme.indexOf('> **In 0.17.0-rc.1:**'));
      expect(line).toContain('0 of 4 read-only store runs got past the first step');
      expect(line).toContain('The fix is planned for 0.18.0');
      expect(issuesIn(line)).toEqual(readOnlyIssues);
    });
  });

  describe('0.17.0-rc.1', () => {
    const candidate = sectionOf('0.17.0-rc.1');
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('says in its opening that tagreeve@next installed the candidate', () => {
      const opening = candidate.slice(0, candidate.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve@next` installed this release candidate');
    });

    it('records the shipped and parked issues in their release sections, as required by R170C1-2', () => {
      expect([...candidate.matchAll(/^### (.+)$/gm)].map((match) => match[1])).toEqual([
        'New in 0.17.0-rc.1',
        'Upgrading from 0.16.0',
        'Known in 0.17.0-rc.1',
      ]);
      expect(issuesIn(sectionPart(candidate, 'New in 0.17.0-rc.1'))).toEqual([
        '#1868', '#1869', '#1870', '#1902', '#1911', '#1912', '#1925', '#1926', '#1927', '#1928',
      ]);
      expect(issuesIn(sectionPart(candidate, 'Known in 0.17.0-rc.1'))).toEqual([
        '#1870', '#1898', '#1899', '#1914',
      ]);
    });
  });

  describe('0.16.0', () => {
    const release = sectionOf('0.16.0');
    const partOf = (heading: string) => sectionPart(release, heading);
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('has the 0.16.0 section above 0.16.0-rc.1, with the install line in its opening paragraph', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.16.0\n')).toBeLessThan(text.indexOf('## 0.16.0-rc.1\n'));
      const opening = release.slice(0, release.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the four parts, in order', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual([
        'New in 0.16.0',
        'Field test of 0.16.0-rc.1',
        'Upgrading from 0.15.2',
        'Known in 0.16.0',
      ]);
    });

    it('names only the shipped identity file issue in New', () => {
      expect(issuesIn(partOf('New in 0.16.0'))).toEqual(['#1871']);
    });

    it('names each planned 0.16.0 item left out of this release under Known', () => {
      expect(issuesIn(partOf('Known in 0.16.0'))).toEqual([
        '#1868',
        '#1869',
        '#1870',
        '#1898',
        '#1899',
        '#1902',
        '#1911',
        '#1912',
      ]);
    });

    it('says a 0.15.2 record, baseline, suite manifest and config read as before', () => {
      expect(partOf('Upgrading from 0.15.2')).toContain(
        'A 0.15.2 record, baseline, suite manifest and config read as before.',
      );
    });
  });

  describe('0.16.0-rc.1', () => {
    const candidate = sectionOf('0.16.0-rc.1');
    const partOf = (heading: string) => sectionPart(candidate, heading);
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('has the 0.16.0-rc.1 section above 0.15.2, with the install line in its opening paragraph', () => {
      expect(candidate).not.toBe('');
      expect(text.indexOf('## 0.16.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.15.2\n'));
      const opening = candidate.slice(0, candidate.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve@next` installed this release candidate');
    });

    it('has the three parts, in order', () => {
      const headings = [...candidate.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['New in 0.16.0-rc.1', 'Upgrading from 0.15.2', 'Known in 0.16.0-rc.1']);
    });

    it('names only the shipped identity file issue in New', () => {
      expect(issuesIn(partOf('New in 0.16.0-rc.1'))).toEqual(['#1871']);
    });

    it('names each planned 0.16.0 item left out of this candidate under Known', () => {
      expect(issuesIn(partOf('Known in 0.16.0-rc.1'))).toEqual([
        '#1868',
        '#1869',
        '#1870',
        '#1898',
        '#1899',
        '#1902',
        '#1911',
        '#1912',
      ]);
    });

    it('says a 0.15.2 record, baseline, suite manifest and config read as before', () => {
      expect(partOf('Upgrading from 0.15.2')).toContain(
        'A 0.15.2 record, baseline, suite manifest and config read as before.',
      );
    });
  });

  describe('0.15.2', () => {
    const patch = sectionOf('0.15.2');
    const partOf = (heading: string) => sectionPart(patch, heading);
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('has the 0.15.2 section above 0.15.1, with the install line in its opening paragraph', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.15.2\n')).toBeLessThan(text.indexOf('## 0.15.1\n'));
      const opening = patch.slice(0, patch.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the four parts, in order', () => {
      const headings = [...patch.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Fixes', 'Field test of 0.15.1', 'Upgrading from 0.15.1', 'Known in 0.15.2']);
    });

    it('names the pinned versions and the audit rationale in Fixes', () => {
      expect(partOf('Fixes')).toContain('**`node-forge` 1.5.0.**');
      expect(partOf('Fixes')).toContain('**`tldts` 7.6.9.**');
      expect(partOf('Fixes')).toContain('reports 14 advisories for 1.4.5');
      expect(partOf('Fixes')).toContain('npm reports no fix because the version is pinned');
    });

    it('names the confirmed fixes of the field test by issue number, and no other', () => {
      expect(issuesIn(partOf('Field test of 0.15.1'))).toEqual(['#1880', '#1881', '#1897', '#1900', '#1901']);
    });

    it('names the open items across Known, the two planned warnings among them', () => {
      expect(issuesIn(partOf('Known in 0.15.2'))).toEqual(['#1882', '#1898', '#1899', '#1902', '#1914']);
      expect(partOf('Known in 0.15.2')).toContain('V160');
      expect(partOf('Known in 0.15.2')).toContain('L160');
    });

    it('says a 0.15.1 record, baseline and config read as before', () => {
      expect(partOf('Upgrading from 0.15.1')).toContain('A 0.15.1 record, baseline and config read as before.');
    });
  });

  describe('0.15.1', () => {
    const patch = sectionOf('0.15.1');
    const partOf = (heading: string) => sectionPart(patch, heading);
    const issuesIn = (section: string) => [...new Set(section.match(/#\d+/g) ?? [])].sort();

    it('has the 0.15.1 section above 0.15.0, with the install line in its opening paragraph', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.15.1\n')).toBeLessThan(text.indexOf('## 0.15.0\n'));
      const opening = patch.slice(0, patch.indexOf('\n### '));
      expect(opening).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the four parts, in order, after the opening paragraph', () => {
      const headings = [...patch.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Fixes', 'Field test of 0.15.0-rc.1', 'Upgrading from 0.15.0', 'Known in 0.15.1']);
    });

    it('names the shipped fixes by issue number across Fixes, and never #1882', () => {
      expect(issuesIn(partOf('Fixes'))).toEqual(['#1880', '#1881', '#1897', '#1900', '#1901']);
    });

    it('names the two rc.2 fixes that shipped in 0.15.0-rc.2 and 0.15.0 across the field test part', () => {
      expect(issuesIn(partOf('Field test of 0.15.0-rc.1'))).toEqual(expect.arrayContaining(['#1890', '#1891']));
      expect(partOf('Field test of 0.15.0-rc.1')).toContain('0.15.0-rc.2');
    });

    it('says a 0.15.0 record, baseline and config read as before, and names the arm64 rebuild', () => {
      expect(partOf('Upgrading from 0.15.0')).toContain('A 0.15.0 record, baseline and config read as before.');
      expect(partOf('Upgrading from 0.15.0')).toContain('tagreeve server-container build');
    });

    it('names the open items of 0.16.0 and #1882 across Known', () => {
      expect(issuesIn(partOf('Known in 0.15.1'))).toEqual(['#1882', '#1898', '#1899', '#1902']);
    });

    it('has a package version of at least 0.15.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.15.1')!))).toBe(false);
    });
  });

  describe('0.15.0-rc.1', () => {
    const candidate = sectionOf('0.15.0-rc.1');
    const partOf = (heading: string) => sectionPart(candidate, heading);

    it('has the candidate section above 0.14.2 with the @next install line', () => {
      expect(candidate).not.toBe('');
      expect(text.indexOf('## 0.15.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.14.2\n'));
      expect(candidate).toContain('`npm i -g tagreeve@next` installs this release candidate');
    });

    it('has the three parts in order', () => {
      const headings = [...candidate.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['New in 0.15.0-rc.1', 'Changed in 0.15.0-rc.1', 'Upgrading from 0.14.2']);
    });

    it('names the six shipped entries by their issue numbers in New', () => {
      for (const issue of ['#1863', '#1866', '#1865', '#1854', '#1867', '#1879']) {
        expect(partOf('New in 0.15.0-rc.1')).toContain(issue);
      }
    });

    it('does not describe the three entries left out of 0.15.0', () => {
      expect(candidate).not.toMatch(/read-only|identity export|region/i);
    });
  });

  describe('0.15.0', () => {
    const release = sectionOf('0.15.0');
    const partOf = (heading: string) => sectionPart(release, heading);

    it('has the 0.15.0 section above 0.15.0-rc.2 with the final install line', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.15.0\n')).toBeLessThan(text.indexOf('## 0.15.0-rc.2\n'));
      expect(release).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the six parts in order', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual([
        'New in 0.15.0',
        'Changed in 0.15.0',
        'Fixes',
        'Field test of 0.15.0-rc.1',
        'Upgrading from 0.14.2',
        'Known in 0.15.0',
      ]);
    });

    it('names exactly the two rc.2 fixes by their issue numbers in Fixes', () => {
      const fixBullets = partOf('Fixes').split('\n').filter((line) => line.startsWith('- '));
      expect(fixBullets.flatMap((line) => line.match(/#\d+/g) ?? [])).toEqual(['#1890', '#1891']);
    });

    it('names exactly the six shipped entries by their issue numbers in New', () => {
      const newBullets = partOf('New in 0.15.0').split('\n').filter((line) => line.startsWith('- '));
      const issues = newBullets.flatMap((line) => line.match(/#\d+/g) ?? []);
      expect(issues).toEqual(['#1863', '#1866', '#1865', '#1854', '#1867', '#1879']);
    });

    it('names the plain GTM setup in the Not tested bullet of the field test part', () => {
      const notTested = partOf('Field test of 0.15.0-rc.1').split('\n').find((line) => line.startsWith('- **Not tested:**'));
      expect(notTested).toContain('a plain GTM setup');
    });

    it('does not list the three entries left out of 0.15.0 among its new features', () => {
      expect(partOf('New in 0.15.0')).not.toMatch(/read-only|identity export|region/i);
    });

    it('says a baseline from before the fix warns of the class change and never drifts', () => {
      expect(partOf('Upgrading from 0.14.2')).toContain('warn of a class change');
      expect(partOf('Upgrading from 0.14.2')).toContain('never drift');
    });

    it('has a package version of at least 0.15.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.15.0')!))).toBe(false);
    });
  });

  describe('0.15.0-rc.2', () => {
    const candidate = sectionOf('0.15.0-rc.2');
    const partOf = (heading: string) => sectionPart(candidate, heading);

    it('has the candidate section above 0.15.0-rc.1 with the @next install line', () => {
      expect(candidate).not.toBe('');
      expect(text.indexOf('## 0.15.0-rc.2\n')).toBeLessThan(text.indexOf('## 0.15.0-rc.1\n'));
      expect(candidate).toContain('`npm i -g tagreeve@next` installs this release candidate');
    });

    it('has the two parts in order', () => {
      const headings = [...candidate.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Fixes', 'Upgrading from 0.15.0-rc.1']);
    });

    it('names the two field-test fixes by their issue numbers in Fixes', () => {
      expect(partOf('Fixes')).toContain('#1890');
      expect(partOf('Fixes')).toContain('#1891');
    });

    it('says a baseline from before the fix warns of the class change and never drifts', () => {
      const upgrade = partOf('Upgrading from 0.15.0-rc.1');
      expect(upgrade).toContain('warn of a class change');
      expect(upgrade).toContain('never drift');
    });
  });

  describe('0.14.2', () => {
    const release = sectionOf('0.14.2');
    const partOf = (heading: string) => sectionPart(release, heading);
    const advisoryId = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/g;

    it('has the 0.14.2 section above 0.14.1 with the final install line', () => {
      expect(release).not.toBe('');
      expect(text.indexOf('## 0.14.2\n')).toBeLessThan(text.indexOf('## 0.14.1\n'));
      expect(release).toContain('`npm i -g tagreeve` installs this release.');
    });

    it('has the four parts in order, with the advisories inside Fixes', () => {
      const headings = [...release.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
      expect(headings).toEqual(['Fixes', 'Field test of 0.14.1', 'Upgrading from 0.14.1', 'Known in 0.14.2']);
    });

    it('names #1853 and #1872 in Fixes', () => {
      expect(partOf('Fixes')).toContain('#1853');
      expect(partOf('Fixes')).toContain('#1872');
    });

    it('lists the plain GTM setup in the Not tested bullet of the field test part', () => {
      const notTested = partOf('Field test of 0.14.1').split('\n').find((line) => line.startsWith('- **Not tested:**'));
      expect(notTested).toContain('a plain GTM setup');
    });

    it('lists the 16 node-forge advisory IDs in 0.14.2 only', () => {
      const ids = [
        'GHSA-v534-89xw-5wvm', 'GHSA-g43v-85q5-vxpx', 'GHSA-hvfg-x766-5wj9', 'GHSA-6pgf-8pq2-6hv6',
        'GHSA-fmgx-xj44-xhxr', 'GHSA-c8g7-6j84-27x3', 'GHSA-ch2x-r546-f75q', 'GHSA-2j99-9xr9-8qvj',
        'GHSA-c2f4-jhh5-6jxf', 'GHSA-7748-3pxh-4r6r', 'GHSA-mvv2-m5qf-cfcc', 'GHSA-x728-49rf-gm68',
        'GHSA-fx9c-v7fv-x2gr', 'GHSA-3749-gxg9-4qm7', 'GHSA-m29p-c7xq-xwj3', 'GHSA-4f2g-8g52-xpr2',
      ];
      const followUp = partOf('Fixes').split('\n').find((line) => line.startsWith('- **Advisories, as a follow-up to 0.14.1.**'));
      expect(followUp?.match(advisoryId)?.sort()).toEqual([...ids].sort());
      expect(release.match(advisoryId)).toHaveLength(ids.length);
      expect(sectionOf('0.14.1').match(advisoryId)).toBeNull();
    });

    it('has a package version of at least 0.14.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.14.2')!))).toBe(false);
    });
  });

  describe('0.14.1', () => {
    const patch = sectionOf('0.14.1');
    const partOf = (heading: string) => sectionPart(patch, heading);

    it('has the 0.14.1 section above 0.14.0 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.14.1\n')).toBeLessThan(text.indexOf('## 0.14.0\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names node-forge 1.4.5 and tldts 7.6.6 in Fixes', () => {
      const fixes = partOf('Fixes');
      expect(fixes).toContain('`node-forge` 1.4.5');
      expect(fixes).toContain('`tldts` 7.6.6');
    });

    it('has a Field test of 0.13.1 part that says no regression and what was not tested', () => {
      const field = partOf('Field test of 0.13.1');
      expect(field).toContain('No regression');
      expect(field).toContain('Not tested:');
    });

    it('names the 51 changed suffix rules in Upgrading from 0.14.0', () => {
      const up = partOf('Upgrading from 0.14.0');
      expect(up).toContain('`tldts` 7.6.6');
      expect(up).toContain('one of 51 rules');
      expect(up).toContain('`hercules-app.com`');
      expect(up).toContain('`a.b.draftbit.page`');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has no #1853 entry in Fixes, since the fix moved to 0.14.2', () => {
      expect(partOf('Fixes')).not.toContain('#1853');
    });

    it('names its open items itself: no node-forge item, no no-field-test line, no pointer to another Known section', () => {
      const known = partOf('Known in 0.14.1');
      expect(known).not.toContain('node-forge');
      expect(known).not.toContain('npm audit');
      expect(known).not.toContain('No field test of 0.13.1');
      expect(known.replace('### Known in 0.14.1', '')).not.toMatch(/Known in \d/);
      expect(known).toContain('#1853');
    });

    it('has a package version of at least 0.14.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.14.1')!))).toBe(false);
    });
  });

  describe('0.14.0', () => {
    const final = sectionOf('0.14.0');
    const partOf = (heading: string) => sectionPart(final, heading);

    it('has the 0.14.0 section above rc.1 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.14.0\n')).toBeLessThan(text.indexOf('## 0.14.0-rc.1\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
      expect(final).toContain('schema version 5');
    });

    it('has a Field test of 0.14.0-rc.1 part that says no regression and what was not exercised', () => {
      const field = partOf('Field test of 0.14.0-rc.1');
      expect(field).toContain('No regression');
      expect(field).toContain('Not exercised');
    });

    it('says in Upgrading from 0.13.1 that an old baseline loads with one warning', () => {
      const up = partOf('Upgrading from 0.13.1');
      expect(up).toContain('dataLayer value classes not compared');
      expect(up).toContain('Save it again');
    });

    it('warns exact-match JSON readers of the new fields and says a class change is not drift', () => {
      const up = partOf('Upgrading from 0.13.1');
      expect(up).toContain('Exact-match JSON readers see new fields');
      expect(up).toContain('`classChanges`');
      expect(up).toContain('never counts as drift');
    });

    it('points Known in 0.14.0 at the rc.1 part it inherits, and that part exists and keeps the node-forge note', () => {
      const known = partOf('Known in 0.14.0');
      const inherited = sectionPart(sectionOf('0.14.0-rc.1'), 'Known in 0.14.0-rc.1');
      expect(known).toContain('"Known in 0.14.0-rc.1"');
      expect(inherited).toContain('Version 1.4.5');
      expect(known).not.toContain('No field test');
    });

    it('has a package version of at least 0.14.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.14.0')!))).toBe(false);
    });
  });

  describe('0.14.0-rc.1', () => {
    const candidate = sectionOf('0.14.0-rc.1');
    const partOf = (heading: string) => sectionPart(candidate, heading);

    it('has the 0.14.0-rc.1 section above 0.13.1 with the @next install line', () => {
      expect(candidate).not.toBe('');
      expect(text.indexOf('## 0.14.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.13.1\n'));
      expect(candidate).toContain('`npm i -g tagreeve@next`');
      expect(candidate).toContain('schema version 5');
      expect(candidate).toContain('`baselineSchemaVersion: 1`');
    });

    it('names #1856 for the value classes and #1855 for the card-select fix', () => {
      expect(partOf('New in 0.14.0-rc.1')).toContain('#1856');
      expect(partOf('Fixes in 0.14.0-rc.1')).toContain('#1855');
    });

    it('says in Upgrading from 0.13.1 that an old baseline loads with one warning', () => {
      const up = partOf('Upgrading from 0.13.1');
      expect(up).toContain('dataLayer value classes not compared');
      expect(up).toContain('Save it again');
    });

    it('says in Known in 0.14.0-rc.1 that no field test has run and keeps the open 0.13.1 items', () => {
      const known = partOf('Known in 0.14.0-rc.1');
      expect(known).toContain('No field test of 0.14.0-rc.1');
      expect(known).toContain('Version 1.4.5');
      expect(known).not.toContain('No field test of 0.13.1');
    });

    it('has a package version of at least 0.14.0-rc.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.14.0-rc.1')!))).toBe(false);
    });
  });

  describe('0.13.1', () => {
    const patch = sectionOf('0.13.1');
    const partOf = (heading: string) => sectionPart(patch, heading);

    it('has the 0.13.1 section above 0.13.0 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.13.1\n')).toBeLessThan(text.indexOf('## 0.13.0\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1838 to #1842 and their PRs in Fixes in 0.13.1', () => {
      const fixes = partOf('Fixes in 0.13.1');
      for (const ref of ['#1838', '#1839', '#1840', '#1841', '#1842', '#1844', '#1845', '#1846', '#1847']) expect(fixes).toContain(ref);
    });

    it('says in Upgrading from 0.13.0 which verdicts can change', () => {
      const up = partOf('Upgrading from 0.13.0');
      for (const note of ['`deniedIdentifiers` can now fail', '`earlyIdentifiers` can now warn', 'A failure can also clear', 'Latin-1', '`undecodedPayload`', '`tagreeve server-container build`']) {
        expect(up).toContain(note);
      }
    });

    it('drops the fixed points from Known in 0.13.1 and names the next node-forge version', () => {
      const known = partOf('Known in 0.13.1');
      expect(known).toContain('wildcard');
      expect(known).toContain('No field test of 0.13.1');
      expect(known).toContain('Version 1.4.5');
      for (const fixed of ['`report --html`', 'Run again.', 'miss personal data in the fields', 'holds Latin-1 text']) expect(known).not.toContain(fixed);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.13.1')).toEqual([]);
    });

    it('has a package version of at least 0.13.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.13.1')!))).toBe(false);
    });
  });

  describe('0.13.0', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const final = sectionOf('0.13.0');
    const partOf = (heading: string) => {
      const start = final.indexOf(`### ${heading}\n`);
      const end = final.indexOf('\n### ', start + 1);
      return start === -1 ? '' : final.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.13.0 section above rc.1 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.13.0\n')).toBeLessThan(text.indexOf('## 0.13.0-rc.1\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
      expect(final).toContain('schema version 5');
    });

    it('names the five items and their PRs in What 0.13.0 adds', () => {
      const adds = partOf('What 0.13.0 adds');
      for (const ref of ['#1815', '#1832', '#1828', '#1835', '#1825', '#1831', '#1826', '#1834', '#1827', '#1830']) expect(adds).toContain(ref);
    });

    it('has a Field test of 0.13.0-rc.1 part that says what was not exercised', () => {
      const field = partOf('Field test of 0.13.0-rc.1');
      expect(field).toContain('No regression');
      expect(field).toContain('Not exercised');
    });

    it('keeps every rc.1 upgrade note and adds the rule on meta-sgtm', () => {
      const up = partOf('Upgrading from 0.12.2');
      for (const note of ['{ vendor: [meta, meta-sgtm, google-ads], before: consent }', 'Save the baseline again', '`clickIdHandover`', '`realData.places`', 'Run again to clear it', '`undecodedPayload`', 'startup checks', '`tagreeve server-container build`']) {
        expect(up).toContain(note);
      }
      const fromRc = partOf('Upgrading from 0.13.0-rc.1');
      expect(fromRc).toContain('No code change');
      expect(fromRc).toContain('`tagreeve server-container build`');
    });

    it('names the open points of the field test in Known in 0.13.0', () => {
      const known = partOf('Known in 0.13.0');
      for (const point of ['`earlyIdentifiers`', '`deniedIdentifiers`', 'connect.facebook.net', 'Latin-1', '`report --html`', '`node-forge`', 'wildcard']) expect(known).toContain(point);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.13.0')).toEqual([]);
    });

    it('has a package version of at least 0.13.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.13.0')!))).toBe(false);
    });
  });

  describe('0.13.0-rc.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.13.0-rc.1');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.13.0-rc.1 section above 0.12.2 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.13.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.12.2\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
      expect(rc).toContain('schema version 5');
      expect(rc).toContain('`suiteSchemaVersion: 3`');
      expect(rc).toContain('`meta-sgtm`');
      expect(rc).toContain('`undecodedPayload`');
    });

    it('names #1815 and #1828 and their PRs in New in 0.13.0-rc.1', () => {
      const added = partOf('New in 0.13.0-rc.1');
      for (const ref of ['#1815', '#1832', '#1828', '#1835']) expect(added).toContain(ref);
    });

    it('names #1825, #1826 and #1827 and their PRs in Fixes in 0.13.0-rc.1', () => {
      const fixes = partOf('Fixes in 0.13.0-rc.1');
      for (const ref of ['#1825', '#1831', '#1826', '#1834', '#1827', '#1830']) expect(fixes).toContain(ref);
    });

    it('has a Field test of 0.12.2 part that names the issues it led to', () => {
      const field = partOf('Field test of 0.12.2');
      expect(field).toContain('Not exercised');
      for (const ref of ['#1825', '#1827', '#1828']) expect(field).toContain(ref);
    });

    it('has an Upgrading from 0.12.2 part with every upgrade note and the server image note', () => {
      const up = partOf('Upgrading from 0.12.2');
      expect(up).toContain('Save the baseline again');
      expect(up).toContain('`clickIdHandover`');
      expect(up).toContain('`realData.places`');
      expect(up).toContain('Run again to clear it');
      expect(up).toContain('`undecodedPayload`');
      expect(up).toContain('startup checks');
      expect(up).toContain('`tagreeve server-container build`');
      expect(up).not.toMatch(/`(tagreeve )?evaluate\b/);
    });

    it('has a Known in 0.13.0-rc.1 part that keeps the wildcard limit and drops #1815', () => {
      const known = partOf('Known in 0.13.0-rc.1');
      expect(known).toContain('wildcard');
      expect(known).toContain('no field test yet');
      expect(known.split('\n').filter((line) => line.includes('#1815') && !line.includes('fixed'))).toEqual([]);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.13.0-rc.1')).toEqual([]);
    });

    it('has a package version of at least 0.13.0-rc.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.13.0-rc.1')!))).toBe(false);
    });
  });

  describe('0.12.2', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.12.2');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.2 section above 0.12.1 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.12.2\n')).toBeLessThan(text.indexOf('## 0.12.1\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1813, #1814, #1816, #1817 and #1818 and their PRs in Fixes in 0.12.2', () => {
      const fixes = partOf('Fixes in 0.12.2');
      for (const ref of ['#1813', '#1814', '#1816', '#1817', '#1818', '#1820', '#1821', '#1822', '#1823']) expect(fixes).toContain(ref);
    });

    it('has a Field test of 0.12.1 part that names the new issues', () => {
      expect(partOf('Field test of 0.12.1')).toContain('#1813 to #1818');
    });

    it('has an Upgrading from 0.12.1 part with the refusal and the server image note', () => {
      const up = partOf('Upgrading from 0.12.1');
      expect(up).toContain('options.serverHosts lists the site host');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.12.2 part that names #1815', () => {
      expect(partOf('Known in 0.12.2')).toContain('#1815');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.2')).toEqual([]);
    });

    it('has a package version of at least 0.12.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.2')!))).toBe(false);
    });
  });

  describe('0.12.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.12.1');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.1 section above 0.12.0 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.12.1\n')).toBeLessThan(text.indexOf('## 0.12.0\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1787, #1800 and #1805 and their PRs in Fixes in 0.12.1', () => {
      const fixes = partOf('Fixes in 0.12.1');
      for (const ref of ['#1787', '#1800', '#1805', '#1808', '#1809', '#1810']) expect(fixes).toContain(ref);
    });

    it('has an Upgrading from 0.12.0 part with the warning, the mark and the server image note', () => {
      const up = partOf('Upgrading from 0.12.0');
      expect(up).toContain('No request reached the server container');
      expect(up).toContain('(vendor host blocked)');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.12.1 part', () => {
      const known = partOf('Known in 0.12.1');
      expect(known).toContain('except #1787, #1800 and #1805');
      for (const issue of ['#1760', '#1785']) expect(known).toContain(issue);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.1')).toEqual([]);
    });

    it('has a package version of at least 0.12.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.1')!))).toBe(false);
    });
  });

  describe('0.12.0', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const final = sectionOf('0.12.0');
    const partOf = (heading: string) => {
      const start = final.indexOf(`### ${heading}\n`);
      const end = final.indexOf('\n### ', start + 1);
      return start === -1 ? '' : final.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.0 section above rc.3 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.12.0\n')).toBeLessThan(text.indexOf('## 0.12.0-rc.3\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
      expect(final).toContain('schema version 5');
    });

    it('has the adds, field test, upgrading and known parts', () => {
      for (const heading of ['What 0.12.0 adds', 'Field test of 0.12.0-rc.3', 'Upgrading from 0.11', 'Upgrading from 0.12.0-rc.3', 'Known in 0.12.0']) {
        expect(partOf(heading)).not.toBe('');
      }
    });

    it('names the items of every release candidate in What 0.12.0 adds', () => {
      const adds = partOf('What 0.12.0 adds');
      for (const issue of ['#1735', '#1737', '#1738', '#1758', '#1780', '#1781', '#1782', '#1783', '#1784', '#1796', '#1797', '#1798', '#1799']) expect(adds).toContain(issue);
    });

    it('has an Upgrading from 0.11 part that adds up rc.1 to rc.3', () => {
      const up = partOf('Upgrading from 0.11');
      for (const note of ['`vendorHostBlocked`', '`baseline.changes`', '`realData`', 'Text output changes', 'Durations need a unit', 'Docker message changes', '`tagreeve server-container build`']) {
        expect(up).toContain(note);
      }
      expect(partOf('Upgrading from 0.12.0-rc.3')).toContain('`tagreeve server-container build`');
    });

    it('has a Field test of 0.12.0-rc.3 part that names the new issue', () => {
      expect(partOf('Field test of 0.12.0-rc.3')).toContain('#1805');
    });

    it('has a Known in 0.12.0 part that names the open issues', () => {
      const known = partOf('Known in 0.12.0');
      for (const issue of ['#1760', '#1785', '#1787', '#1800', '#1805']) expect(known).toContain(issue);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.0')).toEqual([]);
    });

    it('has a package version of at least 0.12.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.0')!))).toBe(false);
    });
  });

  describe('0.12.0-rc.3', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.12.0-rc.3');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.0-rc.3 section above 0.12.0-rc.2 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.12.0-rc.3\n')).toBeLessThan(text.indexOf('## 0.12.0-rc.2\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
      expect(rc).toContain('schema version 5');
    });

    it('names #1796 to #1799 in Fixes in 0.12.0-rc.3', () => {
      const fixes = partOf('Fixes in 0.12.0-rc.3');
      for (const ref of ['#1796', '#1797', '#1798', '#1799', '#1802', '#1803']) expect(fixes).toContain(ref);
      for (const name of ['dataLayer new or moved paths', 'suite --baseline --json', '1 count change']) expect(fixes).toContain(name);
    });

    it('has a Field test of 0.12.0-rc.2 part that names the five issues', () => {
      const field = partOf('Field test of 0.12.0-rc.2');
      for (const issue of ['#1796', '#1797', '#1798', '#1799', '#1800']) expect(field).toContain(issue);
    });

    it('has an Upgrading from 0.12.0-rc.2 part with every flagged upgrade note and the server image note', () => {
      const up = partOf('Upgrading from 0.12.0-rc.2');
      expect(up).toContain('`run --baseline` text folds new and moved key path lines');
      expect(up).toContain('`suite --baseline --json` prints the folded lines on stderr');
      expect(up).toContain('The `Baseline:` line');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.12.0-rc.3 part that names #1785, #1760 and #1800', () => {
      const known = partOf('Known in 0.12.0-rc.3');
      expect(known).toContain('#1785');
      expect(known).toContain('#1760');
      expect(known).toContain('#1800');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.0-rc.3')).toEqual([]);
    });

    it('has a package version of at least 0.12.0-rc.3', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.0-rc.3')!))).toBe(false);
    });
  });

  describe('0.12.0-rc.2', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.12.0-rc.2');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.0-rc.2 section above 0.12.0-rc.1 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.12.0-rc.2\n')).toBeLessThan(text.indexOf('## 0.12.0-rc.1\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
      expect(rc).toContain('schema version 5');
    });

    it('names #1780 to #1784 in Fixes in 0.12.0-rc.2', () => {
      const fixes = partOf('Fixes in 0.12.0-rc.2');
      for (const issue of ['#1780', '#1781', '#1782', '#1783', '#1784']) expect(fixes).toContain(issue);
      for (const name of ['vendorHostBlocked', 'withdrawWait', 'not drift']) expect(fixes).toContain(name);
    });

    it('has a Field test of 0.12.0-rc.1 part that names the six issues', () => {
      const field = partOf('Field test of 0.12.0-rc.1');
      for (const issue of ['#1780', '#1781', '#1782', '#1783', '#1784', '#1785']) expect(field).toContain(issue);
    });

    it('has an Upgrading from 0.12.0-rc.1 part with every flagged upgrade note and the server image note', () => {
      const up = partOf('Upgrading from 0.12.0-rc.1');
      expect(up).toContain('`vendorHostBlocked`');
      expect(up).toContain('`withdrawWait` refuses a bare number');
      expect(up).toContain('Text output changes');
      expect(up).toContain('Docker message changes');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.12.0-rc.2 part that names #1785 and #1760', () => {
      const known = partOf('Known in 0.12.0-rc.2');
      expect(known).toContain('#1785');
      expect(known).toContain('#1760');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.0-rc.2')).toEqual([]);
    });

    it('has a package version of at least 0.12.0-rc.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.0-rc.2')!))).toBe(false);
    });
  });

  describe('0.12.0-rc.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.12.0-rc.1');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.12.0-rc.1 section above 0.11.3 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.12.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.11.3\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
      expect(rc).toContain('schema version 5');
    });

    it('names the four issues of the release in What 0.12.0-rc.1 adds', () => {
      const adds = partOf('What 0.12.0-rc.1 adds');
      for (const issue of ['#1735', '#1737', '#1738', '#1758']) expect(adds).toContain(issue);
      for (const name of ['baseline.changes', 'realData', '--pause', 'withdrawWait']) expect(adds).toContain(name);
    });

    it('has an Upgrading from 0.11 part with every flagged upgrade note and the server image note', () => {
      const up = partOf('Upgrading from 0.11');
      expect(up).toContain('`possibleRealData` message changes');
      expect(up).toContain('new optional field');
      expect(up).toContain('up to 20 key lines');
      expect(up).toContain('masked page path');
      expect(up).toContain('refuses a bare number');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.12.0-rc.1 part', () => {
      const known = partOf('Known in 0.12.0-rc.1');
      expect(known).toContain('not field-tested');
      expect(known).toContain('#1760');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.12.0-rc.1')).toEqual([]);
    });

    it('has a package version of at least 0.12.0-rc.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.12.0-rc.1')!))).toBe(false);
    });
  });

  describe('0.11.3', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.11.3');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.3 section above 0.11.2 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.11.3\n')).toBeLessThan(text.indexOf('## 0.11.2\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1736 and #1759 in Fixes in 0.11.3', () => {
      const fixes = partOf('Fixes in 0.11.3');
      for (const issue of ['#1736', '#1759']) expect(fixes).toContain(issue);
    });

    it('has an Upgrading from 0.11.2 part with the changed text and the server image note', () => {
      const up = partOf('Upgrading from 0.11.2');
      expect(up).toContain('dataLayer paths changed');
      expect(up).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.11.3 part', () => {
      const known = partOf('Known in 0.11.3');
      expect(known).toContain('except #1736');
      for (const issue of ['#1758', '#1760']) expect(known).toContain(issue);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.3')).toEqual([]);
    });

    it('has a package version of at least 0.11.3', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.3')!))).toBe(false);
    });
  });

  describe('0.11.2', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.11.2');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.2 section above 0.11.1 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.11.2\n')).toBeLessThan(text.indexOf('## 0.11.1\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1767 in Fixes in 0.11.2', () => {
      expect(partOf('Fixes in 0.11.2')).toContain('#1767');
    });

    it('records the field test of 0.11.0, with #1755 not exercised', () => {
      const field = partOf('Field test of 0.11.0');
      for (const issue of ['#1755', '#1756', '#1757']) expect(field).toContain(issue);
      expect(field).toContain('not exercised');
    });

    it('has an Upgrading from 0.11.1 part with the server image note', () => {
      expect(partOf('Upgrading from 0.11.1')).toContain('`tagreeve server-container build`');
    });

    it('does not list #1765 or #1767 as open in Known in 0.11.2', () => {
      const known = partOf('Known in 0.11.2');
      expect(known).not.toBe('');
      expect(known).not.toContain('- #1765');
      expect(known).not.toContain('- #1767');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.2')).toEqual([]);
    });

    it('has a package version of at least 0.11.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.2')!))).toBe(false);
    });
  });

  describe('0.11.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.11.1');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.1 section above 0.11.0 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.11.1\n')).toBeLessThan(text.indexOf('## 0.11.0\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
      expect(patch).toContain('schema version 5');
    });

    it('names #1765 in Fixes in 0.11.1', () => {
      expect(partOf('Fixes in 0.11.1')).toContain('#1765');
    });

    it('has an Upgrading from 0.11.0 part with the server image note', () => {
      expect(partOf('Upgrading from 0.11.0')).toContain('`tagreeve server-container build`');
    });

    it('does not list #1765 as open in Known in 0.11.1', () => {
      const known = partOf('Known in 0.11.1');
      expect(known).not.toBe('');
      expect(known).not.toContain('- #1765');
      expect(known).toContain('#1767');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.1')).toEqual([]);
    });

    it('has a package version of at least 0.11.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.1')!))).toBe(false);
    });
  });

  describe('0.11.0', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const final = sectionOf('0.11.0');
    const partOf = (heading: string) => {
      const start = final.indexOf(`### ${heading}\n`);
      const end = final.indexOf('\n### ', start + 1);
      return start === -1 ? '' : final.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.0 section above rc.2 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.11.0\n')).toBeLessThan(text.indexOf('## 0.11.0-rc.2\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
      expect(final).toContain('schema version 5');
    });

    it('has the adds, fixes, field test, upgrading and known parts', () => {
      for (const heading of ['What 0.11.0 adds', 'Fixes in 0.11.0', 'Field test of rc.2', 'Upgrading from 0.10', 'Upgrading from 0.11.0-rc.2', 'Known in 0.11.0']) {
        expect(partOf(heading)).not.toBe('');
      }
    });

    it('names the fixes after rc.2 in Fixes in 0.11.0', () => {
      const fixes = partOf('Fixes in 0.11.0');
      for (const issue of ['#1755', '#1756', '#1757']) expect(fixes).toContain(issue);
    });

    it('states no host label exception for possibleRealData', () => {
      expect(final).not.toMatch(/so a value there can print/);
    });

    it('has Upgrading parts with the reporter, the new vendor key and the server image notes', () => {
      const fromTen = partOf('Upgrading from 0.10');
      expect(fromTen).toContain('`tagreeve template server');
      expect(fromTen).toContain('`meta-gateway`');
      expect(fromTen).toContain('`tagreeve server-container build`');
      expect(fromTen).toContain('`tagNameUnknown`');
      const fromRc = partOf('Upgrading from 0.11.0-rc.2');
      expect(fromRc).toContain('`tagNameUnknown`');
      expect(fromRc).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.11.0 part that names the open field test issues', () => {
      const known = partOf('Known in 0.11.0');
      for (const issue of ['#1735', '#1736', '#1737', '#1738', '#1758', '#1760']) expect(known).toContain(issue);
      expect(known).toContain('no field result');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.0')).toEqual([]);
    });

    it('has a package version of at least 0.11.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.0')!))).toBe(false);
    });
  });

  describe('0.11.0-rc.2', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.11.0-rc.2');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.0-rc.2 section above 0.11.0-rc.1 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.11.0-rc.2\n')).toBeLessThan(text.indexOf('## 0.11.0-rc.1\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
      expect(rc).toContain('schema version 5');
    });

    it('has the adds, fixes, field test, upgrading and known parts', () => {
      for (const heading of ['What 0.11.0-rc.2 adds', 'Fixes in 0.11.0-rc.2', 'Field test of rc.1', 'Upgrading from 0.11.0-rc.1', 'Known in 0.11.0-rc.2']) {
        expect(partOf(heading)).not.toBe('');
      }
    });

    it('names the issues of the release in the adds and fixes parts', () => {
      const body = partOf('What 0.11.0-rc.2 adds') + partOf('Fixes in 0.11.0-rc.2');
      for (const issue of ['#1734', '#1739', '#1740', '#1741', '#1742', '#1743', '#1744']) expect(body).toContain(issue);
    });

    it('has an Upgrading from 0.11.0-rc.1 part with the new vendor key and the reporter metadata', () => {
      const upgrading = partOf('Upgrading from 0.11.0-rc.1');
      expect(upgrading).toContain('`meta-gateway`');
      expect(upgrading).toContain('`tagreeveReporter`');
      expect(upgrading).toContain('`tagreeve server-container build`');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.0-rc.2')).toEqual([]);
    });

    it('has a package version of at least 0.11.0-rc.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.0-rc.2')!))).toBe(false);
    });
  });

  describe('0.11.0-rc.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc = sectionOf('0.11.0-rc.1');
    const partOf = (heading: string) => {
      const start = rc.indexOf(`### ${heading}\n`);
      const end = rc.indexOf('\n### ', start + 1);
      return start === -1 ? '' : rc.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.11.0-rc.1 section above 0.10.3 with the @next install line', () => {
      expect(rc).not.toBe('');
      expect(text.indexOf('## 0.11.0-rc.1\n')).toBeLessThan(text.indexOf('## 0.10.3\n'));
      expect(rc).toContain('`npm i -g tagreeve@next`');
    });

    it('names the four issues of the release in the adds and fixes parts', () => {
      const body = partOf('What 0.11.0-rc.1 adds') + partOf('Fixes in 0.11.0-rc.1');
      for (const issue of ['#1722', '#1599', '#1485', '#1608']) expect(body).toContain(issue);
    });

    it('has an Upgrading from 0.10 part with the command form and the server image note', () => {
      const upgrading = partOf('Upgrading from 0.10');
      expect(upgrading).toContain('`tagreeve template server');
      expect(upgrading).toContain('`tagreeve server-container build`');
    });

    it('says the server reporter is not field-tested', () => {
      expect(rc).toContain('not field-tested');
      expect(partOf('Known in 0.11.0-rc.1')).toContain('not field-tested');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.11.0-rc.1')).toEqual([]);
    });

    it('has a package version of at least 0.11.0-rc.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.11.0-rc.1')!))).toBe(false);
    });
  });

  describe('0.10.3', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.10.3');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.10.3 section above 0.10.2 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.10.3\n')).toBeLessThan(text.indexOf('## 0.10.2\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
    });

    it('names #1717 in Fixes in 0.10.3', () => {
      expect(partOf('Fixes in 0.10.3')).toContain('#1717');
    });

    it('has an Upgrading from 0.10.2 part with the server image note', () => {
      expect(partOf('Upgrading from 0.10.2')).toContain('`tagreeve server-container build`');
    });

    it('does not list #1717 as open in Known in 0.10.3', () => {
      const known = partOf('Known in 0.10.3');
      expect(known).not.toBe('');
      expect(known).not.toContain('- #1717');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.10.3')).toEqual([]);
    });

    it('has a package version of at least 0.10.3', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.10.3')!))).toBe(false);
    });
  });

  describe('0.10.2', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.10.2');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.10.2 section above 0.10.1 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.10.2\n')).toBeLessThan(text.indexOf('## 0.10.1\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
    });

    it('names #1711 and #1714 in Fixes in 0.10.2', () => {
      expect(partOf('Fixes in 0.10.2')).toContain('#1711');
      expect(partOf('Fixes in 0.10.2')).toContain('#1714');
    });

    it('has an Upgrading from 0.10.1 part with the server image note', () => {
      expect(partOf('Upgrading from 0.10.1')).toContain('`tagreeve server-container build`');
    });

    it('lists neither #1711 nor #1714 as open in Known in 0.10.2', () => {
      const known = partOf('Known in 0.10.2');
      expect(known).not.toBe('');
      expect(known).not.toContain('- #1714');
      expect(known).not.toContain('- #1711');
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.10.2')).toEqual([]);
    });

    it('has a package version of at least 0.10.2', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.10.2')!))).toBe(false);
    });
  });

  describe('0.10.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const patch = sectionOf('0.10.1');
    const partOf = (heading: string) => {
      const start = patch.indexOf(`### ${heading}\n`);
      const end = patch.indexOf('\n### ', start + 1);
      return start === -1 ? '' : patch.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.10.1 section above 0.10.0 with the final install line', () => {
      expect(patch).not.toBe('');
      expect(text.indexOf('## 0.10.1\n')).toBeLessThan(text.indexOf('## 0.10.0\n'));
      expect(patch).toContain('`npm i -g tagreeve`');
      expect(patch).not.toContain('@next');
    });

    it('names every fix in Fixes in 0.10.1', () => {
      const fixes = partOf('Fixes in 0.10.1');
      expect(fixes).not.toBe('');
      for (const issue of ['#1683', '#1684', '#1688', '#1704', '#1706']) expect(fixes).toContain(issue);
    });

    it('has an Upgrading from 0.10.0 part with the error text and server image notes', () => {
      const upgrade = partOf('Upgrading from 0.10.0');
      expect(upgrade).not.toBe('');
      expect(upgrade).toContain('`steps[1]`');
      expect(upgrade).toContain('`consent <answer> failed`');
      expect(upgrade).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.10.1 part that names #1711', () => {
      const known = partOf('Known in 0.10.1');
      expect(known).toContain('#1711');
      for (const issue of ['#1683', '#1684', '#1688', '#1704']) expect(known).not.toContain(`- ${issue}`);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.10.1')).toEqual([]);
    });

    it('has a package version of at least 0.10.1', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.10.1')!))).toBe(false);
    });
  });

  describe('0.10.0', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const final = sectionOf('0.10.0');
    const partOf = (heading: string) => {
      const start = final.indexOf(`### ${heading}\n`);
      const end = final.indexOf('\n### ', start + 1);
      return start === -1 ? '' : final.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.10.0 section above rc.3 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.10.0\n')).toBeLessThan(text.indexOf('## 0.10.0-rc.3\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
    });

    it('names the fix after rc.3 in Fixes in 0.10.0', () => {
      const fixes = partOf('Fixes in 0.10.0');
      expect(fixes).not.toBe('');
      expect(fixes).toContain('#1703');
    });

    it('has an Upgrading from 0.9 part with the {name} exit, decisionT, doubleSend and server image notes', () => {
      const upgrade = partOf('Upgrading from 0.9');
      expect(upgrade).not.toBe('');
      expect(upgrade).toContain('exits 2');
      expect(upgrade).toContain('`decisionT`');
      expect(upgrade).toContain('no `doubleSend` result');
      expect(upgrade).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.10.0 part that names #1683, #1684, #1688 and #1704', () => {
      const known = partOf('Known in 0.10.0');
      expect(known).not.toBe('');
      for (const issue of ['#1683', '#1684', '#1688', '#1704']) expect(known).toContain(issue);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.10.0')).toEqual([]);
    });

    it('has a package version of at least 0.10.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.10.0')!))).toBe(false);
    });
  });

  describe('0.8.0-rc.2 and 0.8.0-rc.1', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc2 = sectionOf('0.8.0-rc.2');
    const rc1 = sectionOf('0.8.0-rc.1');

    it('has the rc.2 section above rc.1 with the install line', () => {
      expect(rc2).not.toBe('');
      expect(rc1).not.toBe('');
      expect(text.indexOf('## 0.8.0-rc.2\n')).toBeLessThan(text.indexOf('## 0.8.0-rc.1\n'));
      expect(rc2).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('names #1632, #1633, #1635 and #1636 in rc.2', () => {
      for (const pr of ['#1632', '#1633', '#1635', '#1636']) expect(rc2).toContain(pr);
    });

    it('has the sentBy browser upgrade note in rc.1', () => {
      const note = rc1.split('\n').find((l) => l.startsWith('- ') && l.includes('region1.google-analytics.com'));
      expect(note).toBeDefined();
      expect(note).toContain('sentBy: browser');
    });

    it('says nothing about a missing field test in either section', () => {
      expect(rc2).not.toBe('');
      expect(rc1).not.toBe('');
      expect(rc2).not.toContain('not field-tested on a real store');
      expect(rc1).not.toContain('not field-tested on a real store');
    });
  });

  describe('0.8.0', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const final = sectionOf('0.8.0');
    const partOf = (heading: string) => {
      const start = final.indexOf(`### ${heading}\n`);
      const end = final.indexOf('\n### ', start + 1);
      return start === -1 ? '' : final.slice(start, end === -1 ? undefined : end);
    };

    it('has the 0.8.0 section above rc.4 with the final install line', () => {
      expect(final).not.toBe('');
      expect(text.indexOf('## 0.8.0\n')).toBeLessThan(text.indexOf('## 0.8.0-rc.4\n'));
      expect(final).toContain('`npm i -g tagreeve`');
      expect(final).not.toContain('@next');
    });

    it('has an Upgrading from 0.7.0 part with the sentBy browser and server image notes', () => {
      const upgrade = partOf('Upgrading from 0.7.0');
      expect(upgrade).not.toBe('');
      const note = upgrade.split('\n').find((l) => l.includes('sentBy: browser'));
      expect(note).toContain('google-analytics.com');
      expect(upgrade).toContain('`tagreeve server-container build`');
    });

    it('has a Known in 0.8.0 part that names #1640, #1648 and #1606', () => {
      const known = partOf('Known in 0.8.0');
      expect(known).not.toBe('');
      for (const issue of ['#1640', '#1648', '#1606']) expect(known).toContain(issue);
    });

    it('passes the marker check', () => {
      expect(markerProblems(text, '0.8.0')).toEqual([]);
    });

    it('has a package version of at least 0.8.0', () => {
      expect(isOlder(parseVersion(versionHeading.exec(`## ${pkg.version}`)!), parseVersion(versionHeading.exec('## 0.8.0')!))).toBe(false);
    });
  });

  describe('0.8.0-rc.4', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc4 = sectionOf('0.8.0-rc.4');

    it('has the rc.4 section above rc.3 with the install line', () => {
      expect(rc4).not.toBe('');
      expect(text.indexOf('## 0.8.0-rc.4\n')).toBeLessThan(text.indexOf('## 0.8.0-rc.3\n'));
      expect(rc4).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('names #1645, #1644 and serverSendUnlinked in rc.4', () => {
      for (const word of ['#1645', '#1644', '`serverSendUnlinked`']) expect(rc4).toContain(word);
    });

    it('has a Known in 0.8.0-rc.4 part that names #1640 and api.pinterest.com', () => {
      const at = rc4.indexOf('Known in 0.8.0-rc.4');
      expect(at).toBeGreaterThanOrEqual(0);
      expect(rc4.slice(at)).toContain('#1640');
      expect(rc4.slice(at)).toContain('api.pinterest.com');
    });

    it('has the arm64 server image note in rc.4', () => {
      const note = rc4.split('\n').find((l) => l.includes('`tagreeve server-container build`') && l.includes('is not available'));
      expect(note).toBeDefined();
      expect(note).toContain('arm64');
    });

    it('passes the marker check at 0.8.0-rc.4', () => {
      expect(markerProblems(text, '0.8.0-rc.4')).toEqual([]);
    });
  });

  describe('0.8.0-rc.3', () => {
    const sectionOf = (version: string) => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    };
    const rc3 = sectionOf('0.8.0-rc.3');
    const rc1 = sectionOf('0.8.0-rc.1');
    const buildNote = (part: string) =>
      part.split('\n').find((l) => l.includes('`tagreeve server-container build`') && l.includes('is not available'));

    it('has the rc.3 section above rc.2 with the install line', () => {
      expect(rc3).not.toBe('');
      expect(text.indexOf('## 0.8.0-rc.3\n')).toBeLessThan(text.indexOf('## 0.8.0-rc.2\n'));
      expect(rc3).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('names #1641 and #1639 in rc.3', () => {
      expect(rc3).not.toBe('');
      for (const pr of ['#1641', '#1639']) expect(rc3).toContain(pr);
    });

    it('has a Known in 0.8.0-rc.3 part that names #1640 and serverSendProbableLink', () => {
      const at = rc3.indexOf('Known in 0.8.0-rc.3');
      expect(at).toBeGreaterThanOrEqual(0);
      expect(rc3.slice(at)).toContain('#1640');
      expect(rc3.slice(at)).toContain('`serverSendProbableLink`');
    });

    it('has the server image note in rc.3 and in the rc.1 upgrade list', () => {
      const start = rc1.indexOf('### Upgrading from 0.7.0\n');
      expect(start).toBeGreaterThanOrEqual(0);
      const end = rc1.indexOf('\n### ', start + 1);
      const upgrade = rc1.slice(start, end === -1 ? undefined : end);
      const bullet = buildNote(upgrade);
      expect(buildNote(rc3)).toBeDefined();
      expect(bullet).toBeDefined();
      expect(bullet?.startsWith('- ')).toBe(true);
      expect(buildNote(rc3)).toContain('arm64');
      expect(bullet).toContain('arm64');
    });

    it('passes the marker check at 0.8.0-rc.3', () => {
      expect(markerProblems(text, '0.8.0-rc.3')).toEqual([]);
    });
  });

  describe('released section 0.7.0', () => {
    const section = (() => {
      const start = text.indexOf('## 0.7.0\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('`npm i -g tagreeve` installs this release.');
      expect(section).toContain('### Known in 0.7.0\n');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });

    it('sits above 0.7.0-rc.4', () => {
      const final = text.indexOf('## 0.7.0\n');
      expect(final).toBeGreaterThan(-1);
      expect(final).toBeLessThan(text.indexOf('## 0.7.0-rc.4\n'));
    });
  });

  describe('released section 0.7.0-rc.4', () => {
    const section = (() => {
      const start = text.indexOf('## 0.7.0-rc.4\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line', () => {
      expect(section).not.toBe('');
      expect(section).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe('released section 0.7.0-rc.3', () => {
    const section = (() => {
      const start = text.indexOf('## 0.7.0-rc.3\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line', () => {
      expect(section).not.toBe('');
      expect(section).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe('released section 0.7.0-rc.2', () => {
    const section = (() => {
      const start = text.indexOf('## 0.7.0-rc.2\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line', () => {
      expect(section).not.toBe('');
      expect(section).toContain('Install it with `npm i -g tagreeve@next`.');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe('released section 0.7.0-rc.1', () => {
    const section = (() => {
      const start = text.indexOf('## 0.7.0-rc.1\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line, the upgrade section and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('Install it with `npm i -g tagreeve@next`.');
      expect(section).toContain('### Upgrading from 0.6.2\n');
      expect(section).toContain('### Known in 0.7.0-rc.1\n');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe('released section 0.6.2', () => {
    const section = (() => {
      const start = text.indexOf('## 0.6.2\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line, the upgrade section and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('`npm i -g tagreeve` installs this release.');
      expect(section).toContain('### Upgrading from 0.6.1\n');
      expect(section).toContain('### Known in 0.6.2\n');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/<!--/);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe('released section 0.6.1', () => {
    const section = (() => {
      const start = text.indexOf('## 0.6.1\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('`npm i -g tagreeve` installs this release.');
      expect(section).toContain('### Known in 0.6.1\n');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/<!--/);
      expect(section).not.toContain('Not released yet');
    });
  });

  describe.each(['0.6.0-rc.3', '0.6.0-rc.2'])('released section %s', (version) => {
    const section = (() => {
      const start = text.indexOf(`## ${version}\n`);
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('Install it with `npm i -g tagreeve@next`.');
      expect(section).toContain(`### Known in ${version}\n`);
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });
  });

  it('lists 0.6.0-rc.3 and 0.6.0-rc.2 above 0.6.0-rc.1 in order', () => {
    const rc3 = text.indexOf('## 0.6.0-rc.3\n');
    const rc2 = text.indexOf('## 0.6.0-rc.2\n');
    const rc1 = text.indexOf('## 0.6.0-rc.1\n');
    expect(rc3).toBeGreaterThan(-1);
    expect(rc3).toBeLessThan(rc2);
    expect(rc2).toBeLessThan(rc1);
  });

  describe('released section 0.6.0', () => {
    const section = (() => {
      const start = text.indexOf('## 0.6.0\n');
      const next = text.indexOf('\n## ', start + 1);
      return start === -1 ? '' : text.slice(start, next === -1 ? undefined : next);
    })();

    it('exists with the install line and its Known heading', () => {
      expect(section).not.toBe('');
      expect(section).toContain('`npm i -g tagreeve` installs this release.');
      expect(section).toContain('### Known in 0.6.0\n');
    });

    it('has no marker and no "Not released yet" line', () => {
      expect(section).not.toMatch(/^<!-- [A-Z]\d{2} -->$/m);
      expect(section).not.toContain('Not released yet');
    });

    it('sits above 0.6.0-rc.3', () => {
      const final = text.indexOf('## 0.6.0\n');
      expect(final).toBeGreaterThan(-1);
      expect(final).toBeLessThan(text.indexOf('## 0.6.0-rc.3\n'));
    });
  });
});
