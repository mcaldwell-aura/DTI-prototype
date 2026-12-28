const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');

function harness(search = '', storage = new Map()) {
  const navigations = [];
  let failingKey = null;
  class Logic {
    constructor() { this.state = {}; }
    setState(patch) { this.state = { ...this.state, ...patch }; }
  }
  const window = {
    location: { search, assign: (url) => navigations.push(url) },
    crypto: { randomUUID },
    sessionStorage: {
      get length() { return storage.size; },
      key: (i) => [...storage.keys()][i],
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (key === failingKey) throw new Error('Mock storage write failure');
        storage.set(key, value);
      }
    }
  };
  const context = vm.createContext({ window, URLSearchParams, Date, DCLogic: Logic });
  for (const script of ['route-session.js', 'test-actions.js', 'customer-lookup.js']) {
    vm.runInContext(readFileSync(join(__dirname, script), 'utf8'), context);
  }
  const load = (file) => {
    const html = readFileSync(join(__dirname, '..', file), 'utf8');
    const code = html.match(/<script type="text\/x-dc"[^>]*>([\s\S]*?)<\/script>/)[1];
    const Component = vm.runInContext('(function () {' + code + '; return Component; })()', context);
    return new Component();
  };
  return { component: load('03-start-walk-in-test.html'), load, window, lookup: window.DTICustomerLookup, navigations, storage, failWritesFor: (key) => { failingKey = key; } };
}
const change = (component, action, value) => component.renderVals()[action]({ currentTarget: { value } });
const type = (component, action, value) => {
  const target = { value };
  component.renderVals()[action]({ currentTarget: target });
  return target.value;
};
function fill(component) {
  change(component, 'changeType', 'nc');
  change(component, 'updateDl', 'D12345678');
  change(component, 'updateDob', '03/14/2007');
}

test('returning from customer verification prefills the lookup fields', () => {
  const h = harness('?returnToTest=1&testId=existing&testType=nc&dlId=D12345678&dob=2007-03-14');
  const view = h.component.renderVals();
  assert.equal(view.type, 'nc');
  assert.equal(view.dlValue, 'D12345678');
  assert.equal(view.dobValue, '03/14/2007');
  assert.equal(h.storage.size, 0);
  assert.equal(h.navigations.length, 0);
});

test('motorcycle lookup creates a motorcycle test and retains the type when returning', () => {
  const h = harness('?examinerFirstName=Taylor&examinerMiddleName=R&examinerLastName=Lane');
  fill(h.component);
  change(h.component, 'changeType', 'mc');
  h.component.renderVals().searchMax();
  assert.equal(h.component.renderVals().createDisabled, false);
  h.component.renderVals().createTest();
  const next = new URL(h.navigations[0], 'http://localhost');
  assert.equal(next.searchParams.get('testType'), 'mc');
  assert.equal(next.searchParams.get('examinerFirstName'), 'Taylor');
  assert.equal(next.searchParams.get('examinerMiddleName'), 'R');
  assert.equal(next.searchParams.get('examinerLastName'), 'Lane');
  assert.equal(JSON.parse(h.storage.get('dtiTestInstance:' + next.searchParams.get('testId'))).testType, 'mc');
  const returned = harness('?returnToTest=1&testType=mc&dlId=D12345678&dob=2007-03-14');
  assert.equal(returned.component.renderVals().type, 'mc');
});

test('lookup displays the selected site and returns to the same site', () => {
  const view = harness('?siteId=tucson&location=Tucson&testId=demo').component.renderVals();
  assert.equal(view.siteName, 'Tucson');
  const home = new URL(view.homeUrl, 'http://localhost');
  assert.equal(home.pathname, '/02-start-a-test.html');
  assert.equal(home.searchParams.get('siteId'), 'tucson');
  assert.equal(home.searchParams.get('location'), 'Tucson');
  assert.equal(home.searchParams.has('testId'), false);
});

