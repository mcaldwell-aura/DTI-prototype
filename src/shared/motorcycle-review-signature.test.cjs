const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const script = readFileSync(join(__dirname, 'motorcycle-review-signature.js'), 'utf8');

function harness(search = '?testType=mc', storage = new Map([['instance', JSON.stringify({ testType: 'mc' })]])) {
  const elements = {};
  const navigations = [];
  let failing = false;
  const context = {
    fillRect() {}, setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, drawImage() {}
  };
  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id, hidden: false, disabled: id === 'view-result', textContent: '', clientWidth: 400, clientHeight: 160,
        handlers: {}, attributes: {}, classList: { add() {} },
        getContext: () => context,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 160 }),
        toDataURL: () => 'data:image/png;base64,signature',
        setPointerCapture() {}, focus() {},
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        fire(type, event = {}) { this.handlers[type]?.({ preventDefault() {}, pointerId: 1, clientX: 20, clientY: 20, ...event }); }
      };
    }
    return elements[id];
  }
  const window = {
    devicePixelRatio: 1,
    DTIRouteSession: { instanceKey: 'instance' },
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (failing) throw new Error('Storage unavailable');
        storage.set(key, value);
      }
    },
    location: { search, assign: (url) => navigations.push(url) }
  };
  window.DTIMotorcycleSkill = { readInstance: () => JSON.parse(window.sessionStorage.getItem('instance')) };
  class Image {
    set src(value) { this.onload(); }
  }
  vm.runInNewContext(script, { window, document: { getElementById: element }, URLSearchParams, Date, Image });
  return { element, storage, navigations, failWrites: (value) => { failing = value; } };
}
function sign(h) {
  h.element('examiner-signature-canvas').fire('pointerdown');
  h.element('examiner-signature-canvas').fire('pointermove');
  h.element('examiner-signature-canvas').fire('pointerup');
}

test('signature saves the current examiner name, restores, and gates result preview', () => {
  const search = '?testType=mc&examinerFirstName=Taylor&examinerMiddleName=R&examinerLastName=Lane';
  const h = harness(search);
  assert.equal(h.element('view-result').disabled, true);
  sign(h);
  assert.equal(h.element('examiner-signed-by').textContent, 'Signed by Taylor R Lane');
  assert.equal(h.element('view-result').disabled, false);
  const saved = JSON.parse(h.storage.get('instance')).examinerSignature;
  assert.equal(saved.signedBy, 'Taylor R Lane');
  assert.match(saved.signature, /^data:image\/png;base64,/);
  assert.ok(saved.timestamp);
  const restored = harness(search, h.storage);
  assert.equal(restored.element('examiner-signed-by').textContent, 'Signed by Taylor R Lane');
  assert.equal(restored.element('view-result').disabled, false);
  restored.element('view-result').fire('click');
  assert.match(restored.navigations[0], /result=1/);
  restored.element('clear-examiner-signature').fire('click');
  assert.equal(restored.element('view-result').disabled, true);
  assert.equal(JSON.parse(h.storage.get('instance')).examinerSignature, undefined);
});

test('save failures keep the result disabled until a successful retry', () => {
  const h = harness();
  h.failWrites(true);
  sign(h);
  assert.equal(h.element('view-result').disabled, true);
  assert.equal(h.element('retry-signature-save').hidden, false);
  assert.match(h.element('signature-error').textContent, /error occurred while saving/);
  h.failWrites(false);
  h.element('retry-signature-save').fire('click');
  assert.equal(h.element('view-result').disabled, false);
  assert.equal(JSON.parse(h.storage.get('instance')).examinerSignature.signedBy, 'Morgan Alvarez');
});

test('result requires a saved signature and does not allow signature editing', () => {
  const unsigned = harness('?testType=mc&result=1');
  assert.equal(unsigned.element('review-content').hidden, true);
  assert.match(unsigned.element('load-error').textContent, /signature is required/);
  const signed = harness();
  sign(signed);
  const result = harness('?testType=mc&result=1', signed.storage);
  assert.equal(result.element('review-content').hidden, false);
  assert.equal(result.element('review-actions').hidden, true);
  assert.equal(result.element('examiner-signature-actions').hidden, true);
  assert.equal(result.element('examiner-signature-canvas').attributes['aria-label'], 'Examiner signature, read-only');
  assert.equal(result.element('examiner-signature-canvas').handlers.pointerdown, undefined);
});
