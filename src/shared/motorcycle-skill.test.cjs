const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const load = (file) => readFileSync(join(__dirname, file), 'utf8');

function harness(initialInstance = { testId: 'test-1', testType: 'mc' }, review = false) {
  const elements = {};
  const navigations = [];
  const storage = new Map([['instance', JSON.stringify(initialInstance)]]);
  let failing = false;
  const drawingContext = { clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id, disabled: false, hidden: false, value: '', textContent: '', innerHTML: '', style: {}, dataset: {},
        width: 553, height: 1340, handlers: {}, attributes: {},
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute(name, value) { this.attributes[name] = value; },
        querySelector() { return { scrollTop: 0 }; },
        querySelectorAll() { return []; },
        getContext: () => drawingContext,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 200 }),
        setPointerCapture() {}, focus() {},
        fire(type, event = {}) { this.handlers[type]?.({ preventDefault() {}, ...event }); }
      };
    }
    return elements[id];
  }
  const window = {
    DTIRouteSession: { instanceKey: 'instance', url: (path) => path + '?testType=mc' },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (failing) throw new Error('Storage unavailable');
        storage.set(key, value);
      }
    },
    location: { assign: (url) => navigations.push(url), replace: (url) => navigations.push(url) }
  };
  const document = { getElementById: element, querySelectorAll: () => [], activeElement: null };
  if (review) {
    element('errors').dataset.mode = 'review';
    window.location.search = '';
  }
  const context = vm.createContext({ window, document, Date, URLSearchParams });
  vm.runInContext(load('motorcycle-skill-model.js'), context);
  vm.runInContext(load('motorcycle-skill-test.js'), context);
  return { element, window, storage, navigations, failWrites: (value) => { failing = value; } };
}
const saved = (h) => JSON.parse(h.storage.get('instance'));
const proceed = (h) => {
  h.element('next-exercise').fire('click');
  h.element('confirm-proceed').fire('click');
};
function field(h, key, value) {
  const target = { value, dataset: { field: key } };
  h.element('errors').fire('input', { target });
  return target.value;
}
function choosePoints(h, value) {
  const button = { dataset: { points: String(value) } };
  h.element('errors').fire('click', { target: { closest: () => button } });
}

test('capped row points and sequential confirmation preserve markings and errors', () => {
  const h = harness();
  const model = h.window.DTIMotorcycleSkill;
  assert.equal(model.rowPoints([0, 0, 0, 0, 0]), 0);
  assert.equal(model.rowPoints([0, 1, 0, 0, 0]), 3);
  assert.equal(model.rowPoints([1, 2, 0, 0, 0]), 5);
  assert.equal(h.element('exercise-tab-1').disabled, true);
  h.element('diagram-canvas').fire('pointerdown', { pointerId: 1, clientX: 20, clientY: 40 });
  h.element('diagram-canvas').fire('pointermove', { clientX: 30, clientY: 60 });
  h.element('diagram-canvas').fire('pointerup');
  assert.equal(h.element('undo').disabled, false);
  h.element('undo').fire('click');
  assert.equal(h.element('redo').disabled, false);
  h.element('redo').fire('click');
  h.element('next-exercise').fire('click');
  h.element('cancel-proceed').fire('click');
  assert.equal(h.element('exercise-tab-0').attributes['aria-selected'], 'true');
  proceed(h);
  const state = saved(h).motorcycleSkillTest;
  assert.equal(state.active, 1);
  assert.equal(state.exercises[0].completed, true);
  assert.equal(state.exercises[0].history[state.exercises[0].historyIndex].length, 1);
  assert.equal(h.element('exercise-tab-0').disabled, true);
  assert.equal(h.element('exercise-tab-2').disabled, true);
});

