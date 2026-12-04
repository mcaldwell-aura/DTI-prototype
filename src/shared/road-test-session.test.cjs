const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const vm = require('node:vm');

function harness(search = '?testId=rubric-test', storage = new Map()) {
  let now = Date.UTC(2026, 10, 16, 21, 30);
  let failWrites = false;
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
    sessionStorage: {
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
  for (const file of ['route-session.js', 'road-test-session.js', 'test-actions.js', 'motion-alert.js', 'pre-test-checks.js']) {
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
    failWrites: (value) => { failWrites = value; }
  };
}

function select(component, id) {
  const view = component.renderVals();
  const element = view.groups.flatMap((group) => group.items).find((item) => item.label === id);
  assert.ok(element, 'Rubric element must be selectable: ' + id);
  element.pick();
}

test('every rubric element saves its weight and separate, shared-batch evidence; repeat occurrences remain separate', () => {
  const h = harness();
  const model = h.model;
  assert.deepEqual(Array.from(model.rubric, (group) => group.name), [
    'Severe - 10 Points Each',
    'Moderate - 4 Points Each',
    'Minor - 2 Points Each'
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
    'Severe - 10 Points Each',
    'Moderate - 4 Points Each',
    'Minor - 2 Points Each'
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

test('network status reflects the browser when the prototype runs locally', () => {
  const navigator = { onLine: true };
  const window = { location: { search: '', protocol: 'file:', hostname: '' } };
  const document = { body: null, addEventListener() {} };
  const context = vm.createContext({ window, document, navigator, URLSearchParams });
  vm.runInContext(readFileSync(join(__dirname, 'test-header.js'), 'utf8'), context);
  assert.equal(window.DTIConnection.connected(), true);
  navigator.onLine = false;
  assert.equal(window.DTIConnection.connected(), false);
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

test('a disconnected camera does not bypass camera verification after route selection', () => {
  const h = harness('?testId=no-camera&cameraConnected=false');
  const route = h.component('06-select-route.html');
  route.renderVals().routes[0].select();
  route.renderVals().verifyCamera();
  assert.match(h.navigations.pop(), /^06-camera-verification\.html\?/);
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

test('the second full-stop occurrence prompts confirmation, persists on cancel, and ends only after successful confirmation', () => {
  const h = harness();
  const c = h.component('07-road-test.html');
  const label = h.model.elements.find((element) => element.id === 'full-stop').label;
  select(c, label);
  c.renderVals().save();
  assert.equal(c.renderVals().showFail, false);
  h.advance(1000);
  select(c, label);
  c.renderVals().save();
  let view = c.renderVals();
  assert.equal(view.showFail, true);
  assert.equal(view.cannotSaveFailure, false);
  view.closeModal();
  assert.equal(h.model.read().saved.length, 2);
  assert.equal(h.model.read().endedAt, null);
  assert.equal(h.model.read().events.length, 0);
  c.renderVals().openEnd();
  assert.equal(c.renderVals().showFail, true);
  h.failWrites(true);
  c.renderVals().saveFailure();
  assert.equal(c.renderVals().showSaveError, true);
  assert.equal(h.model.read().endedAt, null);
  assert.equal(h.navigations.length, 0);
  h.failWrites(false);
  h.advance(1000);
  c.renderVals().saveFailure();
  const ended = h.model.read();
  assert.equal(ended.events.length, 2);
  assert.equal(ended.events[0].type, 'automatic-failure');
  assert.equal(ended.events[0].reason, h.model.stopFailureReason);
  assert.equal(ended.events[0].savedAt, ended.endedAt);
  assert.equal(ended.events[1].savedAt, ended.endedAt);
  assert.equal(ended.totalErrorPoints, 20);
  assert.equal(ended.handoff.status, 'simulated');
  assert.equal(ended.handoff.payload.errors.length, 2);
  assert.equal(ended.handoff.payload.events.length, 2);
  assert.equal(ended.handoff.payload.recordings.mediaFiles.length, 0);
  assert.match(h.navigations[0], /08-review-and-submit\.html\?testId=rubric-test/);
  const timer = c.renderVals().timer;
  h.advance(61000);
  assert.equal(c.renderVals().timer, timer);
  assert.equal(c.renderVals().inactive, true);
  assert.throws(() => h.model.end(ended), /not active/);
  assert.equal(h.component('08-review-and-submit.html').renderVals().outcome, 'Automatic fail');
});

test('normal ending requires confirmation only, records an official end and mock handoff, and survives reload', () => {
  const h = harness();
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
  assert.equal(restored.timer, '01:05');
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

test('Review projects chronological errors and explicitly simulated evaluation points onto elapsed time with three-minute ticks', () => {
  const h = harness();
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
  assert.ok(firstMarker.top < h.model.reviewData(record).lineY);
  const simultaneous = view.markers.filter((entry) => entry.savedAt === batch[0].savedAt);
  assert.equal(new Set(simultaneous.map((entry) => entry.position)).size, 1);
  assert.equal(new Set(simultaneous.map((entry) => entry.top)).size, 2, 'Same-time errors remain separately visible');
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
  ended = h.model.write(h.model.end(record, h.model.manualFailureReasons[0]));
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
  assert.equal(view.handoffStatus, 'Review not saved');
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
  assert.throws(() => h.model.submit(active), /End the road test/);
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

test('Review lists errors without a View action and opens the exact occurrence from the timeline', () => {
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
  assert.ok(view.rows.every((row) => row.openDetails === undefined));
  assert.equal(view.markers.find((marker) => marker.kind === 'scored').openDetails, undefined);
  view.markers.find((marker) => marker.id === first[0].id).openDetails();
  view = c.renderVals();
  assert.equal(view.showErrorDetails, true);
  assert.equal(view.errorDetails.label, first[0].label);
  assert.equal(view.errorDetails.points, 4);
  assert.equal(view.errorDetails.elapsed, '01:30');
  assert.equal(view.errorDetails.note, 'First occurrence note');
  assert.equal(view.errorDetails.location, '33.4884, -112.1494 (simulated GPS)');
  assert.match(view.errorDetails.timestamp, /\d{2}\/\d{2}\/\d{4} · \d{2}:\d{2}:\d{2} [AP]M/);
  view.closeErrorDetails();
  assert.equal(c.renderVals().showErrorDetails, false);
  c.renderVals().markers.find((marker) => marker.id === second[0].id).openDetails();
  assert.equal(c.renderVals().errorDetails.note, 'Second occurrence note');
  assert.equal(c.renderVals().errorDetails.elapsed, '01:32');
  c.renderVals().closeErrorDetails();
  assert.equal(h.storage.get(record.testKey), before, 'Viewing details must not save or modify the test');
  const errors = h.model.reviewData(h.model.read()).markers.filter((entry) => entry.kind === 'error');
  assert.ok(Math.abs(errors[0].top - errors[1].top) >= 44, 'Adjacent interactive error markers must have separate touch targets');
  c.renderVals().submitTest();
  assert.equal(h.model.read().submission.outcome, 'pass', 'Expanding errors preserves submission data');
});

test('Review adds and edits errors at valid test times and submits the edited data', () => {
  const h = harness();
  const active = h.model.write(h.model.create());
  h.advance(90000);
  h.model.write(h.model.end(active));
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().saveEditor();
  assert.equal(review.renderVals().showEditorError, true);
  review.renderVals().changeEditorTime({ currentTarget: { value: '01:31' } });
  review.renderVals().saveEditor();
  assert.equal(h.model.read().saved.length, 0);
  review.renderVals().changeEditorTime({ currentTarget: { value: '01:00' } });
  review.renderVals().changeEditorElement({ currentTarget: { value: 'brakes' } });
  review.renderVals().saveEditor();
  assert.equal(h.model.read().totalErrorPoints, 4);
  assert.equal(review.renderVals().markers.filter((entry) => entry.isError).length, 1);
  review.renderVals().rows[0].edit();
  review.renderVals().changeEditorElement({ currentTarget: { value: 'speeding' } });
  review.renderVals().changeEditorNote({ currentTarget: { value: 'Updated note' } });
  review.renderVals().saveEditor();
  assert.equal(h.model.read().totalErrorPoints, 10);
  assert.equal(h.model.read().saved[0].note, 'Updated note');
  review.renderVals().submitTest();
  assert.equal(h.model.read().submission.payload.errors[0].label, 'Speeding (5-9) mph');
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.outcome, 'PASS');
  assert.equal(result.isReview, false);
  assert.equal(result.showEditor, false);
});

test('automatic failure opens a simulated FAIL result and durations change format after an hour', () => {
  const h = harness();
  let record = h.model.write(h.model.create());
  h.advance(3600000);
  record = h.model.write(h.model.end(record, h.model.manualFailureReasons[0]));
  assert.equal(h.model.elapsed(record.startedAt, record.endedAt - 1000), '59:59');
  assert.equal(h.model.elapsed(record.startedAt, record.endedAt), '01:00:00');
  h.component('08-review-and-submit.html').renderVals().submitTest();
  const result = harness('?testId=rubric-test&result=1', h.storage).component('08-review-and-submit.html').renderVals();
  assert.equal(result.outcome, 'FAIL');
  assert.equal(result.failureCount, 1);
  assert.equal(result.duration, '01:00:00');
});

test('a second full-stop error added in Review requires automatic-failure confirmation', () => {
  const h = harness();
  let active = h.model.write(h.model.create());
  h.advance(1000);
  active = h.model.write({ ...active, saved: h.model.makeLines(active, [h.model.elements[0]], '') });
  h.advance(1000);
  h.model.write(h.model.end(active));
  const review = h.component('08-review-and-submit.html');
  review.renderVals().addError();
  review.renderVals().changeEditorTime({ currentTarget: { value: '00:01' } });
  review.renderVals().saveEditor();
  assert.equal(review.renderVals().confirmStopFailure, true);
  assert.equal(h.model.read().saved.length, 1);
  review.renderVals().saveEditor();
  assert.equal(h.model.read().saved.length, 2);
  assert.equal(h.model.read().events.filter((event) => event.type === 'automatic-failure').length, 1);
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

test('Review still lists legacy errors that lack GPS and cannot appear on the timeline', () => {
  const h = harness();
  const record = h.model.create();
  const error = {
    ...h.model.makeLines(record, [h.model.elements[0]], '')[0],
    legacy: true, savedAt: null, points: null, location: null
  };
  h.model.write(h.model.end({ ...record, saved: [error] }));
  const view = h.component('08-review-and-submit.html').renderVals();
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0].locationLabel, 'GPS not captured');
  assert.equal(view.rows[0].openDetails, undefined);
  assert.equal(view.unplottedCount, 1);
});
