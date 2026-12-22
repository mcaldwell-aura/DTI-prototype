const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const vm = require('node:vm');

function harness(search = '?testId=rubric-test', storage = new Map()) {
  let now = Date.UTC(2026, 10, 16, 21, 30);
  let failWrites = false;
  let queueTimeouts = false;
  const timeouts = [];
  class Clock extends Date { static now() { return now; } }
  class Logic {
    constructor(props = {}) { this.props = props; this.state = {}; }
    setState(patch) { this.state = { ...this.state, ...patch }; }
  }
  const navigations = [];
  const window = {
    location: { search, assign: (url) => navigations.push(url) },
    DTIConnection: { connected: () => true },
    crypto: { randomUUID },
    setTimeout: (callback) => {
      if (queueTimeouts) timeouts.push(callback);
      else callback();
      return callback;
    },
    clearTimeout: (callback) => {
      const index = timeouts.indexOf(callback);
      if (index >= 0) timeouts.splice(index, 1);
    },
    sessionStorage: {
      get length() { return storage.size; },
      key: (index) => Array.from(storage.keys())[index] ?? null,
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (failWrites) throw new Error('Mock storage write failure');
        storage.set(key, value);
      },
      removeItem: (key) => {
        if (failWrites) throw new Error('Mock storage removal failure');
        storage.delete(key);
      }
    }
  };
  const context = vm.createContext({ window, URLSearchParams, Date: Clock, DCLogic: Logic });
  for (const file of ['route-session.js', 'road-test-session.js', 'customer-lookup.js', 'test-actions.js', 'motion-alert.js', 'pre-test-checks.js']) {
    vm.runInContext(readFileSync(join(__dirname, file), 'utf8'), context);
  }
  const preTestHtml = readFileSync(join(__dirname, '..', '05-pre-test-checks.html'), 'utf8');
  vm.runInContext(preTestHtml.match(/<script id="device-readiness-data">([\s\S]*?)<\/script>/)[1], context);
  const component = (file) => {
    const html = readFileSync(join(__dirname, '..', file), 'utf8');
    const code = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
    const Component = vm.runInContext('(function () {' + code + '; return Component; })()', context);
    return new Component();
  };
  return {
    model: window.DTIRoadTest, session: window.DTIRouteSession, storage, navigations, component, window,
    advance: (ms) => { now += ms; },
    failWrites: (value) => { failWrites = value; },
    queueTimeouts: () => { queueTimeouts = true; },
    runTimeout: () => { const callback = timeouts.shift(); assert.ok(callback, 'Expected a scheduled submission step'); callback(); },
    pendingTimeouts: () => timeouts.length
  };
}

function select(component, id) {
  const view = component.renderVals();
  const element = view.groups.flatMap((group) => group.items).find((item) => item.label === id);
  assert.ok(element, 'Rubric element must be selectable: ' + id);
  element.pick();
}

function saveCreationTime(h, createdAt = h.model.create().startedAt) {
  h.storage.set(h.session.instanceKey, JSON.stringify({ createdAt }));
}

test('route maps can hide numbered points without hiding the route or location', () => {
  class Logic { constructor(props) { this.props = props; } }
  const html = readFileSync(join(__dirname, '..', 'RouteMap.dc.html'), 'utf8');
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const MapComponent = vm.runInNewContext('(function () {' + script + '; return Component; })()', { DCLogic: Logic });
  const visible = new MapComponent({ active: 4, showDeviceLocation: true }).renderVals();
  const hidden = new MapComponent({ active: 4, showDeviceLocation: true, showPins: false }).renderVals();
  assert.ok(visible.pins.length > 0);
  assert.equal(visible.showPointLegend, true);
  assert.equal(visible.showCallout, true);
  assert.equal(hidden.pins.length, 0);
  assert.equal(hidden.showPointLegend, false);
  assert.equal(hidden.showCallout, false);
  assert.equal(hidden.routePath, visible.routePath);
  assert.equal(hidden.showVehicleDot, true);
  assert.doesNotMatch(hidden.mapLabel, /evaluation points/);
  assert.equal(visible.showMapControls, true);
  assert.equal(new MapComponent({ active: 4, showControls: false }).renderVals().showMapControls, false);
});

test('test summary uses creation through end, including cancellation, without inventing missing times', () => {
  const h = harness();
  const createdAt = h.model.create().startedAt;
  saveCreationTime(h, createdAt);
  h.session.save('west-loop-a');
  h.advance(120000);
  const road = h.model.write(h.model.create());
  h.advance(30000);
  h.model.write({ ...road, reviewAt: road.startedAt + 30000 });
  let view = h.component('08-review-and-submit.html').renderVals();
  assert.equal(view.startTime, h.model.formatTime(createdAt));
  assert.equal(view.endTime, '-');
  assert.equal(view.duration, '-');
  assert.equal(view.hasSummaryRoute, true);
  assert.equal(view.summaryRoute, 'West Loop A');
  h.advance(30000);
  h.model.write(h.model.end(h.model.read()));
  view = h.component('08-review-and-submit.html').renderVals();
  assert.equal(view.endTime, h.model.formatTime(road.startedAt + 60000));
  assert.equal(view.duration, '03:00');
  h.window.DTITestActions.cancelTest('Customer request');
  view = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(view.startTime, h.model.formatTime(createdAt));
  assert.equal(view.duration, '03:00');
  assert.ok(!view.hasSummaryRoute);
  h.storage.delete(h.session.instanceKey);
  view = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(view.startTime, '-');
  assert.equal(view.duration, '-');
});

test('every rubric element saves its weight and separate, shared-batch evidence; repeat occurrences remain separate', () => {
  const h = harness();
  const model = h.model;
  assert.deepEqual(Array.from(model.rubric, (group) => group.name), [
    'Severe - 10 points each',
    'Moderate - 4 points each',
    'Minor - 2 points each'
  ]);
  let record = model.write(model.create());
  h.advance(1000);
  const lines = model.makeLines(record, model.elements, '');
  record = model.write({ ...record, saved: lines });
  assert.deepEqual(Array.from(lines, (line) => line.points), [10, 10, 10, 10, 10, 10, 4, 4, 4, 4, 4, 4, 4, 4, 2, 2, 2, 2, 2, 2, 2]);
  assert.equal(record.totalErrorPoints, 106);
  assert.equal(new Set(lines.map((line) => line.id)).size, 21);
  assert.equal(new Set(lines.map((line) => line.batchId)).size, 1);
  assert.equal(new Set(lines.map((line) => line.savedAt)).size, 1);
  assert.equal(new Set(lines.map((line) => JSON.stringify(line.location))).size, 1);
  assert.ok(lines.every((line) => line.testKey === record.testKey && line.location.simulated && line.note === ''));
  h.advance(2000);
  const repeated = model.makeLines(record, [model.elements.find((element) => element.id === 'brakes')], 'Second observation');
  record = model.write({ ...record, saved: record.saved.concat(repeated) });
  assert.equal(record.saved.length, 22);
  assert.equal(record.totalErrorPoints, 110);
  assert.notEqual(repeated[0].id, lines[0].id);
  assert.notEqual(repeated[0].savedAt, lines[0].savedAt);
  assert.notEqual(repeated[0].batchId, lines[0].batchId);
  assert.equal(model.read().saved.length, 22);
  assert.equal(harness('?testId=another-test', h.storage).model.read(), null);
});

test('notes edit only the chosen occurrence and preserve evidence timestamps, points, and other notes', () => {
  const h = harness();
  const component = h.component('07-road-test.html');
  select(component, 'Improper use of brakes');
  select(component, 'Operation of motor vehicle');
  let view = component.renderVals();
  view.changeNote({ currentTarget: { value: 'Shared initial note' } });
  component.renderVals().save();
  const before = h.model.read();
  view = component.renderVals();
  view.saved[0].editNote();
  view = component.renderVals();
  view.changeEditingNote({ currentTarget: { value: 'Specific note' } });
  component.renderVals().saveEditedNote();
  let after = h.model.read();
  assert.equal(after.saved.filter((line) => line.note === 'Specific note').length, 1);
  assert.equal(after.saved.filter((line) => line.note === 'Shared initial note').length, 1);
  assert.deepEqual(after.saved.map((line) => line.savedAt), before.saved.map((line) => line.savedAt));
  assert.equal(after.totalErrorPoints, 6);
  component.renderVals().saved[0].editNote();
  component.renderVals().changeEditingNote({ currentTarget: { value: '' } });
  component.renderVals().saveEditedNote();
  after = h.model.read();
  assert.equal(after.saved.filter((line) => line.note === '').length, 1);
  view = component.renderVals();
  assert.equal('totalErrorPoints' in view, false);
  assert.equal('safetyPoints' in view, false);
  assert.equal('savedSafetyPoints' in view, false);
});

test('Road Test opens on Basic Safety and exposes the three ordered sections with severity groups', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  const view = c.renderVals();
  assert.equal(view.isSafety, true);
  assert.equal(view.isRecord, false);
  assert.equal(view.isList, false);
  assert.deepEqual(Array.from(view.groups, (group) => group.name), [
    'Severe - 10 points each',
    'Moderate - 4 points each',
    'Minor - 2 points each'
  ]);
  view.showRecord();
  assert.equal(c.renderVals().isRecord, true);
  c.renderVals().showList();
  assert.equal(c.renderVals().isList, true);
  c.renderVals().showSafety();
  assert.equal(c.renderVals().isSafety, true);
});

test('Basic Safety records optional errors once each, with no pass/fail answers required', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  let view = c.renderVals();
  assert.ok(view.cannotSaveSafety);
  view.safetyItems[0].pick();
  c.renderVals().safetyItems[2].pick();
  c.renderVals().changeSafetyNote({ currentTarget: { value: 'Shared note' } });
  c.renderVals().saveSafety();
  let record = h.model.read();
  assert.equal(record.saved.length, 2);
  assert.equal(record.totalErrorPoints, 2);
  assert.ok(record.saved.every((line) => line.source === 'safety' && line.points === 1 && line.note === 'Shared note'));
  view = c.renderVals();
  assert.equal(view.safetyItems[0].recorded, true);
  assert.equal(view.safetyItems[1].recorded, false);
  assert.ok(view.cannotSaveSafety);
  view.safetyItems[0].pick();
  view = c.renderVals();
  assert.equal(view.safetyItems[0].selected, false);
  assert.ok(view.cannotSaveSafety);
  h.advance(3000);
  view.safetyItems[1].pick();
  c.renderVals().saveSafety();
  record = h.model.read();
  assert.equal(record.saved.length, 3);
  assert.equal(new Set(record.saved.map((line) => line.elementId)).size, 3);
  assert.equal(record.saved[2].note, '');
});

test('saving feedback is cleared when leaving the Basic Safety tab', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  c.renderVals().safetyItems[0].pick();
  c.renderVals().saveSafety();
  assert.equal(c.renderVals().toast, '1 error saved');
  c.renderVals().showRecord();
  assert.equal(c.renderVals().showToast, false);
  c.renderVals().showSafety();
  assert.equal(c.renderVals().showToast, false);
  assert.equal(h.model.read().saved.length, 1);
});

