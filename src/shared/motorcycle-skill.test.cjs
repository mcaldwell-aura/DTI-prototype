const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const load = (file) => readFileSync(join(__dirname, file), 'utf8');

function harness() {
  const elements = {};
  const navigations = [];
  const storage = new Map([['instance', JSON.stringify({ testId: 'test-1', testType: 'mc' })]]);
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
  const context = vm.createContext({ window, document, Date });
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