test('required timing, stopping distance and review timestamp gate final navigation', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  h.element('next-exercise').fire('click');
  assert.match(h.element('validation').textContent, /time/);
  assert.equal(field(h, 'time', '123'), '1.23');
  h.element('next-exercise').fire('click');
  assert.match(h.element('validation').textContent, /stopping distance/);
  field(h, 'stoppingDistance', '15');
  proceed(h);
  assert.equal(field(h, 'time', '234'), '2.34');
  field(h, 'rerideTime', '1');
  h.element('next-exercise').fire('click');
  assert.match(h.element('validation').textContent, /re-ride/);
  field(h, 'rerideTime', '145');
  h.failWrites(true);
  h.element('next-exercise').fire('click');
  assert.equal(h.navigations.length, 0);
  assert.equal(saved(h).reviewTimestamp, undefined);
  assert.match(h.element('save-error').textContent, /error occurred while saving/);
  h.failWrites(false);
  h.element('next-exercise').fire('click');
  const instance = saved(h);
  assert.equal(instance.motorcycleSkillTest.status, 'review');
  assert.equal(instance.motorcycleSkillTest.exercises[3].completed, true);
  assert.equal(instance.motorcycleSkillTest.exercises[2].errors.stoppingDistance, '15');
  assert.equal(instance.motorcycleSkillTest.exercises[3].errors.rerideTime, '1.45');
  assert.match(instance.reviewTimestamp, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} [AP]M$/);
  assert.match(h.navigations[0], /^07-motorcycle-review\.html/);
});

test('timing field labels keep required markers beside their text', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  const assertLabels = (timeLabel) => {
    const markup = h.element('errors').innerHTML;
    assert.ok(markup.includes('<span>' + timeLabel + ' <span class="required">*</span></span><input data-field="time"'));
    assert.match(markup, /<span>Re-ride Time<\/span><input data-field="rerideTime"/);
  };
  assertLabels('Exercise Time');
  assert.match(h.element('errors').innerHTML, /<span>Stopping Distance <span class="required">\*<\/span><\/span><input data-field="stoppingDistance"/);
  field(h, 'time', '123');
  field(h, 'stoppingDistance', '15');
  proceed(h);
  assertLabels('Exercise Time');
});

test('allowed stopping distance matches every inclusive time boundary', () => {
  const { allowedDistance } = harness().window.DTIMotorcycleSkill;
  for (const [time, expected] of [
    ['0.71', null], ['0.72', 20], ['0.75', 20], ['0.76', 18], ['0.79', 18],
    ['0.80', 16], ['0.84', 16], ['0.85', 14], ['0.90', 14], ['0.91', 13],
    ['0.97', 13], ['0.98', 11], ['1.05', 11], ['1.06', 9], ['1.14', 9],
    ['1.15', 8], ['9.99', 8], ['', null], ['1.1', null]
  ]) assert.equal(allowedDistance(time), expected, time);
});

test('quick stop uses re-ride time when entered and rejects times below the table', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  assert.match(h.element('errors').innerHTML, /aria-describedby="distance-allowed"/);
  assert.match(h.element('errors').innerHTML, /data-points="5"/);
  field(h, 'time', '075');
  assert.equal(h.element('distance-allowed').textContent, 'Distance Allowed: 20 feet');
  field(h, 'rerideTime', '114');
  assert.equal(h.element('distance-allowed').textContent, 'Distance Allowed: 9 feet');
  field(h, 'rerideTime', '1');
  assert.match(h.element('distance-allowed').textContent, /valid time/);
  field(h, 'rerideTime', '');
  assert.equal(h.element('distance-allowed').textContent, 'Distance Allowed: 20 feet');
  field(h, 'stoppingDistance', '15');
  field(h, 'time', '071');
  h.element('next-exercise').fire('click');
  assert.match(h.element('validation').textContent, /at least 0\.72/);
  field(h, 'time', '072');
  field(h, 'rerideTime', '071');
  h.element('next-exercise').fire('click');
  assert.match(h.element('validation').textContent, /Re-ride time must be at least 0\.72/);
  field(h, 'rerideTime', '072');
  proceed(h);
  assert.equal(saved(h).motorcycleSkillTest.active, 3);
  assert.doesNotMatch(h.element('errors').innerHTML, /data-points|id="distance-allowed"/);
});

test('quick stop points are optional, single-select, and survive restoring a test', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  const legacy = saved(h);
  delete legacy.motorcycleSkillTest.exercises[2].errors.points;
  const restored = harness(legacy);
  assert.match(restored.element('errors').innerHTML, /data-points="1"[^>]*aria-pressed="false"/);
  choosePoints(restored, 3);
  choosePoints(restored, 5);
  assert.equal(saved(restored).motorcycleSkillTest.exercises[2].errors.points, 5);
  const reloaded = harness(saved(restored));
  assert.match(reloaded.element('errors').innerHTML, /data-points="5"[^>]*aria-pressed="true"/);
  choosePoints(reloaded, 5);
  assert.equal(saved(reloaded).motorcycleSkillTest.exercises[2].errors.points, null);
  field(reloaded, 'time', '100');
  field(reloaded, 'stoppingDistance', '15');
  proceed(reloaded);
  assert.equal(saved(reloaded).motorcycleSkillTest.active, 3);
});