function answerPreTest(c, failIndex = -1) {
  c.renderVals().documents.forEach((document) => document.checked || document.toggle());
  for (const sectionIndex of [1, 2]) {
    c.renderVals().sections[sectionIndex].select();
    const count = c.renderVals().items.length;
    for (let index = 0; index < count; index++) {
      const item = c.renderVals().items[index];
      (sectionIndex === 2 && index === failIndex ? item.fail : item.pass)();
    }
  }
}

test('Continue to Route enables once every item is answered, goes straight to Route when all pass, and back saves answers', () => {
  const h = harness();
  let c = h.component('05-pre-test-checks.html');
  assert.equal(c.renderVals().cannotContinue, true);
  c.renderVals().documents.forEach((document) => document.toggle());
  c.renderVals().sections[1].select();
  c.renderVals().items[0].fail();
  c.renderVals().goBack();
  assert.match(h.navigations.pop(), /^04-session-information\.html/);
  c = h.component('05-pre-test-checks.html');
  c.renderVals().sections[1].select();
  assert.equal(c.renderVals().items[0].failed, true);
  assert.equal(c.renderVals().documents.every((document) => document.checked), true);
  answerPreTest(c);
  assert.equal(c.renderVals().cannotContinue, false);
  c.renderVals().continueToRoute();
  assert.equal(c.renderVals().showRequirementsDialog, false);
  assert.match(h.navigations.pop(), /^06-select-route\.html/);
});

test('pre-test readiness blocks continuation while offline and resumes when the network returns', () => {
  const h = harness();
  const checks = h.component('05-pre-test-checks.html');
  answerPreTest(checks);
  const readyView = checks.renderVals();
  assert.equal(readyView.cannotContinue, false);
  h.window.DTIConnection.connected = () => false;
  assert.equal(checks.renderVals().cannotContinue, true);
  readyView.continueToRoute();
  assert.equal(h.navigations.length, 0);
  h.window.DTIConnection.connected = () => true;
  assert.equal(checks.renderVals().cannotContinue, false);
  checks.renderVals().continueToRoute();
  assert.match(h.navigations.pop(), /^06-select-route\.html/);
});

test('pre-test readiness blocks a disconnected camera', () => {
  const h = harness('?testId=no-camera&cameraConnected=false');
  const checks = h.component('05-pre-test-checks.html');
  answerPreTest(checks);
  assert.equal(checks.renderVals().cannotContinue, true);
  checks.renderVals().continueToRoute();
  assert.equal(h.navigations.length, 0);
});

function headerHarness(protocol = 'https:') {
  const navigator = { onLine: true };
  const handlers = {};
  const requests = [];
  let now = 0;
  let interval;
  const window = {
    location: { search: '?firstName=Jordan&middleName=avery&lastName=Reyes&suffix=Jr.&testType=commercial', protocol, hostname: 'example.test', href: 'https://example.test/07-road-test.html' },
    innerWidth: 1280, innerHeight: 800,
    addEventListener: (event, callback) => { handlers[event] = callback; },
    dispatchEvent() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: (callback, ms) => { interval = { callback, ms }; }
  };
  const makeHost = (dataset, source = false) => ({
    dataset, firstChild: null, html: '', closest: () => source,
    contains: () => false,
    set innerHTML(value) { this.html = value; this.firstChild = {}; },
    get innerHTML() { return this.html; }
  });
  const road = makeHost({ variant: 'live', customer: 'Jordan A. Reyes', routeName: 'Demo & Loop', startTime: '01:05 PM' });
  const result = makeHost({ customer: 'Jordan A. Reyes Jr.', result: 'Canceled', routeName: 'Hidden route', startTime: '01:05 PM' });
  const template = makeHost({}, true);
  const document = { body: {}, documentElement: { style: { setProperty() {} } }, addEventListener() {}, querySelectorAll: () => [road, result, template] };
  let update;
  class MutationObserver {
    constructor(callback) { update = callback; }
    observe() {}
  }
  const fetch = (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }));
  const context = vm.createContext({ window, document, navigator, MutationObserver, URLSearchParams, URL, AbortController, Event, fetch, performance: { now: () => now } });
  vm.runInContext(readFileSync(join(__dirname, 'test-header.js'), 'utf8'), context);
  return { window, navigator, handlers, requests, road, result, template, update, interval, advance: (ms) => { now += ms; } };
}

const settleHeader = () => new Promise((resolve) => setImmediate(resolve));

