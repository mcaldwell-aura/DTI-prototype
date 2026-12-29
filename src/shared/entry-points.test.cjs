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
  assert.ok(portal.every(({ label }) => /^(DTI Portal|DTI Admin)/.test(label) || label === 'Test Artifact'));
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

test('motorcycle screens opened directly get the data earlier steps would have saved', () => {
  const open = (screen, search, storage = new Map()) => {
    const window = {
      location: { pathname: '/src/' + screen, search },
      history: { replaceState: (state, title, url) => { window.location.search = url; } },
      sessionStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
    };
    vm.runInNewContext(read(join(root, 'shared', 'route-session.js')), { window, URLSearchParams, Date, Math });
    const session = window.DTIRouteSession;
    const stored = (key) => JSON.parse(storage.get(key) ?? 'null');
    return {
      session, storage, query: new URLSearchParams(window.location.search),
      instance: () => stored(session.instanceKey), acknowledgement: () => stored(session.fieldsKey('Acknowledge'))
    };
  };
  const checks = open('05-motorcycle-pre-test-checks.html', '');
  assert.equal(checks.query.get('testType'), 'mc');
  assert.equal(checks.instance().testType, 'mc');
  assert.equal(checks.acknowledgement().helmetDecision, 'wear');

  const shared = open('04-customer-acknowledgement.html', '?testType=mc&testId=abc&firstName=Sam&lastName=Lee');
  assert.equal(shared.query.get('firstName'), 'Sam');
  assert.ok(shared.query.get('dob'));
  assert.equal(shared.instance().testId, 'abc');
  assert.equal(shared.acknowledgement(), null);

  const saved = new Map(checks.storage);
  saved.set(checks.session.fieldsKey('Acknowledge'), JSON.stringify({ helmetDecision: 'not-wear' }));
  const kept = open('05-motorcycle-pre-test-checks.html', '?' + checks.query, saved);
  assert.equal(kept.acknowledgement().helmetDecision, 'not-wear');

  const other = open('04-verify-customer.html', '?testType=nc');
  assert.equal(other.storage.size, 0);
  assert.equal(other.query.toString(), 'testType=nc');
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

test('portal screens use the shared header instead of sidebar navigation', () => {
  const directory = join(root, 'portal');
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.html') && !['index.html', '21-test-artifact.html'].includes(file))) {
    const html = read(join(directory, name));
    assert.match(html, /<portal-header><\/portal-header>/, name);
    assert.match(html, /src="\.\.\/shared\/portal-header\.js"/, name);
    assert.match(html, /href="\.\.\/shared\/portal-header\.css"/, name);
    assert.doesNotMatch(html, /<nav aria-label="(?:Portal|Admin)"/, name);
  }
});

test('portal pages center their original fitted width directly below the header', () => {
  const directory = join(root, 'portal');
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.html') && !['index.html', '21-test-artifact.html'].includes(file))) {
    const html = read(join(directory, name));
    const script = html.match(/<script id="screen-fit-script">([\s\S]*?)<\/script>/)[1];
    const rootElement = { style: {} };
    const header = { getBoundingClientRect: () => ({ height: 88 }) };
    const document = {
      body: {},
      documentElement: { style: { setProperty() {} } },
      querySelector: (selector) => selector === 'portal-header' ? header : rootElement
    };
    const window = { innerWidth: 1280, innerHeight: 800, addEventListener() {} };
    class Observer { observe() {} }
    vm.runInNewContext(script, { document, window, MutationObserver: Observer, ResizeObserver: Observer });
    const scale = Number(rootElement.style.transform.match(/scale\(([^)]+)\)/)[1]);
    const expectedScale = Math.min((1280 - 32) / 1440, (800 - 32) / 900);
    assert.equal(scale, expectedScale, name);
    assert.equal(rootElement.style.width, '1440px', name);
    assert.ok(Math.abs(parseFloat(rootElement.style.height) * scale - 712) < .01, name);
    assert.equal(rootElement.style.top, '88px', name);
    assert.equal(parseFloat(rootElement.style.left), (1280 - 1440 * scale) / 2, name);
  }
});

test('standalone test artifact includes the checklists and opens print', () => {
  const html = read(join(root, 'portal', '21-test-artifact.html'));
  const context = { window: {} };
  vm.runInNewContext(read(join(root, 'shared', 'pre-test-checks.js')), context);
  const checks = context.window.DTIPreTestChecks;
  for (const [, label] of [...checks.documents, ...checks.checklists.flatMap((section) => section.items)]) {
    assert.ok(html.includes('>' + label + '</td>'), label);
  }
  assert.doesNotMatch(html, /<a\b|<portal-header\b/);
  assert.match(html, /@media print/);
  let handler, printed = false;
  const document = { getElementById: () => ({ addEventListener: (event, fn) => { assert.equal(event, 'click'); handler = fn; } }) };
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { document, window: { print: () => { printed = true; } } });
  handler();
  assert.equal(printed, true);
  assert.match(html, /<th scope="col">Points<\/th>/);
  assert.doesNotMatch(html, /examiner notes/i);
  assert.match(html, /<dt>Auto failure<\/dt><dd>0<\/dd>/);
  assert.match(html, /<dt>Result<\/dt><dd id="sample-result">Pass<\/dd>/);
});

