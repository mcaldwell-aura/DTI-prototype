(() => {
  const session = window.DTIRouteSession;
  const actions = window.DTITestActions;
  const byId = (id) => document.getElementById(id);
  const gearIds = ['helmet', 'eye-protection', 'footwear', 'gloves', 'clothing'];
  const sizeInputs = Array.from(document.querySelectorAll('input[name="motorcycle-size"]'));
  const sectionButtons = Array.from(document.querySelectorAll('[data-section]'));
  const continueButton = byId('continue-to-skill');
  const error = byId('save-error');
  let helmetDecision = null;
  let loadError = false;

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  try {
    const acknowledgement = actions.readFields('Acknowledge');
    if (!acknowledgement || !['wear', 'not-wear'].includes(acknowledgement.helmetDecision)) {
      showError('Helmet decision not found. Return to acknowledgement and complete it before continuing.');
    } else {
      helmetDecision = acknowledgement.helmetDecision;
    }
    const raw = window.sessionStorage.getItem(session.checksKey);
    if (raw !== null) {
      const saved = JSON.parse(raw);
      if (!saved || saved.type !== 'motorcycle' || !['', 'less-than-600', '600-or-more'].includes(saved.size) ||
          !saved.gear || gearIds.some((id) => typeof saved.gear[id] !== 'boolean') ||
          typeof saved.exerciseUnderstood !== 'boolean') {
        throw new Error('Invalid saved motorcycle checks.');
      }
      sizeInputs.forEach((input) => { input.checked = input.value === saved.size; });
      gearIds.forEach((id) => { byId(id).checked = saved.gear[id]; });
      byId('exercise-understood').checked = saved.exerciseUnderstood;
    }
  } catch (exception) {
    loadError = true;
    showError('Unable to load saved pre-test information. Return to the previous screen and try again.');
  }

  byId('helmet').required = helmetDecision === 'wear';
  byId('helmet-required').hidden = helmetDecision !== 'wear';
  byId('helmet-optional').hidden = helmetDecision !== 'not-wear';

  function fields() {
    return {
      type: 'motorcycle',
      size: sizeInputs.find((input) => input.checked)?.value || '',
      gear: Object.fromEntries(gearIds.map((id) => [id, byId(id).checked])),
      exerciseUnderstood: byId('exercise-understood').checked
    };
  }

  function persistFields(value) {
    if (loadError) throw new Error('Saved checks could not be loaded.');
    window.sessionStorage.setItem(session.checksKey, JSON.stringify({ ...value, savedAt: Date.now() }));
  }

  function update() {
    const current = fields();
    const gearComplete = !!helmetDecision && current.gear['eye-protection'] && current.gear.footwear &&
      (helmetDecision !== 'wear' || current.gear.helmet);
    const complete = !loadError && gearComplete && !!current.size && current.exerciseUnderstood;
    byId('size-counter').textContent = (current.size ? 1 : 0) + ' of 1 selected';
    byId('gear-counter').textContent = gearIds.filter((id) => current.gear[id]).length + ' of ' + gearIds.length + ' verified';
    byId('exercise-counter').textContent = (current.exerciseUnderstood ? 1 : 0) + ' of 1 checked';
    byId('other-required').hidden = !!current.size && current.exerciseUnderstood;
    byId('gate-message').hidden = complete;
    continueButton.disabled = !complete;
  }

  sectionButtons.forEach((button) => {
    button.addEventListener('click', () => {
      sectionButtons.forEach((item) => {
        const selected = item === button;
        item.setAttribute('aria-pressed', String(selected));
        byId(item.dataset.section + '-panel').hidden = !selected;
      });
      document.querySelector('.checklist-content').scrollTop = 0;
    });
  });
  [...sizeInputs, ...gearIds.map(byId), byId('exercise-understood')].forEach((input) => input.addEventListener('change', update));
  actions.configure({ screen: 'Pre-test Checks', saveFields: fields, persistFields });

  byId('back-to-session').addEventListener('click', () => {
    try {
      if (!loadError) persistFields(fields());
    } catch (exception) {
      showError('An error occurred while saving, please try again.');
      return;
    }
    window.location.assign(session.url('04-session-information.html'));
  });

  function formatTimestamp(date) {
    const pad = (value) => String(value).padStart(2, '0');
    const hours = date.getHours();
    return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + '/' + date.getFullYear() + ' ' +
      pad(hours % 12 || 12) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + ' ' + (hours >= 12 ? 'PM' : 'AM');
  }

  continueButton.addEventListener('click', () => {
    update();
    if (continueButton.disabled) return;
    try {
      if (!session.instanceKey) throw new Error('Test instance is missing.');
      const instance = JSON.parse(window.sessionStorage.getItem(session.instanceKey));
      if (!instance || instance.testType !== 'mc') throw new Error('Motorcycle test instance is missing.');
      persistFields(fields());
      window.sessionStorage.setItem(session.instanceKey, JSON.stringify({ ...instance, skillTestTimestamp: formatTimestamp(new Date()) }));
    } catch (exception) {
      showError('An error occurred while saving, please try again.');
      return;
    }
    window.location.assign(session.url('06-motorcycle-skill-test.html'));
  });
  update();
})();