test('shared header formats customer details and contextual fields', async () => {
  const { road, result, template, update, requests } = headerHarness();
  assert.match(road.html, /Jordan A\. Reyes Jr\./);
  assert.match(road.html, /Commercial road test/);
  assert.match(road.html, /test-header is-live/);
  assert.match(road.html, /Demo &amp; Loop/);
  assert.match(road.html, /01:05 PM/);
  assert.match(result.html, /is-fail">Canceled/);
  assert.match(result.html, /test-header-name">Jordan A\. Reyes Jr\.<\/div><span class="test-header-result is-fail">Canceled<\/span><\/div><div class="test-header-type">/);
  assert.doesNotMatch(result.html, /Jr\. Jr\./);
  assert.doesNotMatch(result.html, /Hidden route|01:05 PM/);
  result.dataset.result = 'Pass';
  update();
  assert.match(result.html, /test-header-name">Jordan A\. Reyes Jr\.<\/div><span class="test-header-result is-pass">Pass<\/span>/);
  assert.equal(template.html, '', 'Unrendered runtime templates must not be modified');
  requests[0].resolve({ ok: true });
  await settleHeader();
});

test('connection checks classify latency, failures, and browser offline transitions', async () => {
  const { navigator, handlers, road, requests, window, interval, advance } = headerHarness();
  assert.equal(interval.ms, 30000);
  assert.equal(window.DTIConnection.connected(), false);
  assert.match(road.html, /is-checking/);
  assert.equal(requests[0].url.href, 'https://example.test/shared/test-header.js');
  assert.equal(requests[0].options.cache, 'no-store');
  requests[0].resolve({ ok: true });
  await settleHeader();
  assert.match(road.html, /is-good/);
  assert.equal(window.DTIConnection.connected(), true);
  interval.callback();
  advance(1000);
  requests[1].resolve({ ok: true });
  await settleHeader();
  assert.match(road.html, /is-fair/);
  assert.equal(window.DTIConnection.connected(), true);
  interval.callback();
  requests[2].resolve({ ok: false, status: 503 });
  await settleHeader();
  assert.match(road.html, /is-poor/);
  assert.match(road.html, /Tablet not connected\. Test data will save locally until connection is established\./);
  assert.equal(window.DTIConnection.connected(), false);
  interval.callback();
  navigator.onLine = false;
  handlers.offline();
  requests[3].resolve({ ok: true });
  await settleHeader();
  assert.match(road.html, /is-poor/, 'A stale successful response must not override offline status');
  navigator.onLine = true;
  handlers.online();
  requests[4].resolve({ ok: true });
  await settleHeader();
  assert.doesNotMatch(road.html, /Tablet not connected/);
  assert.match(road.html, /is-good/);
  interval.callback();
  requests[5].reject(new Error('Network request failed'));
  await settleHeader();
  assert.match(road.html, /is-poor/);
  assert.equal(window.DTIConnection.connected(), false);
});

test('local files report no server connection instead of inventing a successful ping', () => {
  const { road, requests, window } = headerHarness('file:');
  assert.equal(requests.length, 0);
  assert.equal(window.DTIConnection.connected(), false);
  assert.match(road.html, /is-poor/);
});

test('route requires an eligible selection and saves changes when going back', () => {
  const h = harness();
  let route = h.component('06-select-route.html');
  assert.equal(route.renderVals().cannotContinue, true);
  route.renderVals().verifyCamera();
  assert.equal(h.navigations.length, 0);
  route.renderVals().routes[0].select();
  route.renderVals().goBack();
  assert.match(h.navigations.pop(), /^05-pre-test-checks\.html/);
  route = h.component('06-select-route.html');
  assert.equal(route.renderVals().selectedName, 'West Loop A');
  route.renderVals().routes[1].select();
  h.failWrites(true);
  route.renderVals().goBack();
  assert.equal(h.navigations.length, 0);
  assert.equal(route.renderVals().showError, true);
  h.failWrites(false);
  route.renderVals().goBack();
  assert.equal(h.session.load().routeId, 'west-loop-b');
  assert.equal(h.component('06-select-route.html').renderVals().selectedName, 'West Loop B');
});

test('each selectable location can select and save a demo route for camera verification', () => {
  const locations = readFileSync(join(__dirname, '..', '01c-select-location.html'), 'utf8');
  const sites = Array.from(locations.matchAll(/<option value="([^"]+)" data-site-id="([^"]+)">/g));
  assert.ok(sites.length > 0);
  for (const [, location, siteId] of sites) {
    const h = harness('?' + new URLSearchParams({ testId: 'site-route', testType: 'nc', siteId, location }));
    const route = h.component('06-select-route.html');
    let view = route.renderVals();
    assert.equal(view.noRoutes, false, location);
    assert.ok(view.routes.length >= 2, location);
    const selected = view.routes[1];
    selected.select();
    view = route.renderVals();
    assert.equal(view.cannotContinue, false, location);
    view.verifyCamera();
    assert.equal(h.session.load().routeId, selected.id, location);
    assert.match(h.navigations.pop(), /^06-camera-verification\.html\?/, location);
    assert.equal(h.component('06-select-route.html').renderVals().selectedName, selected.name, location);
  }
});

test('demo entries select an eligible route at the chosen location', () => {
  const h = harness('?testId=DEMO-road&demoStart=road&siteId=chandler&location=Chandler&testType=nc');
  assert.equal(h.session.load().routeId, 'chandler-sample-primary');
});

test('a disconnected camera does not bypass camera verification after route selection', () => {
  const h = harness('?testId=no-camera&cameraConnected=false');
  const route = h.component('06-select-route.html');
  route.renderVals().routes[0].select();
  route.renderVals().verifyCamera();
  assert.match(h.navigations.pop(), /^06-camera-verification\.html\?/);
  assert.equal(h.component('07-road-test.html').renderVals().showCameraWarning, true);
  assert.equal(harness('?testId=connected-camera').component('07-road-test.html').renderVals().showCameraWarning, false);
});

test('customer verification saves incomplete and changed fields on back without crossing test instances', () => {
  const h = harness('?testId=verify-test&firstName=Jordan&lastName=Reyes');
  let customer = h.component('04-verify-customer.html');
  customer.renderVals().toggleVerification();
  h.failWrites(true);
  customer.renderVals().goBack();
  assert.equal(h.navigations.length, 0);
  assert.equal(customer.renderVals().showSaveError, true);
  h.failWrites(false);
  customer.renderVals().goBack();
  assert.match(h.navigations.pop(), /^03-start-walk-in-test\.html\?.*returnToTest=1/);
  customer = h.component('04-verify-customer.html');
  assert.equal(customer.renderVals().verified, true);
  assert.equal(customer.renderVals().cannotContinue, true);
  customer.renderVals().toggleVerification();
  customer.renderVals().takePicture();
  customer.renderVals().goBack();
  customer = h.component('04-verify-customer.html');
  assert.equal(customer.renderVals().verified, false);
  assert.equal(customer.renderVals().hasPhoto, true);
  const other = harness('?testId=other-test&firstName=Jordan&lastName=Reyes', h.storage);
  assert.equal(other.component('04-verify-customer.html').renderVals().hasPhoto, false);
});

test('pausing Pre-test Checks saves incomplete checks and document selections for the return visit', () => {
  const h = harness();
  const checks = h.component('05-pre-test-checks.html');
  checks.renderVals().documents[0].toggle();
  checks.renderVals().sections[1].select();
  checks.renderVals().items[0].pass();
  checks.renderVals();
  assert.equal(h.window.DTITestActions.pauseTest('Taking a break'), null);
  const reopened = h.component('05-pre-test-checks.html');
  assert.equal(reopened.renderVals().documents[0].checked, true);
  assert.equal(reopened.renderVals().documents[1].checked, false);
  reopened.renderVals().sections[1].select();
  assert.equal(reopened.renderVals().items[0].passed, true);
  assert.equal(reopened.renderVals().cannotContinue, true);
});

test('Continue to Route with a failed item shows the requirements modal; close keeps the test, Cancel Test marks it Canceled', () => {
  const h = harness();
  const c = h.component('05-pre-test-checks.html');
  answerPreTest(c, 3);
  assert.equal(c.renderVals().cannotContinue, false);
  c.renderVals().continueToRoute();
  assert.equal(c.renderVals().showRequirementsDialog, true);
  c.renderVals().closeDialog();
  assert.equal(c.renderVals().showRequirementsDialog, false);
  assert.equal(h.navigations.length, 0);
  assert.equal([...h.storage.keys()].some((key) => key.startsWith('dtiTestStatus:')), false);
  h.session.save('west-loop-a');
  c.renderVals().continueToRoute();
  c.renderVals().cancelTest();
  const statusKey = [...h.storage.keys()].find((key) => key.startsWith('dtiTestStatus:'));
  assert.equal(JSON.parse(h.storage.get(statusKey)).status, 'Canceled');
  assert.equal(h.session.load(), null);
  assert.deepEqual(h.navigations, ['08-review-and-submit.html?testId=rubric-test&result=1']);
  assert.equal(JSON.parse(h.storage.get(statusKey)).checks.status.horn, 'fail');
});

test('Cancel requires a description, saves the checks and opens the canceled result', () => {
  const h = harness();
  const c = h.component('05-pre-test-checks.html');
  c.renderVals().sections[1].select();
  c.renderVals().items[0].fail();
  h.session.save('west-loop-a');
  const cancel = h.window.DTITestActions;
  assert.equal(cancel.cancelTest('   '), 'Description required.');
  assert.equal(h.storage.has(cancel.statusKey), false, 'Nothing is saved without a description');
  assert.equal(h.navigations.length, 0);
  c.renderVals();
  assert.equal(cancel.cancelTest('  Customer felt unwell.  '), null);
  const saved = JSON.parse(h.storage.get(cancel.statusKey));
  assert.equal(saved.status, 'Canceled');
  assert.equal(saved.cancelScreen, 'Pre-test Checks');
  assert.equal(saved.cancelReason, 'Customer felt unwell.');
  assert.equal(saved.savedFields.status['understanding-stop'], 'fail');
  assert.equal(h.session.load(), null);
  assert.deepEqual(h.navigations, ['08-review-and-submit.html?testId=rubric-test&result=1']);
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.outcome, 'CANCELED');
  assert.equal(result.cancelReason, 'Customer felt unwell.');
  assert.equal(result.checkSections[1].items[0].value, 'Fail');
  assert.equal(result.checkSections[1].items[1].value, 'Not checked');
  assert.equal(result.checkSections[0].items[0].value, 'False');
  assert.match(result.checkSections[0].items[0].valueClass, /is-fail/);
  assert.equal(result.errorCount, '-');
  assert.equal(result.hasRoadResult, undefined);
  assert.equal(cancel.cancelTest('x'.repeat(2500)), null);
  assert.equal(JSON.parse(h.storage.get(cancel.statusKey)).cancelReason.length, 2000);
});

test('Pause requires a description, saves the screen, reason, and completed fields as Paused, keeps working data, and goes home', () => {
  const h = harness();
  const c = h.component('06-select-route.html');
  c.renderVals().routes[1].select();
  h.session.save('west-loop-a');
  const actions = h.window.DTITestActions;
  assert.equal(actions.pauseTest(''), 'Description required.');
  assert.equal(h.storage.has(actions.statusKey), false);
  c.renderVals();
  assert.equal(actions.pauseTest('Customer needs to move their car.'), null);
  const saved = JSON.parse(h.storage.get(actions.statusKey));
  assert.equal(saved.status, 'Paused');
  assert.equal(saved.pauseScreen, 'Route');
  assert.equal(saved.pausedReason, 'Customer needs to move their car.');
  assert.equal(saved.savedFields.routeId, 'west-loop-b');
  assert.equal(h.session.load().routeId, 'west-loop-b', 'Pausing saves the current selection for resuming');
  assert.equal(h.component('06-select-route.html').renderVals().selectedName, 'West Loop B');
  assert.deepEqual(h.navigations, ['02-start-a-test.html?paused=examiner']);
});

test('motion alert fires only above the speed threshold and before the road test timer starts', () => {
  const h = harness();
  const motion = h.window.DTIMotionAlert;
  assert.equal(motion.shouldAlert(motion.thresholdMph), false);
  assert.equal(motion.shouldAlert(motion.thresholdMph + 1), true, 'No road test record means no start time');
  h.model.write(h.model.create(false));
  assert.equal(motion.shouldAlert(motion.thresholdMph + 1), true, 'A record with a blank start time still alerts');
  h.model.write(h.model.create(true));
  assert.equal(motion.shouldAlert(motion.thresholdMph + 1), false, 'No alert once the road test has started');
});

test('automatic failure supports multiple reasons, cancellation, retry, and continued testing', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  c.renderVals().openFail();
  let view = c.renderVals();
  assert.deepEqual(Array.from(view.failReasons, (reason) => reason.label), ['Major violation', 'Dangerous action', 'Vehicle accident', 'Mechanical failure']);
  assert.equal(view.cannotSaveFailure, true);
  view.failReasons[0].pick();
  assert.equal(c.renderVals().cannotSaveFailure, false);
  c.renderVals().failReasons[1].pick();
  c.renderVals().failReasons[0].pick();
  assert.equal(c.renderVals().cannotSaveFailure, false);
  c.renderVals().failReasons[1].pick();
  assert.equal(c.renderVals().cannotSaveFailure, true);
  c.renderVals().failReasons[0].pick();
  c.renderVals().closeModal();
  assert.equal(h.model.read().events.length, 0);
  c.renderVals().openFail();
  assert.equal(c.renderVals().cannotSaveFailure, true);
  c.renderVals().failReasons[0].pick();
  c.renderVals().failReasons[2].pick();
  h.failWrites(true);
  c.renderVals().saveFailure();
  assert.equal(c.renderVals().showFail, true);
  assert.equal(c.renderVals().showSaveError, true);
  assert.equal(h.model.read().events.length, 0);
  h.failWrites(false);
  c.renderVals().saveFailure();
  const record = h.model.read();
  assert.equal(c.renderVals().showFail, false);
  assert.equal(record.endedAt, null);
  assert.equal(record.events.length, 1);
  assert.deepEqual(Array.from(record.events[0].reasons), ['Major Violation', 'Vehicle Accident']);
  assert.equal(h.model.reviewData(record).rows[0].label, 'Major violation, vehicle accident');
  assert.equal(record.result.outcome, 'fail');
  assert.equal(h.navigations.length, 0);
  assert.throws(() => h.model.recordFailure(record, []), /Select one or more/);
  assert.throws(() => h.model.recordFailure(record, ['Invalid']), /Select one or more/);
  assert.throws(() => h.model.recordFailure(record, ['Major Violation', 'Major Violation']), /Select one or more/);
  select(c, h.model.elements.find((element) => element.id === 'brakes').label);
  c.renderVals().save();
  assert.equal(h.model.read().saved.length, 1);
  assert.equal(h.model.read().result.outcome, 'fail');
  c.renderVals().reviewTest();
  h.component('08-review-and-submit.html').renderVals().submitTest();
  const submitted = h.model.read();
  assert.equal(submitted.submission.outcome, 'fail');
  assert.deepEqual(Array.from(submitted.submission.payload.events[0].reasons), ['Major Violation', 'Vehicle Accident']);
  assert.throws(() => h.model.recordFailure(submitted, ['Major Violation']), /not active/);
});

test('two full-stop errors alone record one automatic failure on Road Test', () => {
  const h = harness();
  const road = h.component('07-road-test.html');
  const label = h.model.elements[0].label;
  for (let i = 0; i < 2; i++) {
    select(road, label);
    road.renderVals().save();
    h.advance(1000);
  }
  const record = h.model.read();
  assert.equal(record.events.length, 1);
  assert.equal(record.events[0].reason, h.model.stopFailureReason);
  assert.equal(record.result.outcome, 'fail');
  assert.equal(record.endedAt, null);
  assert.equal(road.renderVals().showFail, false);
  assert.equal(road.renderVals().hasAutomaticFailure, true);
});

test('an earlier active test with two full-stop errors is reconciled on reload', () => {
  const h = harness();
  const record = h.model.create();
  const first = h.model.makeLines(record, [h.model.elements[0]], '')[0];
  h.advance(1000);
  const second = h.model.makeLines(record, [h.model.elements[0]], '')[0];
  h.storage.set(record.testKey, JSON.stringify({ ...record, saved: [first, second] }));
  const restored = h.model.read();
  assert.equal(restored.events[0].reason, h.model.stopFailureReason);
  assert.equal(restored.events[0].occurredAt, second.savedAt);
  assert.equal(restored.result.outcome, 'fail');
  assert.equal(restored.endedAt, null);
  assert.equal(h.model.read().events[0].id, restored.events[0].id);
});

test('the second full-stop error automatically records a failure without ending the test', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  const label = h.model.elements.find((element) => element.id === 'full-stop').label;
  c.renderVals().openFail();
  c.renderVals().failReasons[0].pick();
  c.renderVals().saveFailure();
  select(c, label);
  c.renderVals().save();
  h.advance(1000);
  select(c, label);
  h.failWrites(true);
  c.renderVals().save();
  assert.equal(c.renderVals().showSaveError, true);
  assert.equal(h.model.read().saved.length, 1);
  h.failWrites(false);
  c.renderVals().save();
  let record = h.model.read();
  assert.equal(c.renderVals().showFail, false);
  assert.equal(record.endedAt, null);
  assert.equal(record.events.length, 2);
  assert.equal(record.events[1].reason, h.model.stopFailureReason);
  assert.equal(record.events[1].occurredAt, record.saved[1].savedAt);
  assert.equal(record.result.outcome, 'fail');
  assert.equal(h.navigations.length, 0);
  h.advance(1000);
  select(c, label);
  c.renderVals().save();
  record = h.model.read();
  assert.equal(record.saved.length, 3);
  assert.equal(record.events.filter((event) => event.reason === h.model.stopFailureReason).length, 1);
  assert.equal(record.endedAt, null);
  c.renderVals().reviewTest();
  assert.equal(h.component('08-review-and-submit.html').renderVals().outcome, 'Automatic fail');
  h.component('08-review-and-submit.html').renderVals().submitTest();
  assert.equal(h.model.read().submission.outcome, 'fail');
});