test('test artifact renders every short and long sample error', () => {
  const html = read(join(root, 'portal', '21-test-artifact.html'));
  const script = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g))[1][1];
  for (const [search, expected] of [['', 4], ['?sample=long', 48]]) {
    const makeElement = () => ({
      children: [], textContent: '', className: '',
      appendChild(child) { this.children.push(child); },
      replaceChildren(fragment) { this.children = fragment.children; }
    });
    const elements = Object.fromEntries(['recorded-errors', 'error-count', 'sample-description', 'sample-result']
      .map((id) => [id, makeElement()]));
    const document = {
      getElementById: (id) => elements[id],
      createElement: makeElement,
      createDocumentFragment: makeElement
    };
    vm.runInNewContext(script, { document, window: { location: { search } }, URLSearchParams });
    const rows = elements['recorded-errors'].children;
    assert.equal(rows.length, expected);
    assert.equal(elements['error-count'].textContent, String(expected));
    assert.match(elements['sample-description'].textContent, /fictional/);
    for (const [index, row] of rows.entries()) {
      assert.equal(row.children.length, 4);
      assert.ok(row.children.every((cell) => cell.textContent));
      assert.equal(row.children[2].textContent, ['2', '4', '2', '2'][index % 4]);
    }
    if (search) assert.equal(elements['sample-result'].textContent, 'Quit');
  }
});

test('test detail summary shows the result and numeric auto failures', () => {
  const html = read(join(root, 'portal', '11-test-detail.html'));
  assert.match(html, />Result<\/dt><dd[^>]*>Pass<\/dd>/);
  assert.match(html, />Auto failure<\/dt><dd[^>]*>0<\/dd>/);
  assert.doesNotMatch(html, />Score<\/dt>/);
});

test('portal header follows the requested navigation and marks the active section', () => {
  let Header;
  const menu = { classList: { add(value) { assert.equal(value, 'is-current'); } } };
  let selector, current;
  class Element {
    querySelector(value) {
      selector = value;
      return {
        setAttribute(name, value) { current = [name, value]; },
        closest() { return menu; }
      };
    }
  }
  const context = {
    HTMLElement: Element,
    customElements: { define(name, constructor) { Header = constructor; } },
    location: { pathname: '/portal/20-route-setup.html', search: '' },
    URLSearchParams
  };
  vm.runInNewContext(read(join(root, 'shared', 'portal-header.js')), context);
  const header = new Header();
  header.connectedCallback();
  assert.equal(selector, '.portal-navigation a[href="13-routes.html"]');
  assert.deepEqual(current, ['aria-current', 'page']);
  context.location = { pathname: '/portal/10-dashboard.html', search: '?view=tabs&type=Motorcycle' };
  header.connectedCallback();
  assert.equal(selector, '.portal-navigation a[href="10-dashboard.html?view=tabs"]');
  context.location.search = '?view=tiles&type=Motorcycle';
  header.connectedCallback();
  assert.equal(selector, '.portal-navigation a[href="10-dashboard.html?view=tiles"]');
  assert.ok(header.innerHTML.indexOf('>Dashboard V1</a>') < header.innerHTML.indexOf('>Dashboard V2</a>'));
  assert.ok(header.innerHTML.indexOf('>Dashboard V2</a>') < header.innerHTML.indexOf('>Users</a>'));
  for (const target of ['10-dashboard.html', '12-users.html', '13-routes.html']) {
    assert.match(header.innerHTML, new RegExp(`href="${target}"`));
    assert.ok(existsSync(join(root, 'portal', target)));
  }
  assert.match(header.innerHTML, /disabled[^>]*>Locations<\/button>/);
  for (const label of ['Appointments', 'Reports', 'Queue Dashboard', 'Reception', 'Devices &amp; evidence', 'Scoring rules', 'Offices', 'Audit log']) {
    assert.doesNotMatch(header.innerHTML, new RegExp(label));
  }
});

function dashboardHarness(search = '') {
  class Logic {
    constructor() { this.state = {}; }
    setState(patch) { this.state = { ...this.state, ...patch }; }
  }
  const html = read(join(root, 'portal', '10-dashboard.html'));
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const Component = vm.runInNewContext('(function () {' + script + '; return Component; })()', { DCLogic: Logic, window: { location: { search } }, URLSearchParams });
  return { page: new Component(), html };
}