test('obstacle swerve shows the standard and saves the selectable path', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  field(h, 'time', '100');
  field(h, 'stoppingDistance', '15');
  proceed(h);
  assert.match(h.element('errors').innerHTML, /aria-describedby="speed-standard time-warning"/);
  assert.match(h.element('errors').innerHTML, /Swerve speed standard \.72 - 1\.15 sec/);
  assert.match(h.element('errors').innerHTML, /data-toggle="swervePath" aria-pressed="false">Path/);
  const button = { dataset: { toggle: 'swervePath' }, setAttribute(name, value) { this[name] = value; } };
  h.element('errors').fire('click', { target: { closest: () => button } });
  assert.equal(button['aria-pressed'], 'true');
  assert.equal(saved(h).motorcycleSkillTest.exercises[3].errors.swervePath, true);
  const reloaded = harness(saved(h));
  assert.match(reloaded.element('errors').innerHTML, /data-toggle="swervePath" aria-pressed="true">Path/);
  reloaded.element('errors').fire('click', { target: { closest: () => button } });
  assert.equal(saved(reloaded).motorcycleSkillTest.exercises[3].errors.swervePath, false);
  const legacy = saved(reloaded);
  delete legacy.motorcycleSkillTest.exercises[3].errors.swervePath;
  assert.match(harness(legacy).element('errors').innerHTML, /data-toggle="swervePath" aria-pressed="false">Path/);
});

test('quick stop shows its speed standard and warns only above the limit without a re-ride', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  assert.match(h.element('errors').innerHTML, /Speed standard \.72 - 1\.15 sec/);
  assert.equal(h.element('time-warning').hidden, true);
  for (const time of ['071', '072', '115']) {
    field(h, 'time', time);
    assert.equal(h.element('time-warning').hidden, true, time);
  }
  field(h, 'time', '116');
  assert.equal(h.element('time-warning').hidden, false);
  assert.equal(h.element('time-warning').textContent, 'Exercise Time outside of speed range. Allow second attempt.');
  field(h, 'rerideTime', '1');
  assert.equal(h.element('time-warning').hidden, true);
  field(h, 'rerideTime', '');
  assert.equal(h.element('time-warning').hidden, false);
  assert.equal(harness(saved(h)).element('time-warning').hidden, false);
});

test('swerve warns for each complete out-of-range time and shows Exercise Failed only for a failed re-ride', () => {
  const h = harness();
  proceed(h);
  proceed(h);
  field(h, 'time', '100');
  field(h, 'stoppingDistance', '15');
  proceed(h);
  assert.match(h.element('errors').innerHTML, /data-toggle="swervePath"[^>]*>Path<\/button><button type="button" id="exercise-failed" class="error-option" aria-pressed="true" aria-disabled="true" hidden>Exercise Failed<\/button>/);
  for (const [time, warning] of [['', false], ['1', false], ['071', true], ['072', false], ['115', false], ['116', true]]) {
    field(h, 'time', time);
    assert.equal(h.element('time-warning').hidden, !warning, time);
  }
  assert.equal(h.element('time-warning').textContent, 'Exercise Time outside of speed range. Allow second attempt.');
  for (const [time, warning] of [['', false], ['1', false], ['071', true], ['072', false], ['115', false], ['116', true]]) {
    field(h, 'rerideTime', time);
    assert.equal(h.element('reride-warning').hidden, !warning, time);
    assert.equal(h.element('time-warning').hidden, time !== '');
    assert.equal(h.element('exercise-failed').hidden, !warning, time);
  }
  assert.equal(h.element('reride-warning').textContent, 'Second attempt outside of speed range. No re-attempts allowed.');
  const reloaded = harness(saved(h));
  assert.equal(reloaded.element('reride-warning').hidden, false);
  assert.equal(reloaded.element('exercise-failed').hidden, false);
});