test('eligible lookup finds the customer without navigating until Create test is selected', () => {
  const h = harness('?testId=demo-test&siteId=east-demo&appointmentDate=2026-11-16&cameraConnected=false');
  const c = h.component;
  assert.equal(c.renderVals().searchDisabled, true);
  c.renderVals().searchMax();
  assert.equal(h.navigations.length, 0);
  assert.equal(c.renderVals().createDisabled, true);
  fill(c);
  assert.equal(c.renderVals().searchDisabled, false);
  change(c, 'updateDl', ' d87654321 ');
  c.renderVals().createTest();
  assert.equal(h.navigations.length, 0);
  c.renderVals().searchMax();
  const found = c.renderVals();
  assert.equal(h.navigations.length, 0);
  assert.equal(h.storage.size, 0);
  assert.equal(found.matchedName, 'Jordan M. Reyes Jr.');
  assert.equal(found.createDisabled, false);
  assert.equal(found.showResume, false);
  assert.equal(found.searchDisabled, false);
  found.createTest();
  assert.equal(h.navigations.length, 1);
  const next = new URL(h.navigations[0], 'http://localhost');
  assert.equal(next.pathname, '/04-verify-customer.html');
  assert.equal(next.searchParams.get('customerId'), 'DTI-C-20482');
  assert.equal(next.searchParams.get('middleName'), 'Morgan');
  assert.equal(next.searchParams.get('dlId'), 'D87654321');
  assert.equal(next.searchParams.get('testType'), 'nc');
  const testId = next.searchParams.get('testId');
  assert.notEqual(testId, 'demo-test');
  const record = JSON.parse(h.storage.get('dtiTestInstance:' + testId));
  assert.equal(record.customerId, 'DTI-C-20482');
  assert.equal(record.status, 'New');
  assert.equal(record.testType, 'nc');
  assert.match(next.searchParams.get('customerImage'), /^data:image\/svg\+xml,/);
  assert.equal(next.searchParams.get('siteId'), 'east-demo');
  assert.equal(next.searchParams.get('appointmentDate'), '2026-11-16');
  assert.equal(next.searchParams.get('cameraConnected'), 'false');
});

test('SSN lookup finds one customer but never puts the search SSN into the customer response or navigation URL', () => {
  const h = harness();
  fill(h.component);
  change(h.component, 'changeMethod', 'ssn');
  change(h.component, 'updateSsn', '90000123');
  assert.equal(h.component.renderVals().searchDisabled, true);
  change(h.component, 'updateSsn', '900001234');
  h.component.renderVals().searchMax();
  h.component.renderVals().createTest();
  assert.equal(h.navigations.length, 1);
  assert.equal(h.navigations[0].includes('900001234'), false);
  assert.equal(h.navigations[0].toLowerCase().includes('ssn'), false);
  const result = h.lookup.search({ method: 'ssn', identifier: '900001234', dob: '03/14/2007', testType: 'nc', scenario: 'eligible' });
  assert.equal(result.customer.customerId, 'DTI-C-20481');
  assert.equal('demoSsn' in result.customer, false);
});

test('no match and connection errors stay on lookup, are distinct, and can be corrected and retried', () => {
  const h = harness();
  const c = h.component;
  fill(c);
  change(c, 'updateDl', 'D00000000');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().showNoRecord, true);
  assert.equal(c.renderVals().showToast, false);
  assert.equal(c.renderVals().createDisabled, true);
  assert.equal(c.renderVals().showResume, false);
  assert.equal(h.navigations.length, 0);
  change(c, 'updateDl', 'D12345678');
  assert.equal(c.renderVals().showNoRecord, false);
  change(c, 'updateDob', '03/15/2007');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().showNoRecord, true);
  change(c, 'updateDob', '03/14/2007');
  change(c, 'changeScenario', 'connection-error');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().toastMessage, 'Connection error occurred. Please check the connection status and try again.');
  assert.equal(c.renderVals().showNoRecord, false);
  assert.equal(c.renderVals().createDisabled, true);
  assert.equal(c.renderVals().showResume, false);
  assert.equal(h.navigations.length, 0);
  c.renderVals().dismissToast();
  assert.equal(c.renderVals().showToast, false);
  change(c, 'changeScenario', 'no-record');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().showNoRecord, true);
  change(c, 'changeScenario', 'eligible');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().createDisabled, false);
  assert.equal(h.navigations.length, 0);
});