test('dashboard preserves sample statuses, usernames, and completed test links', () => {
  const { page, html } = dashboardHarness();
  const view = page.renderVals();
  assert.deepEqual(Array.from(view.activeTests, (test) => test.status), ['New', 'In Progress Pre-Road Test', 'In Progress Road Test', 'In Progress Road Test']);
  assert.equal(view.showPausedTable, true);
  assert.equal(view.pausedCount, 3);
  assert.notEqual(view.activeTests[1].tagClass, view.activeTests[2].tagClass);
  assert.deepEqual(Array.from(view.completedTests, (test) => test.id), ['DTI-1031', 'DTI-1036', 'DTI-1034', 'DTI-1030', 'DTI-1027']);
  for (const test of view.completedTests) assert.equal(test.detailUrl, '11-test-detail.html?testId=' + test.id);
  assert.deepEqual(Array.from(view.completedTests.filter((test) => test.canResend), (test) => test.id), ['DTI-1030']);
  assert.deepEqual([...new Set([...view.activeTests, ...view.completedTests].map((test) => test.examiner))], ['malvarez', 'klee2', 'rdiaz']);
  assert.doesNotMatch(html, /Auto failure|Live GPS fleet view/);
  assert.doesNotMatch(html, /Statuses: New, In Progress|Created date for in progress/);
  const tagStyle = html.match(/\.dashboard-tag \{([^}]*)\}/)[1];
  assert.doesNotMatch(tagStyle, /(?:^|;)\s*border\s*:/);
});

test('dashboard filters both tables by location, type, creation date and search', () => {
  const { page } = dashboardHarness();
  let view = page.renderVals();
  assert.equal(view.activeCount, 4);
  assert.equal(view.completedCount, 5);
  view.updateLocation({ target: { value: 'Mesa' } });
  view = page.renderVals();
  assert.deepEqual(Array.from(view.activeTests, (test) => test.id), ['DTI-1040', 'DTI-1043']);
  assert.deepEqual(Array.from(view.completedTests, (test) => test.id), ['DTI-1034', 'DTI-1030']);
  view.updateType({ target: { value: 'Motorcycle' } });
  view = page.renderVals();
  assert.deepEqual(Array.from(view.activeTests, (test) => test.id), ['DTI-1043']);
  assert.equal(view.noCompleted, true);
  view.updateType({ target: { value: 'Commercial' } });
  assert.equal(page.renderVals().noCompleted, true);
  view.clearFilters();
  view = page.renderVals();
  view.updateDate({ target: { value: '2026-10-18' } });
  view = page.renderVals();
  assert.deepEqual(Array.from(view.completedTests, (test) => test.id), ['DTI-1030']);
  assert.equal(view.completedTests[0].ended.startsWith('Oct 19'), true);
  view.updateSearch({ target: { value: '  CHRIS ' } });
  assert.equal(page.renderVals().completedCount, 1);
  page.renderVals().updateSearch({ target: { value: 'dti-1027' } });
  assert.equal(page.renderVals().noCompleted, true);
  page.renderVals().clearFilters();
  view = page.renderVals();
  assert.equal(view.date, '');
  assert.equal(view.search, '');
  assert.equal(view.activeCount, 4);
  assert.equal(view.completedCount, 5);
});

test('tabbed dashboard filters each table by the selected test type', () => {
  const { page } = dashboardHarness('?view=tabs&type=Three-wheel%20Motorcycle');
  let view = page.renderVals();
  assert.equal(view.showTabs, true);
  assert.equal(view.showTypeFilter, false);
  assert.equal(view.noActive, true);
  assert.deepEqual(Array.from(view.pausedTests, (test) => test.id), ['DTI-1037']);
  assert.equal(view.noCompleted, true);
  assert.equal(view.tabs.find((tab) => tab.current === 'page').label, 'Three-wheel Motorcycle (1)');
  view.updateLocation({ target: { value: 'Mesa' } });
  assert.equal(page.renderVals().noPaused, true);
  page.renderVals().clearFilters();
  assert.equal(page.renderVals().pausedCount, 1);
});

