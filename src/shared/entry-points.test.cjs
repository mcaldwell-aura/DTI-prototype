const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');

const root = resolve(__dirname, '..');
const read = (file) => readFileSync(file, 'utf8');
const entries = (html) => Array.from(html.matchAll(/<li><a href="([^"]+)"[^>]*>([^<]+)<\/a><\/li>/g), (match) => ({
  href: match[1], label: match[2]
}));

test('entry points list their own screens and their targets exist', () => {
  const tablet = entries(read(join(root, 'index.html')));
  const portal = entries(read(join(root, 'portal', 'index.html')));
  assert.ok(tablet.length > 0 && portal.length > 0);
  assert.ok(tablet.every(({ label }) => /^(DTI Examiner|Microsoft Entra)/.test(label)));
  assert.ok(portal.every(({ label }) => /^(DTI Portal|DTI Admin)/.test(label)));
  assert.equal(tablet.filter(({ label }) => label === 'DTI Examiner – Review timeline').length, 1);
  assert.ok(tablet.some(({ label }) => label === 'DTI Examiner – Route map'));
  for (const [base, list] of [[root, tablet], [join(root, 'portal'), portal]]) {
    for (const { href } of list) {
      assert.ok(existsSync(resolve(base, href.split(/[?#]/)[0])), `Missing index target: ${href}`);
    }
  }
});

test('portal pages resolve local assets and do not link to tablet screens', () => {
  const directory = join(root, 'portal');
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.html') && file !== 'index.html')) {
    const file = join(directory, name);
    for (const match of read(file).matchAll(/(?:href|src)="([^"]+)"/g)) {
      const target = match[1].split(/[?#]/)[0];
      if (!target || /^(https?:|data:|mailto:|\{\{)/.test(target)) continue;
      const resolved = resolve(dirname(file), target);
      assert.ok(existsSync(resolved), `${name}: missing ${target}`);
      if (target.endsWith('.html')) assert.equal(dirname(resolved), directory, `${name}: cross-screen link ${target}`);
    }
  }
});