test('normal ending near the route end records an official end and mock handoff, and survives reload', () => {
  const h = harness();
  saveCreationTime(h);
  h.session.save('west-loop-b');
  const c = h.component('07-road-test.html');
  assert.equal(c.renderVals().cannotSaveSafety, true);
  c.renderVals().openEnd();
  assert.equal(c.renderVals().showEnd, true);
  c.renderVals().closeModal();
  assert.equal(h.model.read().endedAt, null);
  h.advance(65000);
  c.renderVals().endTest();
  const ended = h.model.read();
  assert.equal(ended.events.length, 1);
  assert.equal(ended.events[0].type, 'test-ended');
  assert.equal(ended.endedAt, ended.startedAt + 65000);
  assert.equal(ended.handoff.payload.endedAt, ended.endedAt);
  assert.equal(ended.handoff.payload.testKey, ended.testKey);
  assert.equal(ended.handoff.payload.routeId, 'west-loop-b');
  const restored = h.component('07-road-test.html').renderVals();
  assert.equal(restored.hasEnded, true);
  const review = h.component('08-review-and-submit.html').renderVals();
  assert.equal(review.outcome, 'Result pending');
  assert.equal(review.duration, '01:05');
  assert.equal(review.points, 0);
  assert.match(review.summary, /West Loop B/);
});

test('earlier prototype records retain evidence without inventing timestamps or ambiguous point values', () => {
  const h = harness();
  const record = h.model.create();
  h.storage.set(record.testKey, JSON.stringify({
    startedAt: record.startedAt, safetyResults: {}, safetyNote: '',
    saved: [{ source: 'road', label: 'Speeding', time: '00:03', loc: '33.4884, -112.1494', note: 'Earlier observation' }]
  }));
  const restored = h.model.read();
  assert.equal(restored.saved[0].savedAt, null);
  assert.equal(restored.saved[0].points, null);
  assert.equal(restored.totalErrorPoints, null);
  assert.equal(restored.saved[0].note, 'Earlier observation');
  assert.equal(h.component('07-road-test.html').renderVals().hasLegacyErrors, true);
  h.storage.set(record.testKey, '{broken JSON');
  assert.equal(h.component('07-road-test.html').renderVals().showLoadError, true);
  assert.equal(h.component('08-review-and-submit.html').renderVals().showLoadError, true);
});

test('Review projects chronological errors without evaluation points onto elapsed time with three-minute ticks', () => {
  const h = harness();
  saveCreationTime(h);
  let record = h.model.write(h.model.create());
  h.advance(120000);
  const first = h.model.makeLines(record, [h.model.elements.find((element) => element.id === 'brakes')], 'First note');
  h.advance(240000);
  const batch = h.model.makeLines(record, [
    h.model.elements.find((element) => element.id === 'operation'),
    h.model.elements.find((element) => element.id === 'steering')
  ], '');
  record = h.model.write({ ...record, saved: batch.concat(first) });
  h.advance(490000);
  h.model.write(h.model.end(record));
  const view = h.component('08-review-and-submit.html').renderVals();
  record = h.model.read();
  assert.equal(view.duration, '14:10');
  assert.equal(view.errorCountLabel, '3 errors');
  assert.ok(view.markers.every((marker) => marker.isError || marker.isFailure), 'Evaluation points are not plotted');
  assert.ok(view.rows.every((entry) => entry.kind === 'error'), 'Only examiner-recorded errors are listed');
  assert.deepEqual(Array.from(view.rows, (entry) => entry.label), [first[0].label, batch[0].label, batch[1].label], 'Errors are listed oldest first');
  assert.deepEqual(Array.from(view.ticks, (tick) => tick.label), ['00:00', '03:00', '06:00', '09:00', '12:00', '14:10']);
  assert.ok(record.evaluationPoints.every((point) => point.simulated && point.testKey === record.testKey));
  assert.equal(record.evaluationPoints[1].skipReason, 'Road closure (simulated)');
  assert.equal(record.totalErrorPoints, 8, 'Simulated evaluations do not change the score');
  assert.deepEqual(Array.from(view.rows, (entry) => entry.savedAt), Array.from(view.rows, (entry) => entry.savedAt).sort((a, b) => a - b));
  assert.ok(view.rows.every((entry) => /^\d{2}:\d{2}:\d{2} [AP]M$/.test(entry.timestamp)));
  assert.equal(view.rows.find((entry) => entry.id === first[0].id).locationLabel, '33.4884, -112.1494 (simulated GPS)');
  const firstMarker = view.markers.find((entry) => entry.id === first[0].id);
  assert.equal(firstMarker.elapsed, '02:00');
  assert.equal(firstMarker.position, 120 / 850 * 100);
  assert.equal(firstMarker.top, h.model.reviewData(record).lineY);
  const simultaneous = view.markers.filter((entry) => entry.savedAt === batch[0].savedAt);
  assert.equal(simultaneous.length, 1);
  assert.equal(simultaneous[0].count, 2);
  assert.deepEqual(Array.from(simultaneous[0].entries, (entry) => entry.id), Array.from(batch, (entry) => entry.id));
  const samples = JSON.stringify(record.evaluationPoints);
  h.advance(10000);
  h.component('08-review-and-submit.html').renderVals();
  assert.equal(JSON.stringify(h.model.read().evaluationPoints), samples, 'Demo events remain stable across reload');
});

test('timeline handles zero duration, exact three-minute boundaries, and missing legacy timestamps honestly', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  let ended = h.model.prepareReview(h.model.end(record));
  let data = h.model.reviewData(ended);
  assert.deepEqual(Array.from(data.ticks, (tick) => tick.label), ['00:00', '00:00']);
  assert.ok(data.markers.every((marker) => marker.position === 0 && Number.isFinite(marker.top)));
  h.advance(180000);
  ended = h.model.prepareReview(h.model.end(record));
  data = h.model.reviewData(ended);
  assert.deepEqual(Array.from(data.ticks, (tick) => tick.label), ['00:00', '03:00']);
  h.advance(1);
  data = h.model.reviewData(h.model.prepareReview(h.model.end(record)));
  assert.deepEqual(Array.from(data.ticks, (tick) => tick.label), ['00:00', '03:00']);
  const legacy = { ...h.model.makeLines(record, [h.model.elements[0]], '')[0], savedAt: null, location: null, legacy: true };
  record = h.model.write({ ...ended, saved: [legacy] });
  const view = h.component('08-review-and-submit.html').renderVals();
  assert.equal(view.unplottedCount, 1);
  assert.equal(view.markers.filter((marker) => marker.isError).length, 0);
  assert.equal(view.rows.at(-1).timestamp, 'Not captured');
  assert.equal(view.rows.at(-1).locationLabel, 'GPS not captured');
  assert.equal(record.saved[0].savedAt, null);
});

test('unknown normal scoring persists as pending at low and high point totals; recorded automatic failure overrides it', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  let ended = h.model.write(h.model.end(record));
  assert.equal(ended.result.outcome, 'pending');
  assert.equal(ended.result.errorPoints, 0);
  assert.equal(ended.result.score, null);
  const saved = h.model.makeLines(record, Array(30).fill(h.model.elements.find((element) => element.id === 'brakes')), '');
  record = h.model.write({ ...record, saved });
  ended = h.model.write(h.model.end(record));
  assert.equal(ended.result.outcome, 'pending');
  assert.equal(ended.result.errorPoints, 120);
  assert.equal(ended.result.score, null);
  ended = h.model.write(h.model.end(h.model.recordFailure(record, [h.model.manualFailureReasons[0]])));
  assert.equal(h.model.read().result.outcome, 'fail');
  assert.equal(ended.result.reason, 'Recorded automatic failure');
  assert.equal(h.model.prepareReview(ended).result.outcome, 'fail');
});

test('demo submission preserves the result until close, handles write failures, and leaves other tests alone', () => {
  const h = harness();
  h.session.save('west-loop-a');
  h.storage.set('unrelated-preference', 'keep');
  const other = harness('?testId=another-demo', h.storage);
  other.model.write(other.model.create());
  const otherRecord = h.storage.get(other.model.identity.testKey);
  let record = h.model.write(h.model.create());
  h.advance(2000);
  record = h.model.write({ ...record, saved: h.model.makeLines(record, [h.model.elements[0]], 'Saved note') });
  h.model.write(h.model.end(record));
  const before = h.storage.get(record.testKey);
  h.failWrites(true);
  const c = h.component('08-review-and-submit.html');
  let view = c.renderVals();
  assert.equal(view.showSaveError, true);
  assert.equal(view.cannotSubmit, true);
  assert.equal(h.storage.get(record.testKey), before);
  h.failWrites(false);
  view.retrySave();
  view = c.renderVals();
  assert.equal(view.showSaveError, false);
  assert.equal(view.cannotSubmit, false);
  h.failWrites(true);
  view.submitTest();
  view = c.renderVals();
  assert.equal(view.showSaveError, true);
  assert.equal(h.navigations.length, 0);
  assert.equal(h.session.load().routeId, 'west-loop-a');
  assert.equal(h.model.read().submission, undefined);
  h.failWrites(false);
  view.retrySave();
  view = c.renderVals();
  assert.equal(view.cannotSubmit, true);
  assert.equal(view.showSaveError, false);
  assert.equal(h.model.read().submission.outcome, 'pass');
  assert.equal(h.model.read().submission.payload.errors[0].note, 'Saved note');
  assert.equal(h.session.load().routeId, 'west-loop-a');
  assert.match(h.navigations[0], /^08-review-and-submit\.html\?testId=rubric-test&result=1$/);
  assert.equal(h.storage.get('unrelated-preference'), 'keep');
  assert.equal(h.storage.get(other.model.identity.testKey), otherRecord);
  c.renderVals().submitTest();
  assert.equal(h.navigations.length, 1, 'Duplicate clicks do not submit or navigate twice');
  const resultHarness = harness('?testId=rubric-test&result=1', h.storage);
  const result = resultHarness.component('08-review-and-submit.html');
  assert.equal(result.renderVals().outcome, 'PASS');
  assert.equal(result.renderVals().isReview, false);
  result.renderVals().closeResult();
  assert.equal(h.model.read(), null);
  assert.equal(h.session.load(), null);
  assert.match(resultHarness.navigations[0], /^02-start-a-test\.html/);
  const active = h.model.create();
  assert.throws(() => h.model.submit(active), /Open the road test review/);
});

test('submission progresses in order, preserves the end time, and opens Result after the final step', () => {
  const h = harness('?testId=submission-progress');
  const active = h.model.create();
  h.model.write(h.model.prepareReview({ ...active, reviewAt: active.startedAt }));
  h.queueTimeouts();
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  assert.deepEqual(Array.from(view.submissionSteps, (step) => step.statusLabel), ['Not started', 'Not started', 'Not started']);
  assert.equal(view.isActiveReview, true);
  assert.match(view.roadTestUrl, /^07-road-test\.html\?testId=submission-progress/);
  h.advance(5000);
  view.submitTest();
  view.submitTest();
  view = review.renderVals();
  assert.deepEqual(Array.from(view.submissionSteps, (step) => step.label), ['Submitting test to portal', 'Calculate result', 'Send result to tablet']);
  assert.equal(view.cannotSubmit, true);
  assert.equal(view.isActiveReview, false);
  assert.equal(h.model.read().endedAt, active.startedAt + 5000);
  assert.equal(h.model.read().handoff.payload.endedAt, active.startedAt + 5000);
  assert.match(view.endTime, /^\d{2}:\d{2}:\d{2} [AP]M$/);
  assert.equal(h.pendingTimeouts(), 1);
  h.advance(2000);
  h.runTimeout();
  assert.deepEqual(Array.from(review.renderVals().submissionSteps, (step) => step.label), ['Submitted test to portal', 'Calculating result', 'Send result to tablet']);
  assert.deepEqual(Array.from(h.model.read().submissionSteps), ['completed', 'in-progress', 'not-started']);
  h.runTimeout();
  assert.deepEqual(Array.from(review.renderVals().submissionSteps, (step) => step.label), ['Submitted test to portal', 'Calculated result', 'Sending to tablet']);
  assert.equal(h.model.read().submission, undefined);
  h.runTimeout();
  assert.deepEqual(Array.from(review.renderVals().submissionSteps, (step) => step.label), ['Submitted test to portal', 'Calculated result', 'Result sent to tablet']);
  assert.equal(h.model.read().endedAt, active.startedAt + 5000);
  assert.equal(h.navigations.length, 0);
  h.runTimeout();
  assert.match(h.navigations[0], /result=1$/);
});