test('New, In Progress, or same-day completed tests show a message, keep Create disabled, and do not offer Resume', () => {
  for (const scenario of ['new', 'in-progress', 'failed-today', 'passed-today']) {
    const h = harness();
    const c = h.component;
    fill(c);
    change(c, 'changeScenario', scenario);
    c.renderVals().searchMax();
    const view = c.renderVals();
    assert.equal(h.navigations.length, 0, scenario);
    assert.equal(view.searchDisabled, false, scenario);
    assert.equal(view.showCreate, true, scenario);
    assert.equal(view.createDisabled, true, scenario);
    assert.equal(view.showResume, false, scenario);
    const completedToday = scenario.endsWith('-today');
    assert.equal(view.eligibilityMessages.length, 1);
    assert.equal(view.eligibilityMessages[0].text, completedToday
      ? 'Customer has completed this test today and cannot retake.'
      : 'Customer found: Jordan A. Reyes. A Non-commercial road test already exists for this customer.');
    view.createTest();
    view.resumeTest();
    assert.equal(h.navigations.length, 0);
    change(c, 'updateDob', '03/14/2007');
    assert.equal(c.renderVals().eligibilityMessages.length, 0);
    assert.equal(c.renderVals().searchDisabled, false);
  }
});

test('a previous-day failure allows Create test and shows the green customer result', () => {
  const h = harness();
  const c = h.component;
  fill(c);
  change(c, 'changeScenario', 'failed-earlier');
  c.renderVals().searchMax();
  const retake = c.renderVals();
  assert.equal(h.navigations.length, 0);
  assert.equal(retake.showCustomerMatch, true);
  assert.equal(retake.createDisabled, false);
  assert.equal(retake.matchedName, 'Jordan A. Reyes');
  retake.createTest();
  assert.equal(h.navigations.length, 1);
});

test('a Paused lookup shows Resume instead of Create and only saves and navigates upon resume', () => {
  const h = harness('?testId=new-demo-test');
  const c = h.component;
  fill(c);
  change(c, 'changeScenario', 'paused');
  c.renderVals().searchMax();
  const view = c.renderVals();
  assert.equal(h.navigations.length, 0);
  assert.equal(h.storage.size, 0);
  assert.equal(view.searchDisabled, false);
  assert.equal(view.showCreate, false);
  assert.equal(view.showResume, true);
  assert.equal(view.pausedMessage, 'Customer found: Jordan A. Reyes. A paused Non-commercial road test exists for this customer. Resume to continue.');
  change(c, 'updateDob', '03/14/2007');
  assert.equal(c.renderVals().showResume, false, 'Changing the lookup clears the result');
  c.renderVals().resumeTest();
  assert.equal(h.navigations.length, 0);
  c.renderVals().searchMax();
  c.renderVals().resumeTest();
  const saved = JSON.parse(h.storage.get('dtiTestInstance:DTI-0987'));
  assert.equal(saved.status, 'In Progress');
  assert.match(saved.resumedTimestamp, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} (AM|PM)$/);
  const next = new URL(h.navigations[0], 'http://localhost');
  assert.equal(next.pathname, '/04-verify-customer.html');
  assert.equal(next.searchParams.get('testId'), 'DTI-0987');
  assert.equal(next.searchParams.get('customerId'), 'DTI-C-20481');
});

test('changing any lookup input invalidates the previously matched customer', () => {
  for (const edit of [
    (c) => change(c, 'updateDl', 'D87654321'),
    (c) => change(c, 'updateDob', '03/15/2007'),
    (c) => change(c, 'changeScenario', 'paused'),
    (c) => change(c, 'changeType', ''),
    (c) => change(c, 'changeMethod', 'ssn')
  ]) {
    const h = harness();
    const c = h.component;
    fill(c);
    c.renderVals().searchMax();
    assert.equal(c.renderVals().createDisabled, false);
    edit(c);
    const view = c.renderVals();
    assert.equal(view.showCustomerMatch, false);
    assert.equal(view.createDisabled, true);
    view.createTest();
    assert.equal(h.navigations.length, 0);
  }
});

