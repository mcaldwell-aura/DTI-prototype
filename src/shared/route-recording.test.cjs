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
