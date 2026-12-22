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

test('non-test headers do not display a connection indicator', () => {
  for (const file of ['02-start-a-test.html', '02a-on-hold.html', '03-start-walk-in-test.html', '21-route-management.html', '22-record-route.html', 'Queue.dc.html']) {
    const html = read(join(root, file));
    assert.doesNotMatch(html, /Connected to DTI/i, file);
    assert.doesNotMatch(html, /data-test-header/, file);
  }
});

test('location selection carries the city and its site into the start screen', () => {
  const html = read(join(root, '01c-select-location.html'));
  const options = Array.from(html.matchAll(/<option value="([^"]+)" data-site-id="([^"]+)">/g));
  const form = { addEventListener(type, handler) { if (type === 'submit') this.submit = handler; } };
  const city = { selectedOptions: [] };
  const site = { value: '' };
  const screen = { style: {} };
  const elements = { 'location-screen': screen, 'location-form': form, location: city, 'site-id': site };
  const document = { getElementById: (id) => elements[id], documentElement: { style: { setProperty() {} } } };
  const window = { innerWidth: 1280, innerHeight: 800, addEventListener() {} };
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, { window, document });
  assert.ok(options.length > 0);
  for (const option of options) {
    const [, name, expectedSite] = option;
    city.selectedOptions = [{ dataset: { siteId: option[2] } }];
    form.submit();
    assert.equal(site.value, expectedSite);
    const query = new URLSearchParams({ location: name, siteId: site.value });
    const sessionWindow = { location: { search: '?' + query } };
    vm.runInNewContext(read(join(root, 'shared', 'route-session.js')), { window: sessionWindow, URLSearchParams });
    assert.equal(sessionWindow.DTIRouteSession.context.siteName, name);
    const session = sessionWindow.DTIRouteSession;
    assert.ok(session.eligibleRoutes.length >= 2, `Missing demo routes for ${name}`);
    assert.ok(session.eligibleRoutes.every((route) => route.siteId === expectedSite && route.testType === 'nc' && route.enabled));
    const locationOnlyWindow = { location: { search: '?' + new URLSearchParams({ location: name }) } };
    vm.runInNewContext(read(join(root, 'shared', 'route-session.js')), { window: locationOnlyWindow, URLSearchParams });
    assert.equal(locationOnlyWindow.DTIRouteSession.context.siteId, expectedSite);
    assert.ok(locationOnlyWindow.DTIRouteSession.eligibleRoutes.length >= 2, `Missing location-only demo routes for ${name}`);
  }
});