test('lookup fields require a 9-character DL ID, add DOB slashes, and mask SSN digits with dashes', () => {
  const h = harness();
  const c = h.component;
  change(c, 'changeType', 'nc');
  assert.equal(type(c, 'updateDob', '03'), '03/');
  assert.equal(type(c, 'updateDob', '03/1'), '03/1');
  assert.equal(type(c, 'updateDob', '03/14'), '03/14/');
  assert.equal(type(c, 'updateDob', '03/14'), '03/14');
  assert.equal(type(c, 'updateDob', '03/1'), '03/1');
  assert.equal(type(c, 'updateDob', '0314200799'), '03/14/2007');
  assert.equal(type(c, 'updateDl', 'd1234-5678x'), 'D12345678');
  assert.equal(c.renderVals().searchDisabled, false);
  type(c, 'updateDl', 'D1234567');
  assert.equal(c.renderVals().searchDisabled, true);
  change(c, 'changeMethod', 'ssn');
  let shown = '';
  for (const digit of '900001234') shown = type(c, 'updateSsn', shown + digit);
  assert.equal(shown, '***-**-****');
  assert.equal(c.renderVals().ssnDisplay, '***-**-****');
  assert.equal(c.state.ssnValue, '900001234');
  assert.equal(c.renderVals().searchDisabled, false);
  shown = type(c, 'updateSsn', '***-**-***');
  assert.equal(c.state.ssnValue, '90000123');
  assert.equal(type(c, 'updateSsn', shown + '4'), '***-**-****');
  c.renderVals().searchMax();
  assert.equal(c.renderVals().createDisabled, false);
});

test('eligibility matches customer and test type, uses the local completed date, ignores site, and reports both blockers', () => {
  const { lookup } = harness();
  const today = new Date(2026, 10, 16, 0, 1);
  const base = { customerId: 'demo-customer', testType: 'nc', siteId: 'another-site' };
  for (const status of ['New', 'In Progress']) {
    assert.equal(lookup.blockers(base.customerId, 'nc', [{ ...base, status }], today).length, 1);
  }
  assert.equal(lookup.blockers(base.customerId, 'nc', [{ ...base, status: 'Paused' }], today).length, 0);
  const tests = [
    { ...base, status: 'In Progress' },
    { ...base, status: 'Fail', completedDate: '2026-11-16' }
  ];
  assert.equal(lookup.blockers(base.customerId, 'nc', tests, today).length, 2);
  const nonBlocking = [
    { ...base, customerId: 'another-customer', status: 'New' },
    { ...base, testType: 'other-test', status: 'In Progress' },
    { ...base, status: 'Pass', completedDate: '2026-11-15' },
    { ...base, status: 'Fail', completedDate: '2026-11-15' },
    { ...base, status: 'Fail', completedDate: '2026-11-17' }
  ];
  assert.equal(lookup.blockers(base.customerId, 'nc', nonBlocking, today).length, 0);
  assert.equal(lookup.blockers(base.customerId, 'nc', [{ ...base, status: 'Fail', completedDate: '2026-11-16' }], new Date(2026, 10, 16, 23, 59)).length, 1);
  assert.equal(lookup.blockers(base.customerId, 'nc', [{ ...base, status: 'Fail', completedDate: '2026-11-16' }], new Date(2026, 10, 17, 0, 0)).length, 0);
});

test('Search validates dates and reports a missing test type only after a valid lookup is submitted', () => {
  const h = harness();
  const c = h.component;
  assert.equal(h.lookup.validDob('11/16/2026', new Date(2026, 10, 16)), true);
  assert.equal(h.lookup.validDob('11/17/2026', new Date(2026, 10, 16)), false);
  assert.equal(h.lookup.validDob('02/29/2024'), true);
  assert.equal(h.lookup.validDob('02/29/2025'), false);
  change(c, 'updateDl', 'D12345678');
  change(c, 'updateDob', '12/31/9999');
  assert.equal(c.renderVals().searchDisabled, true);
  assert.equal(c.renderVals().invalidDob, true);
  change(c, 'updateDob', '03/14/2007');
  assert.equal(c.renderVals().searchDisabled, false);
  c.renderVals().searchMax();
  const view = c.renderVals();
  assert.equal(view.showTypeError, true);
  assert.equal(view.showCustomerMatch, false);
  assert.equal(view.createDisabled, true);
});

test('creation failure shows the red toast without saving or navigating', () => {
  const { component: c, navigations, storage } = harness();
  fill(c);
  change(c, 'changeScenario', 'creation-error');
  c.renderVals().searchMax();
  c.renderVals().createTest();
  const view = c.renderVals();
  assert.equal(view.toastMessage, 'An error occurred while creating the test. Please restart the app and try again.');
  assert.equal(storage.size, 0);
  assert.equal(navigations.length, 0);
});

