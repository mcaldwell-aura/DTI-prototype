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
  assert.equal(form.state.typesError, 'At least one test type required.');
  form.renderVals().typeOptions[0].change();
  assert.equal(form.state.typesError, '');
  form.renderVals().typeOptions[0].change();
  form.saveRoute(submit);
  assert.equal(form.state.typesError, 'At least one test type required.');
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

test('route list sorts by status then name without changing route data', () => {
  const { form } = formHarness();
  form.setState({ sampleRoutes: [
    { name: 'West loop', testTypes: ['Non-commercial', 'Motorcycle'], status: 'Active', recorded: true },
    { name: 'East loop', testTypes: ['Motorcycle'], status: 'Inactive', recorded: false },
    { name: 'West practice', testTypes: ['Non-commercial'], status: 'Inactive', recorded: false }
  ] });
  const view = form.renderVals();
  assert.deepEqual(Array.from(view.routes, (route) => route.name), ['West loop', 'East loop', 'West practice']);
  assert.equal(view.routes[0].testTypes, 'Non-commercial, Motorcycle');
});

test('sort headers toggle and switch columns with case-insensitive name tie-breakers', () => {
  const { form } = formHarness();
  const input = [
    { name: 'zulu', testTypes: ['alpha'], status: 'Inactive', recorded: false },
    { name: 'beta', testTypes: ['Beta'], status: 'Active', recorded: true },
    { name: 'Alpha', testTypes: ['ALPHA'], status: 'Inactive', recorded: false },
    { name: 'charlie', testTypes: ['beta'], status: 'Inactive', recorded: false },
    { name: 'delta', testTypes: ['alpha'], status: 'Active', recorded: true }
  ];
  form.setState({ sampleRoutes: input });
  let view = form.renderVals();
  const names = () => Array.from(form.renderVals().routes, (route) => route.name);
  assert.deepEqual(names(), ['beta', 'delta', 'Alpha', 'charlie', 'zulu']);
  assert.equal(view.statusSort.ariaSort, 'ascending');
  assert.equal(view.nameSort.ariaSort, 'none');
  assert.equal(view.typeSort.ariaSort, 'none');
  view.statusSort.change();
  view = form.renderVals();
  assert.deepEqual(names(), ['Alpha', 'charlie', 'zulu', 'beta', 'delta']);
  assert.equal(view.statusSort.ariaSort, 'descending');
  assert.equal(view.sortMessage, 'Sorted by Status, descending.');
  view.typeSort.change();
  view = form.renderVals();
  assert.deepEqual(names(), ['Alpha', 'delta', 'zulu', 'beta', 'charlie']);
  assert.equal(view.typeSort.ariaSort, 'ascending');
  assert.equal(view.statusSort.ariaSort, 'none');
  view.typeSort.change();
  view = form.renderVals();
  assert.deepEqual(names(), ['beta', 'charlie', 'Alpha', 'delta', 'zulu']);
  assert.equal(view.typeSort.ariaSort, 'descending');
  view.nameSort.change();
  view = form.renderVals();
  assert.deepEqual(names(), ['Alpha', 'beta', 'charlie', 'delta', 'zulu']);
  assert.equal(view.nameSort.ariaSort, 'ascending');
  assert.equal(view.sortMessage, 'Sorted by Route name, ascending.');
  view.nameSort.change();
  assert.deepEqual(names(), ['zulu', 'delta', 'charlie', 'beta', 'Alpha']);
  assert.deepEqual(input.map((route) => route.name), ['zulu', 'beta', 'Alpha', 'charlie', 'delta']);
  assert.equal(form.renderVals().routes[0].canRecord, true);
});

test('route results paginate and clamp the page when the list shrinks', () => {
  const { form } = formHarness();
  form.setState({ sampleRoutes: Array.from({ length: 12 }, (_, i) => ({
    name: 'Route ' + i, testTypes: ['Non-commercial'], status: 'Inactive', recorded: false
  })) });
  let view = form.renderVals();
  assert.equal(view.showPagination, true);
  assert.equal(view.pageLabel, 'Page 1 of 2');
  view.nextPage();
  view = form.renderVals();
  assert.equal(view.pageLabel, 'Page 2 of 2');
  assert.equal(view.routes.length, 2);
  view.nameSort.change();
  view = form.renderVals();
  assert.equal(view.pageLabel, 'Page 1 of 2');
  view.nextPage();
  form.setState({ sampleRoutes: form.state.sampleRoutes.slice(0, 3) });
  view = form.renderVals();
  assert.deepEqual(Array.from(view.routes, (route) => route.name), ['Route 0', 'Route 1', 'Route 2']);
  assert.equal(view.showPagination, false);
  assert.equal(view.pageLabel, 'Page 1 of 1');
});
