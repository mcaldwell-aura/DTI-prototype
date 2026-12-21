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
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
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

test('completed recordings can be looked up, including older multi-type recordings', () => {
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

function screenHarness(search = '?siteId=site-a&location=Demo+Site') {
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
    location: { pathname: '/02-start-a-test.html', search, hash: '#demo', assign: (url) => navigations.push(url) },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error('Storage unavailable');
        storage.set(key, value);
      },
      removeItem: (key) => {
        if (failWrites) throw new Error('Storage unavailable');
        storage.delete(key);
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
  const context = vm.createContext({ window, document, URLSearchParams, DCLogic: Logic, setInterval: () => 1, clearInterval: () => {} });
  vm.runInContext(readFileSync(join(__dirname, 'route-session.js'), 'utf8'), context);
  const loadRecordingModel = () => vm.runInContext(readFileSync(join(__dirname, 'route-recording.js'), 'utf8'), context);
  const component = (file) => {
    const html = readFileSync(join(__dirname, '..', file), 'utf8');
    const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
    return new (vm.runInContext('(function () {' + script + '; return Component; })()', context))();
  };
  return { component, storage, navigations, window, loadRecordingModel, failWrites: (value) => { failWrites = value; } };
}

test('route management lists at least two sample routes at each selectable location alongside saved routes', () => {
  for (const siteId of ['chandler', 'glendale', 'mesa', 'west-phoenix', 'scottsdale', 'tucson']) {
    const h = screenHarness('?siteId=' + siteId);
    h.loadRecordingModel();
    const saved = [{ name: 'Saved demo route', testTypes: ['Motorcycle'], status: 'Inactive', recorded: false }];
    h.storage.set('dtiCreatedRoutes:' + siteId, JSON.stringify(saved));
    const management = h.component('21-route-management.html');
    management.loadRoutes();
    let view = management.renderVals();
    assert.equal(view.loadFailed, false);
    assert.ok(view.routes.length >= 3, siteId);
    assert.equal(view.routes.filter((route) => route.name === 'Saved demo route').length, 1);
    assert.ok(view.routes.some((route) => route.canRecord), siteId);
    if (siteId !== 'west-phoenix') {
      for (const route of h.window.DTIRouteSession.eligibleRoutes) {
        assert.ok(view.routes.some((item) => item.name === route.name && item.status === 'Active'), route.name + ' at ' + siteId);
      }
    }
    management.loadRoutes();
    view = management.renderVals();
    assert.ok(view.routes.length >= 3, siteId);
    assert.equal(view.routes.filter((route) => route.name === 'Saved demo route').length, 1);
    assert.deepEqual(JSON.parse(h.storage.get('dtiCreatedRoutes:' + siteId)), saved);
  }
});

test('home heading changes with the demo role without changing examiner cards', () => {
  const home = screenHarness().component('02-start-a-test.html');
  assert.equal(home.renderVals().homeTitle, 'Start a road test');
  home.renderVals().changeRole({ currentTarget: { value: 'routeManager' } });
  assert.equal(home.renderVals().homeTitle, 'Tablet home with route management');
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
  assert.equal(restored.renderVals().homeTitle, 'Tablet home with route management');
  assert.equal(restored.renderVals().showRouteManagement, true);
  assert.equal(new URLSearchParams(h.window.location.search).get('siteId'), 'site-a');
  assert.equal(new URLSearchParams(h.window.location.search).get('location'), 'Demo Site');
  assert.equal(h.window.location.hash, '#demo');
  assert.equal(h.window.history.state.existing, true);
  const homeUrl = new URL(restored.renderVals().homeUrl, 'https://example.test');
  assert.equal(homeUrl.searchParams.get('demoRole'), 'routeManager');
  assert.equal(homeUrl.searchParams.get('siteId'), 'site-a');
  assert.equal(homeUrl.searchParams.get('location'), 'Demo Site');
  restored.renderVals().changeRole({ currentTarget: { value: 'examiner' } });
  assert.equal(h.component('02-start-a-test.html').renderVals().homeTitle, 'Start a road test');
  assert.equal(new URLSearchParams(h.window.location.search).has('demoRole'), false);
});

test('logo home navigation is disabled during active or unsaved route recording', () => {
  for (const pending of [false, true]) {
    const h = screenHarness('?siteId=site-a&location=Demo+Site&routeName=Demo&routeTestTypes=Motorcycle');
    h.loadRecordingModel();
    const screen = h.component('22-record-route.html');
    screen.gpsAvailable = true;
    screen.loadRecording();
    assert.equal(screen.renderVals().homeEnabled, true);
    if (pending) h.failWrites(true);
    screen.start();
    assert.equal(screen.renderVals().homeDisabled, true);
    assert.equal(screen.renderVals().homeEnabled, false);
    assert.equal(screen.renderVals().confirmBack, false);
    assert.equal(h.navigations.length, 0);
    if (pending) {
      h.failWrites(false);
      screen.retrySave();
    } else {
      screen.toggleGps();
      assert.equal(screen.renderVals().homeDisabled, true);
      screen.toggleGps();
    }
    assert.equal(screen.renderVals().homeDisabled, true);
    screen.renderVals().back();
    assert.equal(screen.renderVals().confirmBack, true);
    screen.stay();
    screen.end();
    assert.equal(screen.renderVals().homeEnabled, true);
    assert.equal(screen.renderVals().homeDisabled, false);
    const home = new URL(screen.renderVals().homeUrl, 'https://example.test');
    assert.equal(home.pathname, '/02-start-a-test.html');
    assert.equal(home.searchParams.get('demoRole'), 'routeManager');
    assert.equal(home.searchParams.get('siteId'), 'site-a');
    assert.equal(home.searchParams.get('location'), 'Demo Site');
  }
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
  assert.equal(routes[0].recorded, false);
  assert.equal(form.state.formOpen, false);
  const url = new URL(h.navigations[0], 'https://example.test/');
  assert.equal(url.pathname, '/22-record-route.html');
  assert.equal(url.searchParams.get('routeName'), 'Demo & Route');
  assert.equal(url.searchParams.get('routeTestTypes'), 'Motorcycle');
  assert.equal(url.searchParams.get('siteId'), 'site-a');
  assert.equal(url.searchParams.get('location'), 'Demo Site');
  assert.equal(form.renderVals().routes.find((route) => route.name === 'Demo & Route').recordUrl, h.navigations[0]);
});

test('finished recordings become recorded only on return to the inactive route list', () => {
  for (const sample of [false, true]) {
    const h = screenHarness('?siteId=west-phoenix&location=West+Phoenix+MVD');
    const form = h.component('21-route-management.html');
    let routeName;
    if (sample) {
      routeName = 'Secondary, 51st and Indian School';
      h.window.location.search = '?routeName=' + encodeURIComponent(routeName) + '&routeTestTypes=Non-commercial';
    } else {
      routeName = 'Demo route';
      form.state = { name: routeName, selectedTypes: ['Non-commercial'], formOpen: true };
      form.saveRoute({ preventDefault() {} });
      h.window.location.search = new URL(h.navigations[0], 'https://example.test').search;
    }

    h.loadRecordingModel();
    const list = h.component('21-route-management.html');
    list.loadRoutes();
    let routes = list.renderVals().routes;
    assert.equal(routes.find((route) => route.name === 'Primary, 51st and Indian School').canRecord, false);
    assert.equal(routes.find((route) => route.name === 'Practice route').recorded, true);
    assert.equal(routes.find((route) => route.name === 'Practice route').canRecord, false);
    assert.equal(routes.find((route) => route.name === routeName).recorded, false);
    assert.equal(routes.find((route) => route.name === routeName).canRecord, true);

    const recording = h.component('22-record-route.html');
    recording.gpsAvailable = true;
    recording.loadRecording();
    assert.equal(recording.renderVals().routeStatus, 'Inactive');
    recording.start();
    recording.advance();
    list.loadRoutes();
    assert.equal(list.renderVals().routes.find((route) => route.name === routeName).canRecord, true);
    recording.end();
    assert.equal(recording.renderVals().review, true);
    assert.equal(recording.renderVals().routeStatus, 'Inactive');
    assert.equal(h.window.DTIRouteRecording.load().status, 'complete');
    recording.back();
    assert.match(h.navigations.at(-1), /^21-route-management\.html/);

    list.loadRoutes();
    assert.equal(list.renderVals().loadFailed, false);
    routes = list.renderVals().routes;
    assert.equal(routes.find((route) => route.name === routeName).status, 'Inactive');
    assert.equal(routes.find((route) => route.name === routeName).recorded, true);
    assert.equal(routes.find((route) => route.name === routeName).canRecord, false);
    assert.equal(routes.find((route) => route.name === 'Primary, 51st and Indian School').status, 'Active');
    if (!sample) {
      const saved = JSON.parse(h.storage.get('dtiCreatedRoutes:west-phoenix'))[0];
      assert.equal(saved.status, 'Inactive');
      assert.equal(saved.recorded, true);
    }
    const reloaded = h.component('21-route-management.html');
    reloaded.loadRoutes();
    assert.equal(reloaded.renderVals().routes.find((route) => route.name === routeName).canRecord, false);
  }
});

test('legacy saved routes gain a recorded flag and storage errors are reported', () => {
  const h = screenHarness();
  h.storage.set('dtiCreatedRoutes:site-a', JSON.stringify([{ name: 'Legacy route', testTypes: ['Motorcycle'], status: 'Inactive' }]));
  h.loadRecordingModel();
  const list = h.component('21-route-management.html');
  h.failWrites(true);
  list.loadRoutes();
  assert.equal(list.renderVals().loadFailed, true);
  h.failWrites(false);
  list.loadRoutes();
  assert.equal(list.renderVals().loadFailed, false);
  assert.equal(list.renderVals().routes.find((route) => route.name === 'Legacy route').canRecord, true);
  assert.equal(JSON.parse(h.storage.get('dtiCreatedRoutes:site-a'))[0].recorded, false);
});

test('cancel discards recording, retains route details and permits recording again', () => {
  const h = screenHarness('?siteId=site-a&routeName=Demo&routeTestTypes=Motorcycle');
  const routesKey = 'dtiCreatedRoutes:site-a';
  h.storage.set(routesKey, JSON.stringify([
    { name: 'Demo', testTypes: ['Motorcycle'], status: 'Inactive', recorded: true },
    { name: 'Other', testTypes: ['Motorcycle'], status: 'Inactive', recorded: true }
  ]));
  h.loadRecordingModel();
  const screen = h.component('22-record-route.html');
  screen.gpsAvailable = true;
  screen.loadRecording();
  screen.start();
  screen.end();
  screen.openDiscard('cancel');
  assert.equal(screen.renderVals().discardTitle, 'Discard Route Recording?');
  assert.equal(screen.renderVals().discardMessage, 'Are you sure you want to exit? Any route details recorded during this session will be discarded. You can start a new recording later.');
  screen.stay();
  assert.equal(screen.renderVals().review, true);
  assert.equal(h.window.DTIRouteRecording.load().status, 'complete');
  screen.openDiscard('cancel');
  screen.discardRecording();
  assert.equal(h.window.DTIRouteRecording.load(), null);
  const routes = JSON.parse(h.storage.get(routesKey));
  assert.deepEqual(routes[0], { name: 'Demo', testTypes: ['Motorcycle'], status: 'Inactive', recorded: false });
  assert.equal(routes[1].recorded, true);
  assert.match(h.navigations.at(-1), /^21-route-management\.html/);
  const list = h.component('21-route-management.html');
  list.loadRoutes();
  assert.equal(list.renderVals().routes.find((route) => route.name === 'Demo').canRecord, true);
});

test('start over discards points and returns to a fresh recording, including during tracking', () => {
  const h = screenHarness('?siteId=site-a&routeName=Demo&routeTestTypes=Motorcycle');
  h.loadRecordingModel();
  const screen = h.component('22-record-route.html');
  screen.gpsAvailable = true;
  screen.loadRecording();
  screen.start();
  screen.advance();
  screen.openDiscard('restart');
  assert.equal(screen.renderVals().discardTitle, 'Record Route Again?');
  assert.equal(screen.renderVals().discardMessage, "Starting over will discard all route details from your current recording. You'll return to the Record route screen to begin again.");
  screen.discardRecording();
  assert.equal(h.window.DTIRouteRecording.load(), null);
  assert.equal(screen.active, false);
  assert.equal(screen.renderVals().pointCount, 0);
  assert.equal(screen.renderVals().startLabel, 'Start recording');
  assert.equal(h.navigations.length, 0);
  screen.start();
  assert.equal(screen.renderVals().pointCount, 1);
});

test('discard failures keep the user and recording in place with an error', () => {
  const h = screenHarness('?siteId=site-a&routeName=Demo&routeTestTypes=Motorcycle');
  h.loadRecordingModel();
  const screen = h.component('22-record-route.html');
  screen.gpsAvailable = true;
  screen.loadRecording();
  screen.start();
  screen.end();
  screen.openDiscard('cancel');
  h.failWrites(true);
  screen.discardRecording();
  assert.match(screen.renderVals().discardError, /Unable to discard/);
  assert.equal(screen.renderVals().review, true);
  assert.equal(h.window.DTIRouteRecording.load().status, 'complete');
  assert.equal(h.navigations.length, 0);
});