test('eligible lookup starts a new test despite existing and paused instances, while paused lookup restores the saved test', () => {
  const walkIn = harness('?siteId=west-phoenix&appointmentDate=2026-11-16');
  fill(walkIn.component);
  walkIn.component.renderVals().searchMax();
  walkIn.component.renderVals().createTest();
  const query = walkIn.navigations[0].split('?')[1];
  const duplicate = harness('?siteId=east-demo', walkIn.storage);
  fill(duplicate.component);
  duplicate.component.renderVals().searchMax();
  assert.equal(duplicate.component.renderVals().createDisabled, false);
  assert.equal(duplicate.component.renderVals().eligibilityMessages.length, 0);
  duplicate.component.renderVals().createTest();
  const secondQuery = duplicate.navigations[0].split('?')[1];
  assert.notEqual(new URLSearchParams(secondQuery).get('testId'), new URLSearchParams(query).get('testId'));
  const verification = harness('?' + query, walkIn.storage);
  const page = verification.load('04-verify-customer.html');
  page.renderVals().toggleVerification();
  page.renderVals().takePicture();
  page.renderVals();
  assert.equal(verification.window.DTITestActions.pauseTest('Taking a break'), null);
  const otherSite = harness('?siteId=east-demo', walkIn.storage);
  fill(otherSite.component);
  otherSite.component.renderVals().searchMax();
  assert.equal(otherSite.component.renderVals().createDisabled, false);
  assert.equal(otherSite.component.renderVals().showResume, false);
  change(otherSite.component, 'changeScenario', 'paused');
  otherSite.component.renderVals().searchMax();
  assert.equal(otherSite.component.renderVals().showResume, true);
  otherSite.component.renderVals().resumeTest();
  assert.equal(otherSite.navigations[0].split('?')[1], query);
  const resumed = harness('?' + query, walkIn.storage);
  const saved = JSON.parse(resumed.storage.get(resumed.window.DTIRouteSession.statusKey));
  assert.equal(saved.status, 'In Progress');
  assert.match(saved.resumedTimestamp, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} (AM|PM)$/);
  assert.equal(resumed.load('04-verify-customer.html').renderVals().canContinue, true);
});

test('lookup scenarios are not overridden by unrelated saved test statuses', () => {
  const h = harness();
  const customer = h.lookup.search({ method: 'dl', identifier: 'D12345678', dob: '03/14/2007', testType: 'nc', scenario: 'eligible' }).customer;
  for (const status of ['New', 'In Progress', 'Paused', 'Fail', 'Pass']) {
    h.storage.set('dtiTestInstance:' + status, JSON.stringify({
      testId: status, customerId: customer.customerId, testType: 'nc', status,
      completedDate: new Date().toISOString().slice(0, 10)
    }));
  }
  for (const scenario of ['eligible', 'failed-earlier', 'creation-error']) {
    change(h.component, 'changeScenario', scenario);
    fill(h.component);
    h.component.renderVals().searchMax();
    assert.equal(h.component.renderVals().createDisabled, false, scenario);
    assert.equal(h.component.renderVals().showResume, false, scenario);
  }
  change(h.component, 'changeScenario', 'paused');
  h.component.renderVals().searchMax();
  assert.equal(h.component.renderVals().showResume, true);
  assert.equal(h.component.renderVals().eligibilityMessages.length, 0);
  for (const scenario of ['new', 'in-progress', 'failed-today', 'passed-today']) {
    change(h.component, 'changeScenario', scenario);
    h.component.renderVals().searchMax();
    assert.equal(h.component.renderVals().createDisabled, true, scenario);
    assert.equal(h.component.renderVals().showResume, false, scenario);
    assert.equal(h.component.renderVals().eligibilityMessages.length, 1, scenario);
  }
  assert.equal(h.storage.size, 5);
});

