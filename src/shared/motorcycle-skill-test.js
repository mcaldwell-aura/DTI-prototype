(() => {
  const session = window.DTIRouteSession;
  const model = window.DTIMotorcycleSkill;
  const byId = (id) => document.getElementById(id);
  const canvas = byId('diagram-canvas');
  const errorsElement = byId('errors');
  const nextButton = byId('next-exercise');
  const overlay = byId('confirm-overlay');
  const validation = byId('validation');
  const saveError = byId('save-error');
  let state;
  let drawing = null;

  function showSaveError(message) {
    saveError.textContent = message;
    saveError.hidden = false;
  }
  try {
    const instance = model.readInstance(session);
    state = instance.motorcycleSkillTest ? model.validate(instance.motorcycleSkillTest) : model.create();
    if (state.status === 'review') {
      window.location.replace(session.url('07-motorcycle-review.html'));
      return;
    }
  } catch (error) {
    showSaveError('Unable to load the skill test. Return to the test and try again.');
    document.querySelectorAll('main button, main input').forEach((item) => { item.disabled = true; });
    canvas.style.pointerEvents = 'none';
    return;
  }
  const exercise = () => state.exercises[state.active];
  const currentDrawing = () => exercise().history[exercise().historyIndex];
  function persist(candidate = state, timestamp) {
    try {
      model.save(session, candidate, timestamp);
      saveError.hidden = true;
      return true;
    } catch (error) {
      showSaveError('An error occurred while saving, please try again.');
      return false;
    }
  }
  function hideValidation() {
    validation.hidden = true;
  }
  function stepper(key, label, value, index) {
    const attrs = ' data-key="' + key + '"' + (index === undefined ? '' : ' data-index="' + index + '"');
    return '<span class="stepper"><button type="button" data-step="-1"' + attrs + ' aria-label="Decrease ' + label + '"' +
      (value === 0 ? ' disabled' : '') + '>−</button><input readonly aria-label="' + label + '" value="' + value +
      '"><button type="button" data-step="1"' + attrs + ' aria-label="Increase ' + label + '"' +
      (value === Number.MAX_SAFE_INTEGER ? ' disabled' : '') + '>+</button></span>';
  }
  function option(key, label, selected) {
    return '<button type="button" class="error-option" data-toggle="' + key + '" aria-pressed="' + selected + '">' + label + '</button>';
  }
  function section(title, max, content) {
    return '<section class="error-section"><div class="error-heading"><h3>' + title + ' Errors</h3><span class="maximum">Maximum Points: ' + max + '</span></div><h4>Mark Errors</h4>' + content + '</section>';
  }
  function timingField(key, label, value, required, isDistance) {
    const isSwerveTime = state.active === 3 && key === 'time';
    const description = isDistance ? 'distance-allowed' : isSwerveTime ? 'swerve-standard' : '';
    return '<label class="field"><span>' + label + (required ? ' <span class="required">*</span>' : '') +
      '</span><input data-field="' + key + '" type="text" inputmode="' + (isDistance ? 'numeric' : 'decimal') +
      '" maxlength="' + (isDistance ? '10' : '4') + '" placeholder="' + (isDistance ? '' : '0.00') + '"' +
      (required ? ' required' : '') + (description ? ' aria-describedby="' + description + '"' : '') + '>' +
      (isDistance ? '<span id="distance-allowed" class="distance-allowed"></span>' :
        isSwerveTime ? '<span id="swerve-standard" class="distance-allowed">Swerve speed standard .72 - 1.15 sec</span>' : '') + '</label>';
  }
  function updateDistance() {
    const values = exercise().errors;
    const distance = model.allowedDistance(values.rerideTime || values.time);
    byId('distance-allowed').textContent = distance === null
      ? 'Distance Allowed: Enter a valid time.'
      : 'Distance Allowed: ' + distance + ' feet';
  }
  function renderErrors() {
    const values = exercise().errors;
    if (state.active === 0) {
      const headings = [1, 2, 3, 4, 5].map((number) => '<th scope="col">Cone ' + number + '</th>').join('');
      const row = (key, label) => '<tr><th scope="row">' + label + '</th>' + values[key].map((value, index) =>
        '<td>' + stepper(key, label + ' at cone ' + (index + 1), value, index) + '</td>').join('') + '</tr>';
      errorsElement.innerHTML = section('Cone Weave', 10, '<table class="cone-grid"><thead><tr><th scope="col"></th>' + headings +
        '</tr></thead><tbody>' + row('tireSkips', 'Tire Skips') + row('footDown', 'Foot Down') + '</tbody></table>' +
        '<p class="points" id="cone-points"></p>') +
        section('Normal Stop', 8, '<div class="error-options">' + option('skid', 'Skid', values.skid) +
          option('stoppingPosition', 'Stopping Position', values.stoppingPosition) + '</div>');
      updatePoints();
    } else if (state.active === 1) {
      errorsElement.innerHTML = section('Turn From a Stop', 6, '<div class="error-options"><span>Path</span>' +
        stepper('pathCount', 'Turn From a Stop Path', values.pathCount) +
        option('turnFootDown', 'Foot Down', values.turnFootDown) + '</div><p class="points" id="path-points"></p>') +
        section('U-Turn', 10, '<div class="error-options">' + option('uTurnPath', 'Path', values.uTurnPath) +
        option('uTurnFootDown', 'Foot Down', values.uTurnFootDown) + '</div>');
      updatePoints();
    } else {
      const fields = timingField('time', state.active === 3 ? 'Exercise Time' : 'Time', values.time, true, false) +
        timingField('rerideTime', 'Re-ride Time', values.rerideTime, false, false) +
        (state.active === 2 ? timingField('stoppingDistance', 'Stopping Distance', values.stoppingDistance, true, true) : '');
      const points = state.active === 2 ? '<div class="points-select"><span>Points</span><div class="error-options" role="group" aria-label="Points">' +
        [1, 2, 3, 4, 5].map((point) => '<button type="button" class="error-option" data-points="' + point +
          '" aria-label="' + point + (point === 1 ? ' point' : ' points') + '" aria-pressed="' + (values.points === point) + '">' + point + '</button>').join('') +
        '</div></div>' : '';
      const path = state.active === 3 ? '<div class="error-options swerve-options">' +
        option('swervePath', 'Path', values.swervePath === true) + '</div>' : '';
      errorsElement.innerHTML = section(state.active === 2 ? 'Quick Stop' : 'Obstacle Swerve', 5, fields + points + path);
      errorsElement.querySelectorAll('[data-field]').forEach((input) => { input.value = values[input.dataset.field]; });
      if (state.active === 2) updateDistance();
    }
  }
  function updatePoints() {
    const values = exercise().errors;
    if (state.active === 0) byId('cone-points').textContent = 'Tire Skips: ' + model.rowPoints(values.tireSkips) +
      ' points · Foot Down: ' + model.rowPoints(values.footDown) + ' points';
    if (state.active === 1) byId('path-points').textContent = 'Path: ' + model.rowPoints([values.pathCount]) + ' points';
  }
  function renderControls() {
    byId('stall-count').value = state.engineStalling;
    byId('stall-minus').disabled = state.engineStalling === 0;
    byId('stall-plus').disabled = state.engineStalling === 4;
    byId('stall-warning').hidden = state.engineStalling !== 4;
    byId('undo').disabled = exercise().historyIndex === 0;
    byId('redo').disabled = exercise().historyIndex === exercise().history.length - 1;
    byId('clear').disabled = currentDrawing().length === 0;
  }
  function render() {
    for (let index = 0; index < 4; index++) {
      const tab = byId('exercise-tab-' + index);
      tab.disabled = index !== state.active;
      tab.setAttribute('aria-selected', String(index === state.active));
      tab.tabIndex = index === state.active ? 0 : -1;
    }
    byId('exercise-panel').setAttribute('aria-labelledby', 'exercise-tab-' + state.active);
    byId('instruction').textContent = model.instructions[state.active];
    nextButton.textContent = state.active === 3 ? 'Review test' : 'Next exercise';
    byId('exercise-panel').querySelector('.exercise-detail').scrollTop = 0;
    renderErrors();
    renderControls();
    model.paint(canvas, currentDrawing());
    hideValidation();
  }
  errorsElement.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const values = exercise().errors;
    if (button.dataset.step) {
      const key = button.dataset.key;
      const index = button.dataset.index;
      const oldValue = index === undefined ? values[key] : values[key][Number(index)];
      const next = oldValue + Number(button.dataset.step);
      if (!Number.isSafeInteger(next) || next < 0) return;
      if (index === undefined) values[key] = next;
      else values[key][Number(index)] = next;
      const wrapper = button.closest('.stepper');
      wrapper.querySelector('input').value = next;
      wrapper.querySelector('[data-step="-1"]').disabled = next === 0;
      wrapper.querySelector('[data-step="1"]').disabled = next === Number.MAX_SAFE_INTEGER;
      updatePoints();
    } else if (button.dataset.points && state.active === 2) {
      const points = Number(button.dataset.points);
      if (!Number.isInteger(points) || points < 1 || points > 5) return;
      values.points = values.points === points ? null : points;
      errorsElement.querySelectorAll('[data-points]').forEach((item) => {
        item.setAttribute('aria-pressed', String(Number(item.dataset.points) === values.points));
      });
    } else if (button.dataset.toggle) {
      const key = button.dataset.toggle;
      values[key] = !values[key];
      button.setAttribute('aria-pressed', String(values[key]));
    } else return;
    hideValidation();
    persist();
  });
  errorsElement.addEventListener('input', (event) => {
    const input = event.target;
    const key = input.dataset.field;
    if (!key) return;
    const digits = input.value.replace(/\D/g, '').slice(0, key === 'stoppingDistance' ? 10 : 3);
    input.value = key === 'stoppingDistance' ? digits : digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits;
    exercise().errors[key] = input.value;
    if (state.active === 2 && (key === 'time' || key === 'rerideTime')) updateDistance();
    hideValidation();
    persist();
  });
  ['minus', 'plus'].forEach((direction) => {
    byId('stall-' + direction).addEventListener('click', () => {
      state.engineStalling = Math.max(0, Math.min(4, state.engineStalling + (direction === 'plus' ? 1 : -1)));
      renderControls();
      persist();
    });
  });
  function addDrawing(strokes) {
    const item = exercise();
    item.history = item.history.slice(0, item.historyIndex + 1);
    item.history.push(strokes);
    item.historyIndex++;
    renderControls();
    model.paint(canvas, currentDrawing());
    persist();
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  canvas.addEventListener('pointerdown', (event) => {
    if (drawing) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawing = [point(event)];
    model.paint(canvas, [...currentDrawing(), drawing]);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!drawing) return;
    drawing.push(point(event));
    model.paint(canvas, [...currentDrawing(), drawing]);
  });
  function finishDrawing() {
    if (!drawing) return;
    const stroke = drawing;
    drawing = null;
    addDrawing([...currentDrawing(), stroke]);
  }
  canvas.addEventListener('pointerup', finishDrawing);
  canvas.addEventListener('pointercancel', finishDrawing);
  ['undo', 'redo'].forEach((direction) => {
    byId(direction).addEventListener('click', () => {
      exercise().historyIndex += direction === 'undo' ? -1 : 1;
      renderControls();
      model.paint(canvas, currentDrawing());
      persist();
    });
  });
  byId('clear').addEventListener('click', () => addDrawing([]));
  function closeDialog() {
    overlay.hidden = true;
    nextButton.focus();
  }
  function completeExercise(next) {
    const item = next.exercises[next.active];
    item.history = [item.history[item.historyIndex]];
    item.historyIndex = 0;
    item.completed = true;
  }
  byId('cancel-proceed').addEventListener('click', closeDialog);
  overlay.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeDialog(); }
    if (event.key === 'Tab') {
      const first = byId('cancel-proceed'), last = byId('confirm-proceed');
      if ((!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  });
  nextButton.addEventListener('click', () => {
    if (drawing) return;
    const reason = model.incompleteReason(state);
    if (reason) {
      validation.textContent = reason;
      validation.hidden = false;
      return;
    }
    if (state.active < 3) {
      overlay.hidden = false;
      byId('cancel-proceed').focus();
      return;
    }
    const next = model.copy(state);
    completeExercise(next);
    next.status = 'review';
    if (!persist(next, model.formatTimestamp(new Date()))) return;
    state = next;
    window.location.assign(session.url('07-motorcycle-review.html'));
  });
  byId('confirm-proceed').addEventListener('click', () => {
    const next = model.copy(state);
    completeExercise(next);
    next.active++;
    if (!persist(next)) return;
    state = next;
    overlay.hidden = true;
    render();
    byId('exercise-tab-' + state.active).focus();
  });
  render();
})();
