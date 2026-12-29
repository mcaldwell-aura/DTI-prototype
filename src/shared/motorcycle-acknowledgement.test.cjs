const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function harness(search, saved = null) {
  const elements = {};
  const navigations = [];
  let written = null;
  let failSave = false;
  const drawing = {
    setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    clearRect() {}, drawImage() {}
  };
  function element(id) {
    if (!elements[id]) {
      elements[id] = {
        id, checked: false, disabled: id === 'helmet-instructions' || id === 'continue-button', hidden: false, value: '', textContent: '',
        clientWidth: 400, clientHeight: id === 'statement-content' ? 100 : 300,
        scrollHeight: 300, scrollTop: 0, handlers: {},
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute() {}, setPointerCapture() {}, focus() {},
        getContext: () => drawing,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
        toDataURL: () => 'data:image/png;base64,test',
        fire(type, event = {}) { this.handlers[type]?.({ preventDefault() {}, pointerId: 1, clientX: 20, clientY: 20, ...event }); }
      };
    }
    return elements[id];
  }
  const actions = {
    configure() {},
    readFields: () => saved,
    saveFields: (screen, fields) => {
      if (failSave) throw new Error('Storage unavailable');
      written = fields;
    }
  };
  class Image {
    set src(value) { this.onload(); }
  }
  const window = { location: { search, assign: (url) => navigations.push(url) }, DTITestActions: actions, devicePixelRatio: 1 };
  const html = readFileSync(join(__dirname, '..', '04-customer-acknowledgement.html'), 'utf8');
  const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, { window, document: { getElementById: element }, URLSearchParams, Date, Image });
  return { element, navigations, saved: () => written, failSave: () => { failSave = true; } };
}

function complete(h, decision) {
  const el = h.element;
  el('statement-content').scrollTop = 200;
  el('statement-content').fire('scroll');
  el('helmet-decision').value = decision;
  el('helmet-decision').fire('change');
  el('instructions-provided').checked = true;
  el('instructions-provided').fire('change');
  el('helmet-instructions').checked = true;
  el('helmet-instructions').fire('change');
  el('signature-canvas').fire('pointerdown');
  el('signature-canvas').fire('pointerup');
}

test('motorcycle statement contains the revised stalling and helmet instructions', () => {
  const html = readFileSync(join(__dirname, '..', '04-customer-acknowledgement.html'), 'utf8');
  const statement = html.match(/<div id="motorcycle-statement" hidden>([\s\S]*?)<\/div>/)[1];
  for (const text of [
    'Points are assessed if you stall your engine at any time during any exercise.',
    'Stalling the engine four times during this test is an automatic failure.',
    'Do you understand the instructions on Engine Stalling?',
    'You are required by law to wear an approved protective motorcycle helmet while taking the test and whenever you operate a motorcycle.',
    'It is strongly recommended that you wear an approved protective motorcycle helmet while taking this test.',
    'Your decision to not wear a protective helmet while taking the tests indicates that you have assumed full responsibility and liability for your actions on the track.'
  ]) assert.ok(statement.includes(text), text);
  assert.doesNotMatch(statement, /Motorcycle stalls more than four times|helmet requirements instructions\/information\/liability/);
});

test('motorcycle controls require reading, a decision, both checks, and a signature', () => {
  const h = harness('?testType=mc&dob=2010-03-15&appointmentDate=2028-03-14');
  const el = h.element;
  assert.equal(el('instructions-provided').disabled, true);
  assert.equal(el('helmet-instructions').disabled, true);
  el('helmet-decision').value = 'wear';
  el('helmet-decision').fire('change');
  assert.equal(el('helmet-instructions').disabled, true);
  el('statement-content').scrollTop = 199;
  el('statement-content').fire('scroll');
  assert.equal(el('instructions-provided').disabled, false);
  assert.equal(el('helmet-instructions').disabled, false);
  assert.equal(el('continue-button').disabled, true);
  complete(h, 'wear');
  assert.equal(el('continue-button').disabled, false);
  el('helmet-decision').value = '';
  el('helmet-decision').fire('change');
  assert.equal(el('helmet-instructions').disabled, true);
  assert.equal(el('helmet-instructions').checked, false);
  assert.equal(el('continue-button').disabled, true);
});