test('submission locks Review and rejects stale error and note saves', () => {
  const search = '?testId=submission-edit-lock';
  const h = harness(search);
  let record = h.model.write(h.model.create());
  const error = h.model.makeLines(record, [h.model.elements[0]], '')[0];
  record = h.model.write({ ...record, saved: [error], reviewAt: record.startedAt });
  h.queueTimeouts();
  const review = h.component('08-review-and-submit.html');
  review.renderVals().rows[0].openDetails();
  review.renderVals().changeDetailNote({ currentTarget: { value: 'Unsaved note' } });
  const staleNote = review.renderVals().addDetailNote;
  review.renderVals().addError();
  review.renderVals().changeEditorNote({ currentTarget: { value: 'Unsaved error' } });
  const staleSave = review.renderVals().saveEditor;
  const other = harness(search, h.storage).component('08-review-and-submit.html');
  other.renderVals().addError();
  const otherSave = other.renderVals().saveEditor;

  review.renderVals().submitTest();
  let view = review.renderVals();
  assert.equal(view.submissionLocked, true);
  assert.equal(view.cannotAddDetailNote, true);
  assert.equal(view.rows[0].actionText, 'View');
  assert.equal(view.showEditor, true);
  const locked = h.storage.get(record.testKey);
  staleSave();
  assert.match(review.renderVals().editorError, /cannot be changed/);
  staleNote();
  assert.match(review.renderVals().detailError, /cannot be changed/);
  otherSave();
  assert.match(other.renderVals().editorError, /cannot be changed/);
  assert.equal(h.storage.get(record.testKey), locked);
  assert.throws(() => h.model.makeReviewLine(h.model.read(), h.model.elements[0], ''), /cannot be changed/);
  assert.throws(() => h.model.addNote(h.model.read(), error.id, 'Note', 'Examiner'), /cannot be changed/);
});

test('Review remains locked if the initial submission status cannot be saved', () => {
  const h = harness('?testId=submission-lock-save-failure');
  const active = h.model.create();
  h.model.write(h.model.prepareReview({ ...active, reviewAt: active.startedAt }));
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  const staleSave = review.renderVals().saveEditor;
  h.failWrites(true);
  review.renderVals().submitTest();
  h.failWrites(false);
  assert.equal(review.renderVals().submissionLocked, true);
  staleSave();
  assert.match(review.renderVals().editorError, /cannot be changed/);
  assert.equal(h.model.read().saved.length, 0);
});

test('retrying a failed portal submission reuses the ended test and restarts the steps', () => {
  const search = '?testId=retry-portal-submission';
  const h = harness(search);
  let record = h.model.write(h.model.create());
  const error = h.model.makeLines(record, [h.model.elements[0]], 'Recorded once')[0];
  record = h.model.write(h.model.prepareReview({ ...record, saved: [error], reviewAt: record.startedAt }));
  h.queueTimeouts();
  const write = h.model.write;
  let failures = 2;
  h.model.write = (value) => {
    if (value.submissionSteps?.[0] === 'in-progress' && failures > 0) {
      failures--;
      throw new Error('Simulated submission failure');
    }
    return write(value);
  };
  const review = h.component('08-review-and-submit.html');
  review.renderVals().submitTest();
  const firstAttempt = h.model.read();
  const endEvent = firstAttempt.events.find((event) => event.type === 'test-ended');
  assert.ok(endEvent);

  for (let attempt = 0; attempt < 2; attempt++) {
    let view = review.renderVals();
    assert.equal(view.submitLabel, 'Retry submission');
    assert.equal(view.showRetryIcon, true);
    assert.equal(view.showSaveRetry, false);
    assert.equal(view.cannotSubmit, false);
    assert.deepEqual(Array.from(view.submissionSteps, (step) => step.statusLabel), ['Failed', 'Not started', 'Not started']);
    if (attempt === 0) {
      const restored = harness(search, h.storage).component('08-review-and-submit.html').renderVals();
      assert.equal(restored.submitLabel, 'Retry submission');
      assert.equal(restored.showRetryIcon, true);
    }
    h.advance(5000);
    view.submitTest();
    if (attempt === 0) assert.equal(h.pendingTimeouts(), 0, 'Another failed retry must halt progression');
    else {
      view = review.renderVals();
      assert.deepEqual(Array.from(view.submissionSteps, (step) => step.statusLabel), ['In progress', 'Not started', 'Not started']);
      assert.equal(view.cannotSubmit, true);
      assert.equal(view.showRetryIcon, false);
    }
  }
  while (h.pendingTimeouts()) h.runTimeout();
  const submitted = h.model.read();
  assert.equal(submitted.endedAt, firstAttempt.endedAt);
  assert.deepEqual(Array.from(submitted.events.filter((event) => event.type === 'test-ended'), (event) => event.id), [endEvent.id]);
  assert.deepEqual(Array.from(submitted.submission.payload.errors, (item) => item.id), [error.id]);
  assert.equal(submitted.submission.payload.testKey, record.testKey);
  assert.equal(submitted.submission.payload.endedAt, firstAttempt.endedAt);
  assert.equal(h.storage.has(record.testKey), true);
  assert.equal(h.navigations.length, 1);
});

test('a failed or interrupted submission stops and indicates the step that needs retry', () => {
  for (const failedIndex of [0, 1, 2]) {
    const search = '?testId=submission-failure-' + failedIndex;
    const h = harness(search);
    const active = h.model.create();
    h.model.write(h.model.prepareReview({ ...active, reviewAt: active.startedAt }));
    h.queueTimeouts();
    const review = h.component('08-review-and-submit.html');
    review.renderVals();
    if (failedIndex === 0) h.failWrites(true);
    const calculate = h.model.calculateResult, submit = h.model.submit;
    if (failedIndex === 1) h.model.calculateResult = () => { throw new Error('Calculation failed'); };
    if (failedIndex === 2) h.model.submit = () => { throw new Error('Result delivery failed'); };
    review.renderVals().submitTest();
    const expectedEnd = active.startedAt;
    for (let i = 0; i < failedIndex + (failedIndex ? 1 : 0); i++) h.runTimeout();
    let view = review.renderVals();
    assert.equal(view.submissionSteps[failedIndex].statusLabel, 'Failed');
    assert.ok(view.submissionSteps.slice(failedIndex + 1).every((step) => step.statusLabel === 'Not started'));
    assert.equal(h.pendingTimeouts(), 0);
    assert.equal(h.navigations.length, 0);
    assert.equal(h.model.read().submission, undefined);
    assert.equal(view.submissionSteps[failedIndex].label, [
      'Test submission to portal failed', 'Result calculation failed', 'Send result to tablet failed'
    ][failedIndex]);
    if (failedIndex === 0) assert.match(view.saveError, /status could not be saved/);
    else {
      const restored = harness(search, h.storage).component('08-review-and-submit.html').renderVals();
      assert.equal(restored.submissionSteps[failedIndex].statusLabel, 'Failed');
      assert.match(restored.saveError, /Try again/);
    }
    h.failWrites(false);
    h.model.calculateResult = calculate;
    h.model.submit = submit;
    h.advance(5000);
    if (failedIndex === 0) view.submitTest();
    else view.retrySave();
    while (h.pendingTimeouts()) h.runTimeout();
    assert.equal(h.model.read().submission.outcome, 'pass');
    assert.equal(h.model.read().endedAt, expectedEnd);
    assert.equal(h.navigations.length, 1);
  }
  const h = harness('?testId=submission-interrupted');
  const active = h.model.create();
  h.model.write(h.model.prepareReview({ ...active, reviewAt: active.startedAt }));
  h.queueTimeouts();
  h.component('08-review-and-submit.html').renderVals().submitTest();
  const reopened = harness('?testId=submission-interrupted', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(reopened.submissionSteps[0].statusLabel, 'Failed');
  assert.match(reopened.saveError, /interrupted/);
});

test('review is disabled for unsaved selections and opens an active test with a per-instance timestamp', () => {
  const h = harness();
  h.session.save('west-loop-a');
  const road = h.component('07-road-test.html');
  assert.equal(road.renderVals().cannotReview, false);
  road.renderVals().safetyItems[0].pick();
  assert.equal(road.renderVals().cannotReview, true);
  road.renderVals().reviewTest();
  assert.equal(h.navigations.length, 0);
  road.renderVals().saveSafety();
  select(road, 'Improper use of brakes');
  assert.equal(road.renderVals().cannotReview, true);
  road.renderVals().save();
  assert.equal(road.renderVals().cannotReview, false);
  h.advance(5000);
  h.failWrites(true);
  road.renderVals().reviewTest();
  assert.equal(h.navigations.length, 0);
  assert.equal(road.renderVals().showSaveError, true);
  h.failWrites(false);
  road.renderVals().reviewTest();
  const record = h.model.read();
  assert.equal(record.reviewAt, record.startedAt + 5000);
  assert.equal(record.endedAt, null);
  assert.equal(record.events.length, 0);
  assert.match(h.navigations.pop(), /^08-review-and-submit\.html/);
  const review = h.component('08-review-and-submit.html');
  const view = review.renderVals();
  assert.equal(view.isActiveReview, true);
  assert.equal(view.endTime, '-');
  assert.equal(view.duration, '-');
  assert.equal(h.model.read().endedAt, null);
  h.advance(2000);
  view.submitTest();
  const submitted = h.model.read();
  assert.equal(submitted.reviewAt, record.reviewAt);
  assert.equal(submitted.endedAt, record.startedAt + 7000);
  assert.equal(submitted.events.at(-1).type, 'test-ended');
  assert.equal(submitted.submission.outcome, 'pass');
});

test('Review groups added errors beside the frozen Review marker; Result retains the completed duration', () => {
  const h = harness();
  saveCreationTime(h);
  const road = h.component('07-road-test.html');
  road.renderVals();
  h.advance(120000);
  road.renderVals().reviewTest();
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  assert.equal(view.timelineLabel, 'Elapsed at review');
  assert.equal(view.timelineDuration, '02:00');
  assert.equal(view.hasReviewMarker, true);
  assert.equal(view.reviewMarkerLabel, 'Review at 02:00');
  assert.match(view.reviewMarkerStyle, /left:100%/);
  const endTick = view.ticks.at(-1).label;
  h.advance(90000);
  view = review.renderVals();
  assert.equal(view.timelineDuration, '02:00');
  assert.equal(view.ticks.at(-1).label, endTick);
  view.addError();
  review.renderVals().changeEditorElement({ currentTarget: { value: 'brakes' } });
  review.renderVals().saveEditor();
  h.advance(10000);
  review.renderVals().addError();
  review.renderVals().changeEditorElement({ currentTarget: { value: 'steering' } });
  review.renderVals().saveEditor();
  view = review.renderVals();
  assert.equal(view.rows.length, 2);
  const errors = view.markers.filter((marker) => marker.isError);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].count, 2);
  assert.equal(errors[0].position, 100);
  assert.equal(errors[0].addedInReview, true);
  assert.match(errors[0].style, /left:calc\(100% \+ 48px\)/);
  assert.match(errors[0].description, /occurrence times unknown/);
  assert.equal(view.timelineDuration, '02:00');
  assert.equal(view.ticks.at(-1).label, '02:00');
  errors[0].openDetails();
  assert.equal(review.renderVals().showErrorGroup, true);
  assert.equal(review.renderVals().errorGroupEntries.length, 2);
  review.renderVals().errorGroupEntries[0].openDetails();
  assert.equal(review.renderVals().errorDetails.timestamp, h.model.formatTime(h.model.read().saved[0].savedAt));
  review.renderVals().closeErrorDetails();
  assert.equal(review.renderVals().showErrorGroup, true);
  review.renderVals().closeErrorGroup();
  h.advance(10000);
  assert.equal(review.renderVals().ticks.at(-1).label, '02:00');
  view.submitTest();
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.timelineLabel, 'Road test duration');
  assert.equal(result.timelineDuration, '03:50');
  assert.equal(result.duration, '03:50');
  assert.equal(result.markers.filter((marker) => marker.isError).length, 1);
  assert.equal(result.markers.find((marker) => marker.isError).count, 2);
  assert.equal(result.markers.find((marker) => marker.isError).position, 120 / 230 * 100);
  assert.match(result.reviewMarkerStyle, new RegExp('left:' + (120 / 230 * 100)));
});