test('paused list includes only tests created and paused today at the current location', () => {
  const h = harness();
  const today = new Date(2026, 10, 16, 15, 30, 45);
  const created = new Date(2026, 10, 16, 9, 2).getTime();
  const paused = new Date(2026, 10, 16, 15, 4).getTime();
  const yesterday = new Date(2026, 10, 15, 12).getTime();
  function add(id, site, status, createdAt, pausedAt) {
    const query = new URLSearchParams({ testId: id, customerId: id, firstName: 'Jordan', lastName: 'Reyes', testType: 'nc', siteId: site }).toString();
    h.storage.set('dtiTestInstance:' + id, JSON.stringify({ testId: id, customerId: id, testType: 'nc', status, createdAt, verificationQuery: query }));
    h.storage.set('dtiTestStatus:' + h.window.DTIRouteSession.scopeFor(new URLSearchParams(query)), JSON.stringify({ status, pausedAt }));
  }
  add('matching', 'west-phoenix', 'Paused', created, paused);
  add('other-location', 'east-demo', 'Paused', created, paused);
  add('older-creation', 'west-phoenix', 'Paused', yesterday, paused);
  add('older-pause', 'west-phoenix', 'Paused', created, yesterday);
  add('resumed', 'west-phoenix', 'In Progress', created, paused);
  const tests = h.lookup.listPaused('west-phoenix', today);
  assert.equal(tests.length, 1);
  assert.equal(tests[0].testId, 'matching');
  assert.equal(tests[0].customer, 'Jordan Reyes');
  assert.equal(tests[0].testLabel, 'Non-commercial road test');
  assert.equal(tests[0].startedTime, '09:02 AM');
  assert.equal(tests[0].pausedTime, '03:04 PM');
  assert.equal(h.lookup.formatTimestamp(today.getTime()), '11/16/2026 03:30:45 PM');
});

function findResumable(screen) {
  let view = screen.renderVals();
  while (!view.tests.some((row) => row.resumable) && !view.nextDisabled) {
    view.nextPage();
    view = screen.renderVals();
  }
  return view.tests.find((row) => row.resumable);
}

test('paused list resumes the saved instance and restores pre-road fields', () => {
  const start = harness('?siteId=east-demo');
  fill(start.component);
  start.component.renderVals().searchMax();
  start.component.renderVals().createTest();
  const query = start.navigations.pop().split('?')[1];
  const verify = harness('?' + query, start.storage);
  const customer = verify.load('04-verify-customer.html');
  customer.renderVals().toggleVerification();
  customer.renderVals().takePicture();
  customer.renderVals();
  assert.equal(verify.window.DTITestActions.pauseTest('Taking a break'), null);
  assert.match(verify.navigations.pop(), /^02-start-a-test\.html\?paused=examiner&siteId=east-demo$/);
  const list = harness('?siteId=east-demo', start.storage);
  const screen = list.load('02a-on-hold.html');
  const saved = findResumable(screen);
  assert.equal(saved.customer, 'Jordan Avery Reyes');
  saved.resume();
  assert.equal(list.navigations.pop(), '04-verify-customer.html?' + query);
  const resumed = harness('?' + query, start.storage);
  const record = JSON.parse(resumed.storage.get(resumed.window.DTIRouteSession.statusKey));
  assert.equal(record.status, 'In Progress');
  assert.match(record.resumedTimestamp, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} (AM|PM)$/);
  assert.equal(resumed.load('04-verify-customer.html').renderVals().canContinue, true);
  assert.equal(list.lookup.listPaused('east-demo').length, 0);
});

test('paused list reports load errors and refuses stale resume actions', () => {
  const h = harness();
  h.storage.set('dtiTestInstance:invalid', '{');
  const failed = h.load('02a-on-hold.html').renderVals();
  assert.equal(failed.showError, true);
  assert.equal(failed.showTests, false);
  h.storage.delete('dtiTestInstance:invalid');
  fill(h.component);
  h.component.renderVals().searchMax();
  h.component.renderVals().createTest();
  const query = h.navigations.pop().split('?')[1];
  const verify = harness('?' + query, h.storage);
  verify.load('04-verify-customer.html').renderVals();
  verify.window.DTITestActions.pauseTest('Break');
  const screen = h.load('02a-on-hold.html');
  const row = findResumable(screen);
  h.storage.delete('dtiTestInstance:' + row.testId);
  row.resume();
  assert.equal(h.navigations.length, 0);
  assert.match(screen.renderVals().errorMessage, /no longer available/);
});

test('a failed resume remains available to retry', () => {
  const h = harness();
  fill(h.component);
  h.component.renderVals().searchMax();
  h.component.renderVals().createTest();
  const query = h.navigations.pop().split('?')[1];
  const verify = harness('?' + query, h.storage);
  verify.load('04-verify-customer.html').renderVals();
  verify.window.DTITestActions.pauseTest('Break');
  const screen = h.load('02a-on-hold.html');
  h.failWritesFor(verify.window.DTIRouteSession.statusKey);
  findResumable(screen).resume();
  assert.equal(h.navigations.length, 0);
  assert.match(screen.renderVals().errorMessage, /Unable to resume/);
  assert.equal(h.lookup.listPaused('west-phoenix').length, 1);
  h.failWritesFor(null);
  findResumable(screen).resume();
  assert.match(h.navigations.pop(), /^04-verify-customer\.html\?/);
  assert.equal(h.lookup.listPaused('west-phoenix').length, 0);
});

