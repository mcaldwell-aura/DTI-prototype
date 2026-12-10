const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function formHarness() {
  const storage = new Map();
  const navigations = [];
  class Logic {
    constructor() { this.state = {}; }
    setState(patch, callback) {
      this.state = { ...this.state, ...patch };
      if (callback) callback();
    }
  }
  const window = {
    DTIRouteSession: {
      context: { siteId: 'test-site', siteName: 'Test site' },
      siteUrl: (url) => url
    },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    location: { assign: (url) => navigations.push(url) }
  };
  const document = { getElementById: () => ({ focus() {} }) };
  const html = readFileSync(join(__dirname, '..', '21-route-management.html'), 'utf8');
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const Component = vm.runInNewContext('(function () {' + script + '; return Component; })()', { window, document, URLSearchParams, DCLogic: Logic });
  const form = new Component();
  form.renderVals().openForm();
  form.renderVals().changeName({ currentTarget: { value: 'Demo route' } });
  return { form, storage, navigations };
}

test('requires at least one test type, including after deselecting the last one', () => {
  const { form, navigations } = formHarness();
  const submit = { preventDefault() {} };
  form.saveRoute(submit);
  assert.equal(form.state.typesError, 'At least one Test Type required.');
  form.renderVals().typeOptions[0].change();
  assert.equal(form.state.typesError, '');
  form.renderVals().typeOptions[0].change();
  form.saveRoute(submit);
  assert.equal(form.state.typesError, 'At least one Test Type required.');
  assert.equal(navigations.length, 0);
});

test('multiple test types can be selected, deselected, and saved', () => {
  const { form, storage, navigations } = formHarness();
  form.renderVals().toggleTypes();
  form.renderVals().typeOptions[0].change();
  form.renderVals().typeOptions[1].change();
  form.renderVals().typeOptions[2].change();
  form.renderVals().typeOptions[1].change();
  assert.equal(form.renderVals().typesOpen, true);
  assert.equal(form.renderVals().typesLabel, 'Non-commercial, Three-wheel motorcycle');
  form.saveRoute({ preventDefault() {} });
  const routes = JSON.parse(storage.get('dtiCreatedRoutes:test-site'));
  assert.deepEqual(routes[0].testTypes, ['Non-commercial', 'Three-wheel motorcycle']);
  const url = new URL(navigations[0], 'https://example.test');
  assert.equal(url.searchParams.get('routeTestTypes'), 'Non-commercial, Three-wheel motorcycle');
});