test('five errors in a Road Test batch and five added in Review use compact, independently selectable groups', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(30000);
  const roadBatch = h.model.makeLines(record, h.model.elements.slice(2, 7), 'Road batch');
  const separateBatch = h.model.makeLines(record, [h.model.elements[8]], '');
  h.advance(90000);
  record = h.model.write({ ...record, saved: roadBatch.concat(separateBatch), reviewAt: record.startedAt + 120000 });
  const reviewEntries = [];
  for (const element of h.model.elements.slice(9, 14)) {
    h.advance(1000);
    reviewEntries.push(h.model.makeReviewLine(record, element, 'Review entry'));
  }
  record = h.model.write(h.model.prepareReview({ ...record, saved: record.saved.concat(reviewEntries) }));
  const full = h.model.reviewData(record, record.reviewAt);
  const few = h.model.reviewData({ ...record, saved: [roadBatch[0], separateBatch[0], reviewEntries[0]] }, record.reviewAt);
  assert.equal(full.height, few.height, 'Adding errors to existing groups does not increase timeline height');
  const roadMarker = full.markers.find((marker) => marker.groupKey?.startsWith('batch:') && marker.entries.length === 5);
  const reviewMarker = full.markers.find((marker) => marker.addedInReview);
  assert.equal(roadMarker.entries.length, 5);
  assert.equal(reviewMarker.entries.length, 5);
  assert.equal(full.markers.filter((marker) => marker.kind === 'error').length, 3, 'Separate saves remain separate even at the same timestamp');
  assert.equal(full.unplottedCount, 0);
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  view.markers.find((marker) => marker.groupKey === roadMarker.groupKey).openDetails();
  view = review.renderVals();
  assert.equal(view.showErrorGroup, true);
  assert.deepEqual(Array.from(view.errorGroupEntries, (entry) => entry.id), Array.from(roadBatch, (entry) => entry.id));
  view.errorGroupEntries[3].openDetails();
  assert.equal(review.renderVals().errorDetails.label, roadBatch[3].label);
  review.renderVals().changeDetailNote({ currentTarget: { value: 'Group note' } });
  review.renderVals().addDetailNote();
  assert.equal(h.model.read().annotations[0].targetId, roadBatch[3].id);
  assert.equal(review.renderVals().showErrorGroup, true);
  review.renderVals().closeErrorGroup();
  review.renderVals().markers.find((marker) => marker.addedInReview).openDetails();
  assert.equal(review.renderVals().errorGroupEntries.length, 5);
  review.renderVals().errorGroupEntries[4].openDetails();
  assert.equal(review.renderVals().errorDetails.label, reviewEntries[4].label);
  assert.equal(review.renderVals().errorDetails.timestamp, h.model.formatTime(reviewEntries[4].savedAt));
  review.renderVals().closeErrorDetails();
  review.renderVals().closeErrorGroup();
  review.renderVals().submitTest();
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html');
  result.renderVals().markers.find((marker) => marker.addedInReview).openDetails();
  result.renderVals().errorGroupEntries[0].openDetails();
  assert.equal(result.renderVals().isResult, true);
  assert.equal(result.renderVals().errorDetails.label, reviewEntries[0].label);
  assert.equal(result.renderVals().errorDetails.timestamp, h.model.formatTime(reviewEntries[0].savedAt));
});

test('errors recorded on Road Test after visiting Review are not classified as Review-added', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(1000);
  record = h.model.write({ ...record, reviewAt: record.startedAt + 1000 });
  h.advance(1000);
  const roadError = h.model.makeLines(record, [h.model.elements[2]], '')[0];
  record = h.model.write({ ...record, saved: [roadError] });
  h.advance(1000);
  const ended = h.model.prepareReview(h.model.end(record));
  const marker = h.model.reviewData(ended).markers.find((entry) => entry.id === roadError.id);
  assert.equal(marker.addedInReview, false);
  assert.equal(marker.position, 2 / 3 * 100);
});

test('Review proceeds from a simulated distant location while manual ending retains the distance check', () => {
  const h = harness();
  h.session.save('west-loop-a');
  const route = h.session.eligibleRoutes.find((item) => item.id === 'west-loop-a');
  const record = h.model.create();
  const locationAt = (miles) => ({ latitude: route.endLocation.latitude + miles / 3958.7613 * 180 / Math.PI, longitude: route.endLocation.longitude, simulated: true });
  assert.equal(h.model.isEarlyTermination(record, route, locationAt(0.499)), false);
  assert.equal(h.model.isEarlyTermination(record, route, locationAt(0.5)), false);
  assert.equal(h.model.isEarlyTermination(record, route, locationAt(0.501)), true);
  assert.throws(() => h.model.isEarlyTermination(record, null, locationAt(0)), /unavailable/);
  const road = h.component('07-road-test.html');
  road.renderVals().toggleLocation();
  road.renderVals().reviewTest();
  assert.equal(road.renderVals().showEarlyTermination, false);
  assert.match(h.navigations.pop(), /^08-review-and-submit\.html/);
  assert.ok(h.model.read().reviewAt);
  assert.equal(h.model.read().endedAt, null);
  road.renderVals().openEnd();
  assert.equal(road.renderVals().showEarlyTermination, true);
  road.renderVals().closeModal();
  road.renderVals().endTest();
  assert.equal(road.renderVals().showEarlyTermination, true);
  assert.equal(h.model.read().endedAt, null);
  road.renderVals().closeModal();
  road.renderVals().openFail();
  road.renderVals().failReasons[0].pick();
  road.renderVals().saveFailure();
  assert.equal(h.model.read().endedAt, null);
  assert.equal(h.navigations.length, 0);
  road.renderVals().openEnd();
  assert.equal(road.renderVals().showEnd, true);
  road.renderVals().endTest();
  assert.notEqual(h.model.read().endedAt, null);
  assert.match(h.navigations.pop(), /^08-review-and-submit\.html/);
  assert.equal(h.model.isEarlyTermination(h.model.read(), null, null), false);
});

test('Review proceeds without a route while manual ending reports an explicit error', () => {
  const h = harness();
  const road = h.component('07-road-test.html');
  road.renderVals().reviewTest();
  assert.match(h.navigations.pop(), /^08-review-and-submit\.html/);
  assert.ok(h.model.read().reviewAt);
  road.renderVals().openEnd();
  assert.equal(road.renderVals().showEnd, false);
  assert.match(road.renderVals().saveError, /unavailable/);
  assert.equal(h.model.read().endedAt, null);
  assert.equal(h.navigations.length, 0);
});

test('index demo entries seed their prerequisites without changing ordinary tests or restoring cleared data', () => {
  const search = '?testId=DEMO-road&demoStart=road&firstName=Jordan&lastName=Reyes&testType=nc';
  const h = harness(search);
  assert.equal(h.session.load().routeId, 'west-loop-a');
  const road = h.component('07-road-test.html');
  road.renderVals().reviewTest();
  assert.match(h.navigations.pop(), /^08-review-and-submit\.html/);
  assert.equal(h.model.read().endedAt, null);
  const checks = h.component('05-pre-test-checks.html');
  assert.equal(checks.renderVals().canContinue, true);
  h.session.clear();
  h.storage.delete(h.session.checksKey);
  const reopened = harness(search, h.storage);
  assert.equal(reopened.session.load(), null);
  assert.equal(reopened.component('05-pre-test-checks.html').renderVals().canContinue, false);
  assert.equal(harness('?testId=ordinary&demoStart=road').session.load(), null);
});

test('index review entry starts an isolated active review and does not recreate a removed test', () => {
  const search = '?testId=DEMO-review&demoStart=review&firstName=Jordan&lastName=Reyes&testType=nc';
  const h = harness(search);
  const review = h.component('08-review-and-submit.html');
  const view = review.renderVals();
  assert.equal(view.isActiveReview, true);
  assert.notEqual(view.startTime, '-');
  assert.equal(view.cannotSubmit, false);
  assert.equal(h.model.read().routeId, 'west-loop-a');
  assert.equal(h.model.read().endedAt, null);
  assert.ok(h.model.read().reviewAt);
  h.model.discard();
  assert.equal(h.component('08-review-and-submit.html').renderVals().showMessage, true);
  assert.equal(h.model.read(), null);
});

test('submission failure demo opens an isolated completed test and retries without recreating it', () => {
  const search = '?testId=DEMO-retry&demoStart=review&demoSubmission=failed';
  const h = harness(search);
  h.queueTimeouts();
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  const failed = h.model.read();
  assert.ok(failed.endedAt);
  assert.equal(failed.routeId, 'west-loop-a');
  assert.equal(view.submitLabel, 'Retry submission');
  assert.equal(view.isActiveReview, false);
  assert.match(view.saveError, /Demo: Submission failed/);
  assert.deepEqual(Array.from(view.submissionSteps, (step) => step.statusLabel), ['Failed', 'Not started', 'Not started']);
  assert.equal(harness(search, h.storage).component('08-review-and-submit.html').renderVals().submitLabel, 'Retry submission');
  view.submitTest();
  view = review.renderVals();
  assert.deepEqual(Array.from(view.submissionSteps, (step) => step.statusLabel), ['In progress', 'Not started', 'Not started']);
  while (h.pendingTimeouts()) h.runTimeout();
  const submitted = h.model.read();
  assert.equal(submitted.endedAt, failed.endedAt);
  assert.equal(submitted.events.filter((event) => event.type === 'test-ended').length, 1);
  assert.equal(submitted.submission.payload.testKey, failed.testKey);
  assert.equal(h.navigations.length, 1);
  h.model.discard();
  assert.equal(h.component('08-review-and-submit.html').renderVals().showMessage, true);
  assert.equal(h.model.read(), null);

  const existing = harness('?testId=DEMO-existing&demoStart=review&demoSubmission=failed');
  const active = existing.model.create();
  existing.model.write({ ...active, reviewAt: active.startedAt });
  assert.equal(existing.component('08-review-and-submit.html').renderVals().submitLabel, 'End and submit test');
  assert.equal(existing.model.read().endedAt, null);
  assert.equal(harness('?testId=ordinary&demoStart=review&demoSubmission=failed').component('08-review-and-submit.html').renderVals().showMessage, true);
});