test('paused list displays sample rows without saving or offering to resume them', () => {
  const h = harness();
  const screen = h.load('02a-on-hold.html');
  const view = screen.renderVals();
  assert.equal(view.showTests, true);
  assert.equal(view.tests.length, 10);
  assert.equal(view.showPagination, true);
  assert.equal(view.pageLabel, 'Page 1 of 2');
  view.nextPage();
  const rows = [...view.tests, ...screen.renderVals().tests];
  assert.equal(rows.length, 11);
  assert.ok(rows.every((row) => row.isSample && !row.resumable && !row.resume));
  assert.ok(rows.every((row) => /^Sample - DEMO-/.test(row.detail)));
  assert.equal(h.storage.size, 0);
});

test('paused list sorts underlying timestamps and keeps the direction when filtering or clearing', () => {
  const screen = harness().load('02a-on-hold.html');
  screen.tests = [
    { customer: 'Noon', testLabel: 'Commercial', createdAt: new Date(2026, 10, 16, 12, 0).getTime() },
    { customer: 'Morning', testLabel: 'Commercial', createdAt: new Date(2026, 10, 16, 8, 55).getTime() },
    { customer: 'Midnight', testLabel: 'Other', createdAt: new Date(2026, 10, 16, 0, 10).getTime() },
    { customer: 'Later', testLabel: 'Commercial', createdAt: new Date(2026, 10, 16, 9, 30).getTime() }
  ];
  screen.sampleTests = [];
  let view = screen.renderVals();
  assert.deepEqual(Array.from(view.tests, (row) => row.customer), ['Midnight', 'Morning', 'Later', 'Noon']);
  assert.deepEqual(Array.from(view.testTypes, (type) => type.label), ['Commercial', 'Other']);
  assert.equal(view.sortDirection, 'ascending');
  view.toggleSort();
  change(screen, 'changeFilter', 'Commercial');
  view = screen.renderVals();
  assert.deepEqual(Array.from(view.tests, (row) => row.customer), ['Noon', 'Later', 'Morning']);
  assert.equal(view.sortDirection, 'descending');
  assert.equal(view.resultMessage, 'Showing 3 of 4 paused tests');
  change(screen, 'changeFilter', 'Missing');
  view = screen.renderVals();
  assert.equal(view.showEmpty, true);
  assert.equal(view.resultMessage, 'Showing 0 of 4 paused tests');
  view.clearFilter();
  view = screen.renderVals();
  assert.equal(view.filter, '');
  assert.equal(view.showEmpty, false);
  assert.equal(view.tests[0].customer, 'Noon');
});

test('paused list paginates filtered results and resets or clamps the page', () => {
  const screen = harness().load('02a-on-hold.html');
  screen.tests = Array.from({ length: 23 }, (_, i) => ({
    customer: String(i), testLabel: i < 12 ? 'Commercial' : 'Other', createdAt: i
  }));
  screen.sampleTests = [];
  let view = screen.renderVals();
  assert.equal(view.tests.length, 10);
  assert.equal(view.pageLabel, 'Page 1 of 3');
  assert.equal(view.resultMessage, 'Showing 10 of 23 paused tests');
  assert.equal(view.previousDisabled, true);
  view.nextPage();
  view = screen.renderVals();
  assert.equal(view.tests[0].customer, '10');
  view.nextPage();
  view = screen.renderVals();
  assert.equal(view.tests.length, 3);
  assert.equal(view.nextDisabled, true);
  assert.equal(view.resultMessage, 'Showing 3 of 23 paused tests');
  change(screen, 'changeFilter', 'Commercial');
  view = screen.renderVals();
  assert.equal(view.pageLabel, 'Page 1 of 2');
  view.nextPage();
  assert.equal(screen.renderVals().tests.length, 2);
  screen.tests = screen.tests.slice(0, 5);
  view = screen.renderVals();
  assert.equal(view.showPagination, false);
  assert.equal(view.pageLabel, 'Page 1 of 1');
  assert.equal(view.tests.length, 5);
});