test('engine stalling is bounded and saving failure prevents advancing', () => {
  const h = harness();
  for (let i = 0; i < 5; i++) h.element('stall-plus').fire('click');
  assert.equal(h.element('stall-count').value, 4);
  assert.equal(h.element('stall-plus').disabled, true);
  assert.equal(h.element('stall-warning').hidden, false);
  h.element('stall-minus').fire('click');
  assert.equal(h.element('stall-warning').hidden, true);
  h.failWrites(true);
  proceed(h);
  assert.equal(h.element('exercise-tab-0').attributes['aria-selected'], 'true');
  assert.match(h.element('save-error').textContent, /error occurred while saving/);
  assert.equal(saved(h).motorcycleSkillTest.active, 0);
  h.failWrites(false);
  h.element('confirm-proceed').fire('click');
  assert.equal(saved(h).motorcycleSkillTest.active, 1);
});

test('cleared markings remain undoable until the exercise is finalized', () => {
  const h = harness();
  h.element('diagram-canvas').fire('pointerdown', { pointerId: 1, clientX: 20, clientY: 40 });
  h.element('diagram-canvas').fire('pointerup');
  h.element('clear').fire('click');
  assert.equal(h.element('undo').disabled, false);
  h.element('undo').fire('click');
  assert.equal(h.element('redo').disabled, false);
  h.element('redo').fire('click');
  proceed(h);
  const exercise = saved(h).motorcycleSkillTest.exercises[0];
  assert.deepEqual(exercise.history, [[]]);
  assert.equal(exercise.historyIndex, 0);
});

function clickButton(h, dataset) {
  h.element('errors').fire('click', { target: { closest: () => ({ dataset }) } });
}
function addNote(h, key, value) {
  h.element('errors').fire('input', { target: { value, dataset: { noteDraft: key } } });
  clickButton(h, { noteAdd: key });
}

test('notes are saved per sub-section and exercise, shown as text, and removable', () => {
  const h = harness();
  assert.match(h.element('errors').innerHTML, /data-note-draft="coneWeave" maxlength="256"/);
  assert.match(h.element('errors').innerHTML, /data-note-add="normalStop" disabled>Add Note/);
  addNote(h, 'coneWeave', '   ');
  addNote(h, 'coneWeave', '<b>wide turn</b>');
  addNote(h, 'normalStop', 'x'.repeat(300));
  assert.match(h.element('errors').innerHTML, /Examiner Note: &lt;b&gt;wide turn&lt;\/b&gt;<\/p>/);
  proceed(h);
  const notes = () => saved(h).motorcycleSkillTest.exercises[0].notes;
  assert.deepEqual(notes().coneWeave, ['<b>wide turn</b>']);
  assert.equal(notes().normalStop[0].length, 256);
  assert.equal(saved(h).motorcycleSkillTest.exercises[1].notes, undefined);
  addNote(h, 'uTurn', 'late');
  clickButton(h, { noteRemove: 'uTurn', index: '0' });
  assert.deepEqual(saved(h).motorcycleSkillTest.exercises[1].notes.uTurn, []);
  assert.doesNotMatch(h.element('errors').innerHTML, /Examiner Note/);
});

test('review opens every exercise tab, keeps edits across tabs, and rechecks required times', () => {
  const skill = harness();
  addNote(skill, 'coneWeave', 'first');
  proceed(skill);
  proceed(skill);
  field(skill, 'time', '123');
  field(skill, 'stoppingDistance', '15');
  proceed(skill);
  field(skill, 'time', '145');
  skill.element('stall-plus').fire('click');
  skill.element('next-exercise').fire('click');

  const h = harness(saved(skill), true);
  assert.equal(h.element('stall-count').value, 1);
  assert.match(h.element('errors').innerHTML, /Examiner Note: first/);
  for (const index of [0, 1, 2, 3]) assert.equal(h.element('exercise-tab-' + index).disabled, false);
  h.element('exercise-tab-2').fire('click');
  field(h, 'time', '1');
  addNote(h, 'quickStop', 'braked late');
  h.element('exercise-tab-0').fire('click');
  h.element('exercise-tab-2').fire('click');
  assert.match(h.element('errors').innerHTML, /Examiner Note: braked late/);
  assert.equal(saved(h).motorcycleSkillTest.exercises[2].errors.time, '1');
  h.element('exercise-tab-0').fire('click');
  assert.equal(h.window.DTIMotorcycleReview.ready(), false);
  assert.equal(h.element('exercise-tab-2').attributes['aria-selected'], 'true');
  assert.match(h.element('validation').textContent, /Exercise 3: Enter a time/);
  field(h, 'time', '123');
  assert.equal(h.window.DTIMotorcycleReview.ready(), true);
  assert.equal(h.element('next-exercise').handlers.click, undefined);
});