test('tile dashboard opens a test type and filters every table', () => {
  const { page: landingPage, html } = dashboardHarness('?view=tiles');
  const landing = landingPage.renderVals();
  assert.equal(landing.showTiles, true);
  assert.equal(landing.showTables, false);
  assert.doesNotMatch(html, /dashboard-tile-stats/);
  assert.deepEqual(Array.from(landing.typeOptions, (option) => option.name), ['Non-commercial', 'Motorcycle', 'Three-wheel Motorcycle', 'Commercial']);
  for (const option of landing.typeOptions) {
    const expectedIcon = { 'Non-commercial': 'isCar', Motorcycle: 'isMotorcycle', 'Three-wheel Motorcycle': 'isThreeWheel', Commercial: 'isTruck' }[option.name];
    assert.deepEqual(['isCar', 'isMotorcycle', 'isThreeWheel', 'isTruck'].filter((key) => option[key]), [expectedIcon]);
  }
  const { page } = dashboardHarness('?view=tiles&type=Non-commercial');
  let view = page.renderVals();
  assert.equal(view.showTypeDashboard, true);
  assert.equal(view.title, 'Non-commercial tests');
  assert.equal(view.showPausedTable, true);
  assert.deepEqual(Array.from(view.activeTests, (test) => test.status), ['New', 'In Progress Pre-Road Test', 'In Progress Road Test']);
  assert.equal(view.pausedCount, 2);
  assert.ok(view.pausedTests.every((test) => test.status === 'Paused'));
  view.updateLocation({ target: { value: 'Mesa' } });
  view = page.renderVals();
  assert.deepEqual(Array.from(view.pausedTests, (test) => test.id), ['DTI-1038']);
  assert.deepEqual(Array.from(view.completedTests, (test) => test.id), ['DTI-1034', 'DTI-1030']);
  view.updateSearch({ target: { value: 'no match' } });
  view = page.renderVals();
  assert.equal(view.noPaused, true);
  assert.equal(view.noActive, true);
  assert.equal(view.noCompleted, true);
});

test('Add user opens and closes its sample dialog', () => {
  class Logic {}
  let open = false;
  const dialog = { showModal() { open = true; }, close() { open = false; } };
  const document = { getElementById: (id) => { assert.equal(id, 'add-user-dialog'); return dialog; } };
  const html = read(join(root, 'portal', '12-users.html'));
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const Component = vm.runInNewContext('(function () {' + script + '; return Component; })()', { DCLogic: Logic, document });
  const view = new Component().renderVals();
  view.openAddUser();
  assert.equal(open, true);
  view.closeAddUser();
  assert.equal(open, false);
  view.openAddUser();
  let prevented = false;
  view.closeOnEscape({ key: 'Escape', preventDefault() { prevented = true; } });
  assert.equal(open, false);
  assert.equal(prevented, true);
  assert.match(html, /Sample only\. Adding users is not available in this prototype/);
});

test('portal test detail switches between the pre-test check sections', () => {
  class Logic {
    constructor() { this.state = {}; }
    setState(patch, callback) { this.state = { ...this.state, ...patch }; if (callback) callback(); }
  }
  let focused = '';
  const context = vm.createContext({ window: { location: { search: '' } }, URLSearchParams, DCLogic: Logic, document: { getElementById: (id) => ({ focus: () => { focused = id; } }) } });
  vm.runInContext(read(join(root, 'shared', 'pre-test-checks.js')), context);
  const html = read(join(root, 'portal', '11-test-detail.html'));
  const errorsTable = html.match(/<sc-raw-table id="portal-errors-table"[\s\S]*?<\/sc-raw-table>/)[0];
  assert.match(errorsTable, />Error<\/sc-raw-th>[\s\S]*?>Points<\/sc-raw-th>[\s\S]*?>Severity<\/sc-raw-th>/);
  assert.match(errorsTable, /\{\{error\.label\}\}<\/sc-raw-td><sc-raw-td>\{\{error\.points\}\}<\/sc-raw-td>/);
  const script = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
  const Component = vm.runInContext('(function () {' + script + '; return Component; })()', context);
  const page = new Component();
  let view = page.renderVals();
  assert.equal(view.testId, 'DTI-1031');
  for (const id of ['DTI-1031', 'DTI-1036', 'DTI-1034', 'DTI-1030', 'DTI-1027']) {
    context.window.location.search = '?testId=' + id;
    assert.equal(page.renderVals().testId, id);
  }
  context.window.location.search = '?testId=invalid';
  assert.equal(page.renderVals().testId, 'Invalid test ID');
  assert.equal(view.errorCount, 12);
  assert.equal(view.errorsPage.show, true);
  assert.equal(view.errorsPage.rows.length, 10);
  assert.ok(view.errorsPage.rows.every((error) => Number.isInteger(error.points) && error.points > 0));
  assert.equal(view.errorsPage.rows[0].points, 2);
  assert.equal(view.errorsPage.rows[1].points, 4);
  view.errorsPage.next();
  view = page.renderVals();
  assert.equal(view.errorsPage.label, 'Page 2 of 2');
  assert.equal(view.errorsPage.rows.length, 2);
  assert.ok(view.errorsPage.rows.every((error) => Number.isInteger(error.points) && error.points > 0));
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
