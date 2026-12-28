const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const script = readFileSync(join(__dirname, 'motorcycle-pre-test.js'), 'utf8');

function harness({ decision = 'wear', initialChecks = null, failKey = null } = {}) {
  const gearIds = ['helmet', 'eye-protection', 'footwear', 'gloves', 'clothing'];
  const elements = {};
  const navigations = [];
  let config;
  const storage = new Map([['instance', JSON.stringify({ testId: 'test-1', testType: 'mc' })]]);
  if (initialChecks) storage.set('checks', JSON.stringify(initialChecks));
  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id, checked: false, disabled: false, hidden: false, required: false, value: '', textContent: '',
        dataset: {}, attributes: {}, handlers: {},
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute(name, value) { this.attributes[name] = value; },
        fire(type) { this.handlers[type]?.(); }
      };
    }
    return elements[id];
  }
  const sizes = ['less-than-600', '600-or-more'].map((value) => Object.assign(element(value), { value }));
  const sections = ['size', 'gear', 'exercise'].map((value) => Object.assign(element(value + '-button'), { dataset: { section: value } }));
  const session = { checksKey: 'checks', instanceKey: 'instance', url: (path) => path + '?testType=mc' };
  const actions = {
    readFields: () => decision === null ? null : { helmetDecision: decision },
    configure: (value) => { config = value; }
  };
  const window = {
    DTIRouteSession: session, DTITestActions: actions,
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (key === failKey) throw new Error('Storage unavailable');
        storage.set(key, value);
      }
    },
    location: { assign: (url) => navigations.push(url) }
  };
  const document = {
    getElementById: element,
    querySelectorAll: (selector) => selector === '[data-section]' ? sections : sizes,
    querySelector: () => ({ scrollTop: 0 })
  };
  vm.runInNewContext(script, { window, document, Date });
  return { element, sizes, sections, gearIds, storage, navigations, config };
}

function check(h, id) {
  h.element(id).checked = true;
  h.element(id).fire('change');
}
function selectSize(h, index = 0) {
  h.sizes.forEach((size, i) => { size.checked = i === index; });
  h.sizes[index].fire('change');
}
function complete(h, helmet) {
  selectSize(h);
  check(h, 'eye-protection');
  check(h, 'footwear');
  if (helmet) check(h, 'helmet');
  check(h, 'exercise-understood');
}

test('sections, counters, and all required checks gate continuation', () => {
  const h = harness();
  assert.equal(h.element('continue-to-skill').disabled, true);
  assert.equal(h.element('helmet').required, true);
  h.sections[1].fire('click');
  assert.equal(h.sections[1].attributes['aria-pressed'], 'true');
  assert.equal(h.element('size-panel').hidden, true);
  assert.equal(h.element('gear-panel').hidden, false);
  check(h, 'eye-protection');
  check(h, 'footwear');
  check(h, 'helmet');
  assert.equal(h.element('gear-counter').textContent, '3 of 5 verified');
  assert.equal(h.element('continue-to-skill').disabled, true);
  selectSize(h, 1);
  assert.equal(h.element('size-counter').textContent, '1 of 1 selected');
  assert.equal(h.element('continue-to-skill').disabled, true);
  check(h, 'exercise-understood');
  assert.equal(h.element('exercise-counter').textContent, '1 of 1 checked');
  assert.equal(h.element('continue-to-skill').disabled, false);
  check(h, 'gloves');
  assert.equal(h.element('gear-counter').textContent, '4 of 5 verified');
  h.element('helmet').checked = false;
  h.element('helmet').fire('change');
  assert.equal(h.element('continue-to-skill').disabled, true);
});

test('helmet is optional when applicant chose not to wear one, and missing decision blocks continuation', () => {
  const optional = harness({ decision: 'not-wear' });
  complete(optional, false);
  assert.equal(optional.element('helmet').required, false);
  assert.equal(optional.element('helmet-optional').hidden, false);
  assert.equal(optional.element('continue-to-skill').disabled, false);
  const missing = harness({ decision: null });
  complete(missing, true);
  assert.equal(missing.element('continue-to-skill').disabled, true);
  assert.match(missing.element('save-error').textContent, /Helmet decision not found/);
});

test('continuation saves checks and timestamp to the current instance; failures do not navigate', () => {
  const h = harness();
  complete(h, true);
  h.element('continue-to-skill').fire('click');
  assert.match(h.navigations[0], /^06-motorcycle-skill-test\.html/);
  const checks = JSON.parse(h.storage.get('checks'));
  const instance = JSON.parse(h.storage.get('instance'));
  assert.equal(checks.size, 'less-than-600');
  assert.equal(checks.gear.helmet, true);
  assert.equal(checks.gear.gloves, false);
  assert.equal(checks.exerciseUnderstood, true);
  assert.match(instance.skillTestTimestamp, /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} [AP]M$/);
  assert.equal(instance.testId, 'test-1');
  for (const failKey of ['checks', 'instance']) {
    const failing = harness({ failKey });
    complete(failing, true);
    failing.element('continue-to-skill').fire('click');
    assert.equal(failing.navigations.length, 0);
    assert.match(failing.element('save-error').textContent, /error occurred while saving/);
  }
});

test('pause persistence restores incomplete checks and reapplies the current helmet decision', () => {
  const h = harness();
  selectSize(h, 1);
  check(h, 'eye-protection');
  h.config.persistFields(h.config.saveFields());
  const restored = harness({ decision: 'not-wear', initialChecks: JSON.parse(h.storage.get('checks')) });
  assert.equal(restored.sizes[1].checked, true);
  assert.equal(restored.element('eye-protection').checked, true);
  assert.equal(restored.element('helmet').required, false);
  assert.equal(restored.element('continue-to-skill').disabled, true);
  check(restored, 'footwear');
  check(restored, 'exercise-understood');
  assert.equal(restored.element('continue-to-skill').disabled, false);
});

test('invalid saved checks are not overwritten and do not trap the user on this screen', () => {
  const h = harness({ initialChecks: { type: 'motorcycle' } });
  assert.match(h.element('save-error').textContent, /Unable to load/);
  complete(h, true);
  assert.equal(h.element('continue-to-skill').disabled, true);
  h.element('back-to-session').fire('click');
  assert.match(h.navigations[0], /^04-session-information\.html/);
  assert.deepEqual(JSON.parse(h.storage.get('checks')), { type: 'motorcycle' });
});