test('index paused-tests entry includes a resumable demo test', () => {
  const h = harness('?testId=DEMO-paused&demoStart=paused&customerId=DEMO-C-paused&firstName=Jordan&lastName=Reyes&testType=nc');
  const instance = JSON.parse(h.storage.get(h.session.instanceKey));
  const paused = h.window.DTICustomerLookup.listPaused('west-phoenix', new Date(instance.createdAt));
  assert.equal(paused.length, 1);
  assert.equal(paused[0].testId, 'DEMO-paused');
  assert.equal(instance.status, 'Paused');
  assert.match(instance.verificationQuery, /firstName=Jordan/);
});

test('adding a second full-stop error during active review records failure without ending the test', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(1000);
  record = h.model.write({ ...record, saved: h.model.makeLines(record, [h.model.elements[0]], ''), reviewAt: record.startedAt + 1000 });
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().saveEditor();
  assert.equal(h.model.read().endedAt, null);
  assert.equal(h.model.read().saved[1].savedAt, record.startedAt + 1000);
  assert.equal(h.model.read().totalErrorPoints, 20);
  assert.equal(h.model.read().events.filter((event) => event.type === 'automatic-failure' && event.reason === h.model.stopFailureReason).length, 1);
  assert.equal(h.model.read().result.outcome, 'fail');
  assert.equal(review.renderVals().showEditor, false);
  review.renderVals().submitTest();
  assert.equal(h.model.read().submission.outcome, 'fail');
});

test('previously submitted or ended demos are redirected from Review or restarted from the ended-test screen', () => {
  const h = harness();
  h.session.save('west-loop-b');
  const ended = h.model.end(h.model.create());
  h.model.write({
    ...ended, submission: { mode: 'mock', status: 'saved-locally', submittedAt: ended.endedAt, payload: ended.handoff.payload }
  });
  const review = h.component('08-review-and-submit.html').renderVals();
  assert.equal(review.cannotSubmit, true);
  assert.match(h.navigations.shift(), /result=1/);
  const road = h.component('07-road-test.html');
  assert.equal(road.renderVals().hasEnded, true);
  h.failWrites(true);
  road.renderVals().restartDemo();
  assert.equal(road.renderVals().showSaveError, true);
  assert.equal(h.navigations.length, 0);
  assert.notEqual(h.model.read(), null);
  h.failWrites(false);
  road.renderVals().restartDemo();
  assert.equal(h.model.read(), null);
  assert.equal(h.session.load(), null);
  assert.match(h.navigations[0], /^02-start-a-test\.html/);
  assert.equal(h.component('07-road-test.html').renderVals().hasEnded, false);
});

test('expanded error details show only the recorded timestamp and no video controls', () => {
  const html = readFileSync(join(__dirname, '..', '08-review-and-submit.html'), 'utf8');
  const details = html.match(/<section class="error-details-dialog event-detail-dialog"[\s\S]*?<\/section>/)[0];
  assert.match(details, /<dt>Timestamp<\/dt><dd>\{\{errorDetails\.timestamp\}\}<\/dd>/);
  assert.doesNotMatch(details, /video|test clock|errorDetails\.elapsed/i);
  assert.doesNotMatch(html, /openVideo|showVideo|video-dialog|videoTimer/);
});

test('Review lists chronological errors and opens the exact occurrence from the list and timeline', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(90000);
  const first = h.model.makeLines(record, [h.model.elements.find((element) => element.id === 'brakes')], 'First occurrence note');
  h.advance(2000);
  const second = h.model.makeLines(record, [h.model.elements.find((element) => element.id === 'brakes')], 'Second occurrence note');
  record = h.model.write({ ...record, saved: first.concat(second) });
  h.model.write(h.model.end(record));
  const c = h.component('08-review-and-submit.html');
  let view = c.renderVals();
  const before = h.storage.get(record.testKey);
  assert.equal(view.showErrorDetails, false);
  assert.deepEqual(Array.from(view.rows, (row) => row.id), [first[0].id, second[0].id]);
  assert.equal(view.rows[0].section, 'Driving & parking');
  assert.equal(view.rows[0].pointsLabel, '4 points');
  assert.equal(view.rows[0].note, 'First occurrence note');
  assert.equal(view.rows[0].actionText, 'Edit');
  assert.equal(view.markers.some((marker) => marker.kind === 'scored' || marker.kind === 'skipped'), false);
  view.rows[0].openDetails();
  view = c.renderVals();
  assert.equal(view.showErrorDetails, true);
  assert.equal(view.errorDetails.label, first[0].label);
  assert.equal(view.errorDetails.points, 4);
  assert.equal(view.errorDetails.note, 'First occurrence note');
  assert.equal(view.errorDetails.location, '33.4884, -112.1494 (simulated GPS)');
  assert.equal(view.errorDetails.timestamp, h.model.formatTime(first[0].savedAt));
  assert.match(view.errorDetails.timestamp, /^\d{2}:\d{2}:\d{2} [AP]M$/);
  view.closeErrorDetails();
  assert.equal(c.renderVals().showErrorDetails, false);
  c.renderVals().markers.find((marker) => marker.id === second[0].id).openDetails();
  assert.equal(c.renderVals().errorDetails.note, 'Second occurrence note');
  assert.equal(c.renderVals().errorDetails.timestamp, h.model.formatTime(second[0].savedAt));
  c.renderVals().closeErrorDetails();
  assert.equal(h.storage.get(record.testKey), before, 'Viewing details must not save or modify the test');
  const errors = h.model.reviewData(h.model.read()).markers.filter((entry) => entry.kind === 'error');
  assert.ok(Math.abs(errors[0].top - errors[1].top) >= 44, 'Adjacent interactive error markers must have separate touch targets');
  c.renderVals().submitTest();
  assert.equal(h.model.read().submission.outcome, 'pass', 'Expanding errors preserves submission data');
});

test('Review groups post-test errors beside test end when the Review timestamp is unavailable', () => {
  const h = harness();
  const active = h.model.write(h.model.create());
  h.advance(90000);
  h.model.write(h.model.end(active));
  h.advance(10000);
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().changeEditorElement({ currentTarget: { value: 'brakes' } });
  review.renderVals().changeEditorNote({ currentTarget: { value: 'Recorded after test' } });
  review.renderVals().saveEditor();
  assert.equal(h.model.read().totalErrorPoints, 4);
  assert.equal(h.model.read().saved[0].savedAt, active.startedAt + 100000);
  assert.equal(h.model.read().saved[0].note, 'Recorded after test');
  assert.equal(review.renderVals().markers.filter((entry) => entry.isError).length, 1);
  assert.equal(review.renderVals().markers.find((entry) => entry.isError).position, 100);
  assert.equal(review.renderVals().hasReviewMarker, false);
  assert.equal(review.renderVals().hasReviewFallback, true);
  review.renderVals().rows[0].openDetails();
  assert.equal(review.renderVals().errorDetails.timestamp, h.model.formatTime(h.model.read().saved[0].savedAt));
  review.renderVals().closeErrorDetails();
  review.renderVals().submitTest();
  assert.equal(h.model.read().submission.payload.errors[0].label, 'Improper use of brakes');
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.outcome, 'PASS');
  assert.equal(result.isReview, false);
  assert.equal(result.showEditor, false);
  assert.equal(result.rows[0].actionText, 'View');
  assert.equal(result.markers.find((entry) => entry.isError).position, 100);
  assert.equal(result.hasReviewFallback, true);
});

test('Review marker after an ended test preserves the actual Result duration', () => {
  const h = harness();
  const active = h.model.write(h.model.create());
  h.advance(90000);
  h.model.write(h.model.end(active));
  h.advance(10000);
  h.model.write({ ...h.model.read(), reviewAt: active.startedAt + 100000 });
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().saveEditor();
  assert.equal(review.renderVals().markers.find((entry) => entry.isError).position, 100);
  review.renderVals().submitTest();
  assert.equal(h.model.read().endedAt, active.startedAt + 90000);
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.timelineDuration, '01:30');
  assert.equal(result.ticks.at(-1).label, '01:40');
  assert.equal(result.reviewMarkerLabel, 'Review at 01:40');
  assert.equal(result.markers.find((entry) => entry.isError).position, 100);
});

test('existing Review errors without the new flag are grouped beside the Review timestamp', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(60000);
  record = h.model.write({ ...record, reviewAt: record.startedAt + 60000 });
  h.advance(5000);
  const { reviewAdded, ...existing } = h.model.makeReviewLine(record, h.model.elements[0], '');
  assert.equal(reviewAdded, true);
  record = h.model.write({ ...record, saved: [existing] });
  const review = h.component('08-review-and-submit.html');
  const view = review.renderVals();
  const marker = view.markers.find((entry) => entry.id === existing.id);
  assert.equal(marker.position, 100);
  assert.equal(marker.addedInReview, true);
  marker.openDetails();
  assert.equal(review.renderVals().errorDetails.timestamp, h.model.formatTime(existing.savedAt));
  assert.match(review.renderVals().errorDetails.mapCaption, /location is not available/);
});