test('minor without a helmet is blocked, but an applicant turning 18 on test day can continue', () => {
  for (const [testDate, allowed] of [['2028-03-14', false], ['2028-03-15', true]]) {
    const h = harness('?testType=mc&firstName=Alex&lastName=Example&dob=2010-03-15&appointmentDate=' + testDate);
    complete(h, 'not-wear');
    h.element('continue-button').fire('click');
    if (!allowed) {
      assert.equal(h.element('required-message').textContent, 'Applicants under 18 MUST wear a protective helmet while testing.');
      assert.equal(h.saved(), null);
      assert.equal(h.navigations.length, 0);
    } else {
      assert.match(h.navigations[0], /^04-session-information\.html/);
      assert.equal(h.saved().acknowledgementProvided, true);
      assert.equal(h.saved().helmetInstructions, true);
      assert.equal(h.saved().helmetDecision, 'not-wear');
      assert.equal(h.saved().statementVersion, 2);
      assert.equal(h.saved().signedBy, 'Alex Example');
      assert.match(h.saved().signature, /^data:image\/png/);
      assert.ok(h.saved().timestamp);
    }
  }
});

test('motorcycle save failures and invalid dates prevent navigation; saved fields restore', () => {
  const h = harness('?testType=mc&dob=03/15/2010&appointmentDate=03/14/2028');
  complete(h, 'wear');
  h.failSave();
  h.element('continue-button').fire('click');
  assert.equal(h.navigations.length, 0);
  assert.equal(h.element('save-toast').textContent, 'An error occurred while saving, please try again.');
  assert.equal(h.element('save-toast').hidden, false);

  const invalid = harness('?testType=mc&dob=bad');
  complete(invalid, 'wear');
  invalid.element('continue-button').fire('click');
  assert.equal(invalid.navigations.length, 0);
  assert.match(invalid.element('required-message').textContent, /Unable to verify applicant age/);

  const restored = harness('?testType=mc&dob=2010-03-15', {
    statementVersion: 2, acknowledgementProvided: true, statementRead: true, helmetInstructions: true, helmetDecision: 'wear',
    signature: 'data:image/png;base64,test', signedBy: 'Alex Example', timestamp: '03/14/2028'
  });
  assert.equal(restored.element('helmet-instructions').checked, true);
  assert.equal(restored.element('helmet-decision').value, 'wear');
  assert.equal(restored.element('continue-button').disabled, false);
});

test('an acknowledgement saved under the old statement must be read and signed again', () => {
  const h = harness('?testType=mc&dob=2010-03-15', {
    acknowledgementProvided: true, statementRead: true, helmetInstructions: true, helmetDecision: 'wear',
    signature: 'data:image/png;base64,test', signedBy: 'Alex Example', timestamp: '03/14/2028'
  });
  assert.equal(h.element('instructions-provided').disabled, true);
  assert.equal(h.element('instructions-provided').checked, false);
  assert.equal(h.element('helmet-instructions').disabled, true);
  assert.equal(h.element('helmet-instructions').checked, false);
  assert.equal(h.element('helmet-decision').value, '');
  assert.equal(h.element('continue-button').disabled, true);
  assert.match(h.element('save-toast').textContent, /changed.*read, check, and sign again/);
  complete(h, 'wear');
  h.element('continue-button').fire('click');
  assert.equal(h.saved().statementVersion, 2);
  assert.match(h.navigations[0], /^04-session-information\.html/);
});

test('non-commercial acknowledgement keeps its existing behavior', () => {
  const h = harness('?testType=nc');
  assert.equal(h.element('instructions-provided').disabled, false);
  h.element('instructions-provided').checked = true;
  h.element('instructions-provided').fire('change');
  h.element('signature-canvas').fire('pointerdown');
  h.element('signature-canvas').fire('pointerup');
  h.element('continue-button').fire('click');
  assert.match(h.navigations[0], /^04-session-information\.html/);
  assert.equal(h.saved().recordingOptIn, false);
  assert.equal('helmetDecision' in h.saved(), false);
});