test('route selection excludes routes from other sites and test types', () => {
  for (const search of ['?siteId=chandler&testType=commercial', '?siteId=unknown&testType=nc']) {
    const window = { location: { search } };
    vm.runInNewContext(read(join(root, 'shared', 'route-session.js')), { window, URLSearchParams });
    assert.equal(window.DTIRouteSession.eligibleRoutes.length, 0);
    assert.throws(() => window.DTIRouteSession.save('west-loop-a'), /not eligible/);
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
  assert.equal(view.errorCount, 12);
  assert.equal(view.errorsPage.show, true);
  assert.equal(view.errorsPage.rows.length, 10);
  view.errorsPage.next();
  view = page.renderVals();
  assert.equal(view.errorsPage.label, 'Page 2 of 2');
  assert.equal(view.errorsPage.rows.length, 2);
  view.errorsPage.previous();
  view = page.renderVals();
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

test('test detail tables paginate independently only above ten rows', () => {
  class Logic {
    constructor() { this.state = {}; }
    setState(patch) { this.state = { ...this.state, ...patch }; }
  }
  const html = read(join(root, 'portal', '11-test-detail.html'));
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext({ DCLogic: Logic });
  const Component = vm.runInContext('(function () {' + script + '; return Component; })()', context);
  const page = new Component();
  for (const count of [0, 1, 10]) {
    const result = page.paginate(Array.from({ length: count }, (_, i) => i), 'errorsPage');
    assert.equal(result.show, false);
    assert.equal(result.rows.length, count);
  }
  const errors = Array.from({ length: 21 }, (_, i) => i);
  const uploads = Array.from({ length: 11 }, (_, i) => i);
  let first = page.paginate(errors, 'errorsPage');
  assert.equal(first.show, true);
  assert.equal(first.label, 'Page 1 of 3');
  assert.equal(first.previousDisabled, true);
  assert.equal(first.nextDisabled, false);
  assert.deepEqual(Array.from(first.rows), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  first.next();
  let second = page.paginate(errors, 'errorsPage');
  assert.equal(second.label, 'Page 2 of 3');
  assert.deepEqual(Array.from(second.rows), [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  assert.equal(page.paginate(uploads, 'uploadsPage').label, 'Page 1 of 2');
  second.next();
  let last = page.paginate(errors, 'errorsPage');
  assert.deepEqual(Array.from(last.rows), [20]);
  assert.equal(last.nextDisabled, true);
  last.next();
  assert.equal(page.paginate(errors, 'errorsPage').label, 'Page 3 of 3');
  last.previous();
  assert.equal(page.paginate(errors, 'errorsPage').label, 'Page 2 of 3');
  assert.equal(page.paginate(errors.slice(0, 10), 'errorsPage').label, 'Page 1 of 1');
  const uploadPage = page.paginate(uploads, 'uploadsPage');
  uploadPage.next();
  assert.deepEqual(Array.from(page.paginate(uploads, 'uploadsPage').rows), [10]);
  assert.equal(page.paginate(errors, 'errorsPage').label, 'Page 2 of 3');
});

test('motion demo follows the shared header as it renders and resizes', () => {
  let observerCallback, resize, header = null, demo;
  const body = { appendChild(element) { demo = element; } };
  const document = {
    body,
    createElement() { return { style: {}, addEventListener() {} }; },
    querySelector() { return header; },
    addEventListener() {}
  };
  const window = {
    location: { search: '?demoStart=camera' },
    DTIRouteSession: { roadTestStorageKey: 'test' },
    addEventListener(type, callback) { if (type === 'resize') resize = callback; }
  };
  const context = vm.createContext({
    window, document, URLSearchParams,
    MutationObserver: class {
      constructor(callback) { observerCallback = callback; }
      observe() {}
    }
  });
  vm.runInContext(read(join(root, 'shared', 'motion-alert.js')), context);
  assert.equal(demo.hidden, true);
  header = {
    getBoundingClientRect: () => ({ top: 100, height: 36 }),
    querySelectorAll: () => [
      { getBoundingClientRect: () => ({ left: 200 }) },
      { getBoundingClientRect: () => ({ right: 340 }) }
    ]
  };
  observerCallback([{ target: body }]);
  assert.equal(demo.hidden, false);
  assert.equal(demo.style.top, '107px');
  assert.equal(demo.style.left, '270px');
  assert.equal(demo.style.transform, 'translateX(-50%) scale(0.5)');
  header = null;
  resize();
  assert.equal(demo.hidden, true);
});

test('camera checks gate pending and disconnected states, and failed checks require confirmation', () => {
  function camera(connected = true) {
    const listeners = new Map();
    const element = (id) => ({
      id, value: '', dataset: {}, hidden: false, disabled: false, textContent: '',
      addEventListener(type, handler) { listeners.set(id + ':' + type, handler); },
      click() { if (!this.disabled) listeners.get(id + ':click')?.({ preventDefault() {} }); }
    });
    const ids = ['site-name', 'camera-next', 'camera-gate', 'camera-error', 'camera-position', 'camera-warning', 'camera-warning-back', 'camera-warning-continue', 'recheck'];
    const elements = Object.fromEntries(ids.map((id) => [id, element(id)]));
    const back = element('route-back');
    const checks = Array.from({ length: 3 }, (_, index) => {
      const check = element('check-' + index);
      check.dataset.status = 'pending';
      const status = element('status-' + index), icon = element('icon-' + index);
      check.querySelector = (selector) => selector === '.check-status' ? status : icon;
      return check;
    });
    elements['camera-position'].value = 'aligned';
    const warning = elements['camera-warning'];
    warning.showModal = () => { warning.open = true; };
    warning.close = () => { warning.open = false; };
    const navigations = [], timers = new Map();
    let timerId = 0, failSave = false;
    const window = {
      DTIRouteSession: { context: { siteName: 'Demo site' }, cameraConnected: connected, url: (destination) => destination + '?testId=demo' },
      DTITestActions: { configure() {}, readFields() { return null; }, saveFields() { if (failSave) throw new Error('Storage unavailable'); } },
      location: { assign: (url) => navigations.push(url) },
      addEventListener() {}
    };
    const document = {
      getElementById: (id) => elements[id],
      querySelectorAll: () => checks,
      querySelector: () => back
    };
    const context = vm.createContext({
      window, document,
      setTimeout: (callback) => { const id = ++timerId; timers.set(id, callback); return id; },
      clearTimeout: (id) => timers.delete(id)
    });
    const html = read(join(root, '06-camera-verification.html'));
    const script = html.match(/<script>\s*(\(\(\) => \{[\s\S]*?)<\/script>/)[1];
    vm.runInContext(script, context);
    return {
      elements, checks, navigations,
      finishChecks() { for (const [id, callback] of timers) { timers.delete(id); callback(); } },
      setPosition(value) { elements['camera-position'].value = value; listeners.get('camera-position:change')(); },
      failSave() { failSave = true; }
    };
  }
  const c = camera();
  const { elements: e } = c;
  assert.equal(e['camera-next'].disabled, true);
  c.finishChecks();
  assert.equal(e['camera-next'].disabled, false);
  c.setPosition('obstructed');
  assert.equal(e['camera-next'].disabled, true);
  c.finishChecks();
  assert.deepEqual(c.checks.map((check) => check.dataset.status), ['passed', 'failed', 'failed']);
  e['camera-next'].click();
  assert.equal(e['camera-warning'].open, true);
  assert.deepEqual(c.navigations, []);
  e['camera-warning-back'].click();
  assert.equal(e['camera-warning'].open, false);
  assert.deepEqual(c.navigations, []);
  e['camera-next'].click();
  e['camera-warning-continue'].click();
  assert.deepEqual(c.navigations, ['07-road-test.html?testId=demo']);

  const passing = camera();
  passing.finishChecks();
  passing.elements['camera-next'].click();
  assert.deepEqual(passing.navigations, ['07-road-test.html?testId=demo']);
  const disconnected = camera(false);
  disconnected.finishChecks();
  disconnected.elements['camera-next'].click();
  assert.equal(disconnected.elements['camera-next'].disabled, true);
  assert.deepEqual(disconnected.navigations, []);
  const failedSave = camera();
  failedSave.finishChecks();
  failedSave.failSave();
  failedSave.elements['camera-next'].click();
  assert.equal(failedSave.elements['camera-error'].hidden, false);
  assert.deepEqual(failedSave.navigations, []);
  const failedOverride = camera();
  failedOverride.setPosition('obstructed');
  failedOverride.finishChecks();
  failedOverride.failSave();
  failedOverride.elements['camera-next'].click();
  failedOverride.elements['camera-warning-continue'].click();
  assert.equal(failedOverride.elements['camera-warning'].open, false);
  assert.equal(failedOverride.elements['camera-error'].hidden, false);
  assert.deepEqual(failedOverride.navigations, []);
});