test('timeline details save notes on Review and are read-only on Result', () => {
  const search = '?testId=detail-demo&examinerFirstName=Taylor&examinerLastName=Lane';
  const h = harness(search);
  h.session.save('west-loop-a');
  let record = h.model.write(h.model.create());
  h.advance(90000);
  const error = h.model.makeLines(record, [h.model.elements.find((element) => element.id === 'brakes')], 'Original note')[0];
  record = h.model.write({ ...record, saved: [error] });
  h.advance(40000);
  h.model.write(h.model.end(h.model.recordFailure(record, [h.model.manualFailureReasons[0]])));
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  assert.equal(view.timelineDuration, '02:10');
  const errorMarker = view.markers.find((entry) => entry.id === error.id);
  assert.equal(errorMarker.position, 90 / 130 * 100);
  errorMarker.openDetails();
  view = review.renderVals();
  assert.equal(view.errorDetails.severity, 'Moderate');
  assert.match(view.errorDetails.originalNoteMetadata, /^T\. Lane · /);
  assert.equal(view.errorDetails.timestamp, h.model.formatTime(error.savedAt));
  assert.equal(view.errorDetails.showLocationMarker, true);
  assert.equal(view.errorDetails.mapCaption, '');
  assert.equal(view.cannotAddDetailNote, true);
  view.changeDetailNote({ currentTarget: { value: 'Discard this' } });
  review.renderVals().closeErrorDetails();
  assert.equal(h.model.read().annotations, undefined);
  review.renderVals().markers.find((entry) => entry.id === error.id).openDetails();
  assert.equal(review.renderVals().detailNote, '');
  review.renderVals().changeDetailNote({ currentTarget: { value: '   ' } });
  assert.equal(review.renderVals().cannotAddDetailNote, true);
  review.renderVals().changeDetailNote({ currentTarget: { value: 'x'.repeat(257) } });
  assert.equal(review.renderVals().cannotAddDetailNote, true);
  review.renderVals().changeDetailNote({ currentTarget: { value: 'Review note' } });
  assert.equal(review.renderVals().cannotAddDetailNote, false);
  h.failWrites(true);
  review.renderVals().addDetailNote();
  assert.equal(review.renderVals().showDetailError, true);
  assert.equal(review.renderVals().detailNote, 'Review note');
  h.failWrites(false);
  review.renderVals().addDetailNote();
  assert.equal(review.renderVals().showErrorDetails, false);
  record = h.model.read();
  assert.deepEqual(record.saved[0], error);
  assert.equal(record.annotations[0].author, 'T. Lane');
  assert.equal(record.annotations[0].targetId, error.id);
  review.renderVals().submitTest();
  assert.equal(h.model.read().submission.payload.annotations[0].text, 'Review note');
  const result = harness(search + '&result=1', h.storage).component('08-review-and-submit.html');
  view = result.renderVals();
  const failure = view.markers.find((marker) => marker.isFailure);
  assert.ok(failure);
  assert.equal(failure.position, 100);
  failure.openDetails();
  view = result.renderVals();
  assert.equal(view.errorDetails.severity, 'Automatic failure');
  assert.equal(view.errorDetails.timestamp, h.model.formatTime(record.events.find((event) => event.type === 'automatic-failure').savedAt));
  assert.equal(view.errorDetails.locationClass, 'event-location failure');
  assert.equal(view.rows.length, 2);
  assert.equal(view.rows[1].isFailure, true);
  assert.equal(view.rows[1].hasPoints, false);
  assert.equal(view.rows[1].actionText, 'View');
  view.changeDetailNote({ currentTarget: { value: 'Result note' } });
  result.renderVals().addDetailNote();
  const after = h.model.read();
  assert.equal(result.renderVals().showDetailError, true);
  assert.equal(after.annotations.length, 1);
  assert.equal(after.submission.payload.annotations.length, 1, 'Result notes do not rewrite the submitted snapshot');
  assert.deepEqual(after.saved[0], error);
  review.componentWillUnmount();
});

test('sample result details are read-only and canceled results have no timeline', () => {
  const search = '?result=1&preview=fail';
  const h = harness(search);
  const result = h.component('08-review-and-submit.html');
  let view = result.renderVals();
  view.markers.find((marker) => marker.isFailure).openDetails();
  result.renderVals().changeDetailNote({ currentTarget: { value: 'Sample note' } });
  result.renderVals().addDetailNote();
  assert.equal(result.renderVals().showDetailError, true);
  assert.equal(h.model.read(), null);
  const reopened = h.component('08-review-and-submit.html');
  reopened.renderVals().markers.find((marker) => marker.isFailure).openDetails();
  assert.equal(reopened.renderVals().errorDetails.notes.length, 0);
  const canceled = harness('?result=1&preview=canceled').component('08-review-and-submit.html').renderVals();
  assert.equal(canceled.isCanceled, true);
  assert.equal(canceled.duration, '05:00');
  assert.equal(!!canceled.hasRoadResult, false);
});

test('automatic failure opens a simulated FAIL result and durations change format after an hour', () => {
  const h = harness();
  saveCreationTime(h);
  let record = h.model.write(h.model.create());
  h.advance(3600000);
  record = h.model.write(h.model.end(h.model.recordFailure(record, [h.model.manualFailureReasons[0]])));
  assert.equal(h.model.elapsed(record.startedAt, record.endedAt - 1000), '59:59');
  assert.equal(h.model.elapsed(record.startedAt, record.endedAt), '01:00:00');
  h.component('08-review-and-submit.html').renderVals().submitTest();
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.outcome, 'FAIL');
  assert.equal(result.failureCount, 1);
  assert.equal(result.duration, '01:00:00');
  assert.equal(result.timelineDuration, '60:00');
  assert.equal(result.noRows, false);
  assert.equal(result.errorCountLabel, '0 errors');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].isFailure, true);
});

test('a second full-stop error added after the test ended records failure without confirmation', () => {
  const h = harness();
  let active = h.model.write(h.model.create());
  h.advance(1000);
  active = h.model.write({ ...active, saved: h.model.makeLines(active, [h.model.elements[0]], '') });
  h.advance(1000);
  h.model.write(h.model.end(active));
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().saveEditor();
  assert.equal(h.model.read().saved.length, 2);
  assert.equal(h.model.read().events.filter((event) => event.type === 'automatic-failure').length, 1);
  assert.equal(review.renderVals().markers.some((marker) => marker.isFailure), false);
  assert.equal(review.renderVals().rows.filter((row) => row.isFailure).length, 1);
  review.renderVals().submitTest();
  assert.equal(h.model.read().submission.outcome, 'fail');
  assert.equal(h.model.read().submission.payload.events.filter((event) => event.type === 'automatic-failure').length, 1);
});

test('canceling after pre-test checks preserves the previously saved checklist', () => {
  const h = harness();
  const checks = h.component('05-pre-test-checks.html');
  checks.renderVals().documents[0].toggle();
  checks.renderVals().sections[1].select();
  checks.renderVals().items[0].pass();
  checks.renderVals().goBack();
  const route = h.component('06-select-route.html');
  route.renderVals();
  h.window.DTITestActions.cancelTest('Customer request');
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.checkSections[0].items[0].value, 'True');
  assert.equal(result.checkSections[1].items[0].value, 'Pass');
});

test('canceled result displays recorded checks in selectable tabs', () => {
  const h = harness('?testId=checks-canceled&result=1');
  h.storage.set(h.session.statusKey, JSON.stringify({
    status: 'Canceled', canceledAt: Date.now(),
    checks: { registration: true, insurance: false, status: { 'understanding-stop': 'pass', 'understanding-slow-down': 'na', tires: 'fail' } }
  }));
  const result = h.component('08-review-and-submit.html');
  let view = result.renderVals();
  assert.equal(view.selectedChecksTabId, 'checks-tab-vehicle');
  assert.equal(view.selectedCheckItems[0].value, 'True');
  assert.match(view.selectedCheckItems[0].valueClass, /is-pass/);
  assert.equal(view.selectedCheckItems[1].value, 'False');
  assert.match(view.selectedCheckItems[1].valueClass, /is-fail/);
  view.checkSections[1].select();
  view = result.renderVals();
  assert.equal(view.selectedChecksTabId, 'checks-tab-understanding');
  assert.equal(view.selectedCheckItems[0].value, 'Pass');
  assert.equal(view.selectedCheckItems[1].value, 'N/A');
  assert.equal(view.selectedCheckItems[2].value, 'Not checked');
  assert.doesNotMatch(view.selectedCheckItems[1].valueClass, /is-pass|is-fail/);
  view.checkSections[2].select();
  view = result.renderVals();
  assert.equal(view.selectedCheckItems[0].value, 'Fail');
  assert.match(view.selectedCheckItems[0].valueClass, /is-fail/);
});

test('Review and submitted results show saved pre-test checks, including after working data is cleared', () => {
  for (const fail of [false, true]) {
    const h = harness('?testId=checks-' + (fail ? 'fail' : 'pass'));
    const checks = { registration: true, insurance: false, status: { 'understanding-stop': 'pass', tires: 'na' } };
    h.storage.set(h.session.checksKey, JSON.stringify(checks));
    let record = h.model.create();
    if (fail) record = h.model.recordFailure(record, [h.model.manualFailureReasons[0]]);
    h.model.write({ ...record, reviewAt: record.startedAt });
    const review = h.component('08-review-and-submit.html');
    let view = review.renderVals();
    assert.equal(view.selectedCheckItems[0].value, 'True');
    assert.equal(view.selectedCheckItems[1].value, 'False');
    view.checkSections[1].select();
    assert.equal(review.renderVals().selectedCheckItems[0].value, 'Pass');
    review.renderVals().submitTest();
    assert.deepEqual(JSON.parse(JSON.stringify(h.model.read().submission.payload.preTestChecks)), checks);
    h.storage.delete(h.session.checksKey);
    const result = harness('?testId=checks-' + (fail ? 'fail' : 'pass') + '&result=1', h.storage).component('08-review-and-submit.html');
    view = result.renderVals();
    assert.equal(view.outcome, fail ? 'FAIL' : 'PASS');
    assert.equal(view.selectedCheckItems[0].value, 'True');
    view.checkSections[2].select();
    assert.equal(result.renderVals().selectedCheckItems[0].value, 'N/A');
  }
});

test('Test Errors card is compact only while no errors or failures are recorded', () => {
  const h = harness('?testId=compact-errors');
  const record = h.model.create();
  h.model.write({ ...record, reviewAt: record.startedAt });
  const review = h.component('08-review-and-submit.html');
  assert.match(review.renderVals().evidenceClass, /is-empty/);
  review.renderVals().addError();
  review.renderVals().saveEditor();
  assert.doesNotMatch(review.renderVals().evidenceClass, /is-empty/);

  const failed = harness('?testId=compact-failure');
  const active = failed.model.recordFailure(failed.model.create(), [failed.model.manualFailureReasons[0]]);
  failed.model.write({ ...active, reviewAt: active.startedAt });
  const view = failed.component('08-review-and-submit.html').renderVals();
  assert.equal(view.errorCount, 0);
  assert.doesNotMatch(view.evidenceClass, /is-empty/);
});

test('missing pre-test checks stay unrecorded and corrupt checks report a load error', () => {
  const h = harness('?testId=missing-checks');
  const record = h.model.create();
  h.model.write({ ...record, reviewAt: record.startedAt });
  const review = h.component('08-review-and-submit.html');
  let view = review.renderVals();
  assert.equal(view.selectedCheckItems[0].value, 'Not checked');
  view.submitTest();
  h.storage.set(h.session.checksKey, JSON.stringify({ registration: true }));
  view = harness('?testId=missing-checks&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(view.selectedCheckItems[0].value, 'Not checked', 'A missing submitted snapshot must not use later working data');
  const other = harness('?testId=corrupt-checks');
  other.storage.set(other.session.checksKey, '{invalid');
  view = other.component('08-review-and-submit.html').renderVals();
  assert.equal(view.showLoadError, true);
  assert.match(view.loadErrorMessage, /pre-test checks/);
});

test('Review still lists legacy errors that lack GPS and cannot appear on the timeline', () => {
  const h = harness();
  const record = h.model.create();
  const error = {
    ...h.model.makeLines(record, [h.model.elements[0]], '')[0],
    legacy: true, savedAt: null, points: null, location: null
  };
  h.model.write(h.model.end({ ...record, saved: [error] }));
  const review = h.component('08-review-and-submit.html');
  const view = review.renderVals();
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].locationLabel, 'GPS not captured');
  view.rows[0].openDetails();
  assert.equal(review.renderVals().showErrorDetails, true);
  assert.equal(review.renderVals().errorDetails.timestamp, 'Not captured');
  assert.equal(view.unplottedCount, 1);
});
