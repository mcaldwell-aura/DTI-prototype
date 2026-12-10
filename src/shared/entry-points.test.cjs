const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync, readFileSync, readdirSync } = require('node:fs');
const { join, resolve, dirname } = require('node:path');
const vm = require('node:vm');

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

test('portal test detail switches between the pre-test check sections', () => {
  class Logic {
    constructor() { this.state = {}; }
    setState(patch, callback) { this.state = { ...this.state, ...patch }; if (callback) callback(); }
  }
  let focused = '';
  const context = vm.createContext({ window: {}, DCLogic: Logic, document: { getElementById: (id) => ({ focus: () => { focused = id; } }) } });
  vm.runInContext(read(join(root, 'shared', 'pre-test-checks.js')), context);
  const html = read(join(root, 'portal', '11-test-detail.html'));
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const Component = vm.runInContext('(function () {' + script + '; return Component; })()', context);
  const page = new Component();
  let view = page.renderVals();
  assert.equal(view.selectedChecksTabId, 'portal-checks-tab-vehicle');
  assert.equal(view.selectedCheckItems.length, 2);
  assert.equal(view.selectedCheckItems[0].value, 'True');
  view.checkSections[1].select();
  view = page.renderVals();
  assert.equal(view.selectedChecksTabId, 'portal-checks-tab-understanding');
  assert.equal(view.selectedCheckItems.length, context.window.DTIPreTestChecks.checklists[0].items.length);
  assert.equal(view.selectedCheckItems[0].value, 'Pass');
  let prevented = false;
  view.checkSections[1].keyDown({ key: 'ArrowRight', preventDefault: () => { prevented = true; } });
  view = page.renderVals();
  assert.equal(prevented, true);
  assert.equal(focused, 'portal-checks-tab-inspection');
  assert.equal(view.selectedChecksTabId, focused);
  assert.equal(view.selectedCheckItems.length, context.window.DTIPreTestChecks.checklists[1].items.length);
});
