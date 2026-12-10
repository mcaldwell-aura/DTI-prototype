const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function harness(search, storage = new Map(), siteId = 'site-a') {
  const window = {
    location: { search },
    DTIRouteSession: { context: { siteId } },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    }
  };
  vm.runInNewContext(readFileSync(join(__dirname, 'route-recording.js'), 'utf8'), { window, URLSearchParams, Date });
  return window.DTIRouteRecording;
}

test('recording retains ordered simulated coordinates, directions, distance, and last-known end', () => {
  const model = harness('?routeName=Demo&routeTestTypes=Motorcycle');
  let record = model.save(model.start());
  assert.equal(record.points.length, 1);
  record = model.save(model.next(record));
  assert.equal(record.points.length, 2);
  assert.equal(record.points[1].direction, 'Continue on Demo Avenue');
  assert.ok(model.distanceMiles(record.points) > 0);
  record = model.save(model.finish(record, false));
  assert.equal(record.signalLostAtEnd, true);
  assert.equal(record.status, 'complete');
  assert.equal(model.load().points.length, 2);
  assert.throws(() => model.next(record), /not active/);
});

test('recordings are scoped by location and route, and invalid saved data is reported', () => {
  const storage = new Map();
  const first = harness('?routeName=Demo&routeTestTypes=Motorcycle', storage);
  first.save(first.start());
  assert.equal(harness('?routeName=Other&routeTestTypes=Motorcycle', storage).load(), null);
  assert.equal(harness('?routeName=Demo&routeTestTypes=Motorcycle', storage, 'site-b').load(), null);
  assert.throws(() => harness('?routeName=Demo&routeTestTypes=Non-commercial', storage).load(), /Invalid saved route recording/);
  const missing = harness('', storage);
  assert.throws(() => missing.start(), /missing/);
});

test('completed recordings can be looked up for route status, including older multi-type recordings', () => {
  const storage = new Map();
  const original = harness('?routeName=Demo&routeTestTypes=Non-commercial%2C+Motorcycle', storage);
  const draft = original.save(original.start());
  const management = harness('', storage);
  assert.equal(management.loadFor('Demo', 'Non-commercial').status, 'recording');
  original.save(original.finish(draft, true));
  assert.equal(management.loadFor('Demo', 'Non-commercial').status, 'complete');
  assert.equal(harness('?routeName=Demo&routeTestTypes=Non-commercial', storage).load().status, 'complete');
  assert.equal(harness('', storage, 'site-b').loadFor('Demo', 'Non-commercial'), null);
  assert.throws(() => management.loadFor('Demo', 'Three-wheel motorcycle'), /Invalid saved route recording/);
});

function screenHarness() {
  const storage = new Map();
  const navigations = [];
  let failWrites = false;
  class Logic {
    constructor() { this.state = {}; }
    setState(patch, callback) {
      this.state = { ...this.state, ...patch };
      if (callback) callback();
    }
  }
  const window = {
    location: { pathname: '/02-start-a-test.html', search: '?siteId=site-a&location=Demo+Site', hash: '#demo', assign: (url) => navigations.push(url) },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error('Storage unavailable');
        storage.set(key, value);
      }
    }
  };
  window.history = {
    state: { existing: true },
    replaceState: (state, title, url) => {
      const parsed = new URL(url, 'https://example.test');
      window.location.search = parsed.search;
      window.location.hash = parsed.hash;
      window.history.state = state;
    }
  };
  const document = { getElementById: () => ({ focus() {} }) };
  const context = vm.createContext({ window, document, URLSearchParams, DCLogic: Logic });
  vm.runInContext(readFileSync(join(__dirname, 'route-session.js'), 'utf8'), context);
  const component = (file) => {
    const html = readFileSync(join(__dirname, '..', file), 'utf8');
    const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
    return new (vm.runInContext('(function () {' + script + '; return Component; })()', context))();
  };
  return { component, storage, navigations, window, failWrites: (value) => { failWrites = value; } };
}

test('home heading changes with the demo role without changing examiner cards', () => {
  const home = screenHarness().component('02-start-a-test.html');
  assert.equal(home.renderVals().homeTitle, 'Start a road test');
  home.renderVals().changeRole({ currentTarget: { value: 'routeManager' } });
  assert.equal(home.renderVals().homeTitle, 'Tablet Home-With Route Management');
  assert.equal(home.renderVals().showRouteManagement, true);
  home.renderVals().changeRole({ currentTarget: { value: 'examiner' } });
  assert.equal(home.renderVals().homeTitle, 'Start a road test');
  assert.equal(home.renderVals().showStartTest, true);
});

test('role selection survives reloading the home history entry without losing site context', () => {
  const h = screenHarness();
  const home = h.component('02-start-a-test.html');
  home.renderVals().changeRole({ currentTarget: { value: 'routeManager' } });
  const restored = h.component('02-start-a-test.html');
  assert.equal(restored.renderVals().homeTitle, 'Tablet Home-With Route Management');
  assert.equal(restored.renderVals().showRouteManagement, true);
  assert.equal(new URLSearchParams(h.window.location.search).get('siteId'), 'site-a');
  assert.equal(new URLSearchParams(h.window.location.search).get('location'), 'Demo Site');
  assert.equal(h.window.location.hash, '#demo');
  assert.equal(h.window.history.state.existing, true);
  restored.renderVals().changeRole({ currentTarget: { value: 'examiner' } });
  assert.equal(h.component('02-start-a-test.html').renderVals().homeTitle, 'Start a road test');
  assert.equal(new URLSearchParams(h.window.location.search).has('demoRole'), false);
});

test('saving a valid route opens recording only after storage succeeds', () => {
  const h = screenHarness();
  const form = h.component('21-route-management.html');
  form.state = { name: ' Demo & Route ', selectedTypes: ['Motorcycle'], formOpen: true };
  const submit = { preventDefault() {} };
  h.failWrites(true);
  form.saveRoute(submit);
  assert.match(form.state.saveError, /Unable to save/);
  assert.equal(h.navigations.length, 0);

  h.failWrites(false);
  form.saveRoute(submit);
  const routes = JSON.parse(h.storage.get('dtiCreatedRoutes:site-a'));
  assert.equal(routes[0].name, 'Demo & Route');
  assert.equal(routes[0].status, 'Inactive');
  assert.equal(form.state.formOpen, false);
  const url = new URL(h.navigations[0], 'https://example.test/');
  assert.equal(url.pathname, '/22-record-route.html');
  assert.equal(url.searchParams.get('routeName'), 'Demo & Route');
  assert.equal(url.searchParams.get('routeTestTypes'), 'Motorcycle');
  assert.equal(url.searchParams.get('siteId'), 'site-a');
  assert.equal(url.searchParams.get('location'), 'Demo Site');
  assert.equal(form.renderVals().routes[0].recordUrl, h.navigations[0]);
});
