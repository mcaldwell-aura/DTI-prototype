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
  // The review screen reuses this script with every tab open and no way to proceed.
  const reviewing = errorsElement.dataset.mode === 'review';
  if (reviewing && byId('review-content').hidden) return;
  const readOnly = reviewing && new URLSearchParams(window.location.search).get('result') === '1';
  const drafts = [{}, {}, {}, {}];
  let viewing = 0;
  let state;
  let drawing = null;

  function showSaveError(message) {
    saveError.textContent = message;
    saveError.hidden = false;
  }
  try {
    const instance = model.readInstance(session);
    state = instance.motorcycleSkillTest ? model.validate(instance.motorcycleSkillTest) : model.create();
    if (reviewing) {
      if (state.status !== 'review') return;
    } else if (state.status === 'review') {
      window.location.replace(session.url('07-motorcycle-review.html'));
      return;
    }
  } catch (error) {
    showSaveError('Unable to load the skill test. Return to the test and try again.');
    document.querySelectorAll('main button, main input').forEach((item) => { item.disabled = true; });
    canvas.style.pointerEvents = 'none';
    return;
  }
  const shown = () => reviewing ? viewing : state.active;
  const exercise = () => state.exercises[shown()];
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
  function notes(key, title) {
    const list = (exercise().notes?.[key] || []).map((note, index) => '<div class="note-row"><p>Examiner Note: ' +
      note.replace(/[&<>]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]) + '</p>' +
      (readOnly ? '' : '<button type="button" class="note-delete" data-note-remove="' + key + '" data-index="' + index +
        '" aria-label="Remove ' + title + ' note ' + (index + 1) + '"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"></path></svg></button>') +
      '</div>').join('');
    const entry = readOnly ? '' : '<div class="note-entry"><input type="text" class="note-input" data-note-draft="' + key +
      '" maxlength="256" placeholder="Type a note" aria-label="' + title + ' note"><button type="button" class="primary" data-note-add="' +
      key + '" disabled>Add Note</button></div>';
    return '<div class="notes">' + list + entry + '</div>';
  }
  function updateAddNote(key) {
    errorsElement.querySelector('[data-note-add="' + key + '"]').disabled = !(drafts[shown()][key] || '').trim();
  }
  function section(key, title, max, content) {
    return '<section class="error-section"><div class="error-heading"><h3>' + title + ' Errors</h3><span class="maximum">Maximum Points: ' + max + '</span></div><h4>Mark Errors</h4>' + content + notes(key, title) + '</section>';
  }
  function timingField(key, label, value, required, isDistance) {
    const isTime = key === 'time';
    const isSwerve = shown() === 3;
    const description = isDistance ? 'distance-allowed' :
      isTime ? 'speed-standard time-warning' : isSwerve ? 'reride-warning' : '';
    return '<label class="field"><span>' + label + (required ? ' <span class="required">*</span>' : '') +
      '</span><input data-field="' + key + '" type="text" inputmode="' + (isDistance ? 'numeric' : 'decimal') +
      '" maxlength="' + (isDistance ? '10' : '4') + '" placeholder="' + (isDistance ? '' : '0.00') + '"' +
      (required ? ' required' : '') + (description ? ' aria-describedby="' + description + '"' : '') + '>' +
      (isDistance ? '<span id="distance-allowed" class="distance-allowed"></span>' :
        isTime ? '<span id="speed-standard" class="distance-allowed">' + (isSwerve ? 'Swerve speed' : 'Speed') +
          ' standard .72 - 1.15 sec</span><span id="time-warning" class="timing-warning" role="status" hidden></span>' :
        isSwerve ? '<span id="reride-warning" class="timing-warning" role="status" hidden></span>' : '') + '</label>';
  }
  function updateTimingWarnings() {
    const values = exercise().errors;
    const valid = (time) => /^\d\.\d{2}$/.test(time);
    const time = Number(values.time);
    const outside = shown() === 2 ? time > 1.15 : time < 0.72 || time > 1.15;
    const firstWarning = byId('time-warning');
    firstWarning.hidden = !valid(values.time) || !outside || !!values.rerideTime;
    firstWarning.textContent = 'Exercise Time outside of speed range. Allow second attempt.';
    if (shown() === 3) {
      const rerideWarning = byId('reride-warning');
      const rerideTime = Number(values.rerideTime);
      rerideWarning.hidden = !valid(values.rerideTime) || (rerideTime >= 0.72 && rerideTime <= 1.15);
      rerideWarning.textContent = 'Second attempt outside of speed range. No re-attempts allowed.';
      byId('exercise-failed').hidden = rerideWarning.hidden;
    }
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
    if (shown() === 0) {
      const headings = [1, 2, 3, 4, 5].map((number) => '<th scope="col">Cone ' + number + '</th>').join('');
      const row = (key, label) => '<tr><th scope="row">' + label + '</th>' + values[key].map((value, index) =>
        '<td>' + stepper(key, label + ' at cone ' + (index + 1), value, index) + '</td>').join('') + '</tr>';
      errorsElement.innerHTML = section('coneWeave', 'Cone Weave', 10, '<table class="cone-grid"><thead><tr><th scope="col"></th>' + headings +
        '</tr></thead><tbody>' + row('tireSkips', 'Tire Skips') + row('footDown', 'Foot Down') + '</tbody></table>' +
        '<p class="points" id="cone-points"></p>') +
        section('normalStop', 'Normal Stop', 8, '<div class="error-options">' + option('skid', 'Skid', values.skid) +
          option('stoppingPosition', 'Stopping Position', values.stoppingPosition) + '</div>');
      updatePoints();
    } else if (shown() === 1) {
      errorsElement.innerHTML = section('turnFromStop', 'Turn From a Stop', 6, '<div class="error-options"><span>Path</span>' +
        stepper('pathCount', 'Turn From a Stop Path', values.pathCount) +
        option('turnFootDown', 'Foot Down', values.turnFootDown) + '</div><p class="points" id="path-points"></p>') +
        section('uTurn', 'U-Turn', 10, '<div class="error-options">' + option('uTurnPath', 'Path', values.uTurnPath) +
        option('uTurnFootDown', 'Foot Down', values.uTurnFootDown) + '</div>');
      updatePoints();
    } else {
      const fields = timingField('time', 'Exercise Time', values.time, true, false) +
        timingField('rerideTime', 'Re-ride Time', values.rerideTime, false, false) +
        (shown() === 2 ? timingField('stoppingDistance', 'Stopping Distance', values.stoppingDistance, true, true) : '');
      const points = shown() === 2 ? '<div class="points-select"><span>Points</span><div class="error-options" role="group" aria-label="Points">' +
        [1, 2, 3, 4, 5].map((point) => '<button type="button" class="error-option" data-points="' + point +
          '" aria-label="' + point + (point === 1 ? ' point' : ' points') + '" aria-pressed="' + (values.points === point) + '">' + point + '</button>').join('') +
        '</div></div>' : '';
      const path = shown() === 3 ? '<div class="error-options swerve-options">' +
        option('swervePath', 'Path', values.swervePath === true) +
        '<button type="button" id="exercise-failed" class="error-option" aria-pressed="true" aria-disabled="true" hidden>Exercise Failed</button></div>' : '';
      errorsElement.innerHTML = section(shown() === 2 ? 'quickStop' : 'obstacleSwerve', shown() === 2 ? 'Quick Stop' : 'Obstacle Swerve', 5, fields + points + path);
      errorsElement.querySelectorAll('[data-field]').forEach((input) => { input.value = values[input.dataset.field]; });
      updateTimingWarnings();
      if (shown() === 2) updateDistance();
    }
    errorsElement.querySelectorAll('[data-note-draft]').forEach((input) => {
      input.value = drafts[shown()][input.dataset.noteDraft] || '';
      updateAddNote(input.dataset.noteDraft);
    });
    if (readOnly) errorsElement.querySelectorAll('button, input').forEach((item) => { item.disabled = true; });
  }
  function updatePoints() {
    const values = exercise().errors;
    if (shown() === 0) byId('cone-points').textContent = 'Tire Skips: ' + model.rowPoints(values.tireSkips) +
      ' points · Foot Down: ' + model.rowPoints(values.footDown) + ' points';
    if (shown() === 1) byId('path-points').textContent = 'Path: ' + model.rowPoints([values.pathCount]) + ' points';
  }
  function renderControls() {
    byId('stall-count').value = state.engineStalling;
    byId('stall-minus').disabled = readOnly || state.engineStalling === 0;
    byId('stall-plus').disabled = readOnly || state.engineStalling === 4;
    byId('stall-warning').hidden = state.engineStalling !== 4;
    byId('undo').disabled = exercise().historyIndex === 0;
    byId('redo').disabled = exercise().historyIndex === exercise().history.length - 1;
    byId('clear').disabled = currentDrawing().length === 0;
  }
  function render() {
    for (let index = 0; index < 4; index++) {
      const tab = byId('exercise-tab-' + index);
      tab.disabled = !reviewing && index !== state.active;
      tab.setAttribute('aria-selected', String(index === shown()));
      tab.tabIndex = index === shown() ? 0 : -1;
    }
    byId('exercise-panel').setAttribute('aria-labelledby', 'exercise-tab-' + shown());
    byId('instruction').textContent = model.instructions[shown()];
    if (!reviewing) nextButton.textContent = state.active === 3 ? 'Review test' : 'Next exercise';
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
    if (button.dataset.noteAdd) {
      const key = button.dataset.noteAdd;
      const note = (drafts[shown()][key] || '').trim().slice(0, 256);
      if (!note) return;
      exercise().notes = { ...exercise().notes, [key]: [...(exercise().notes?.[key] || []), note] };
      delete drafts[shown()][key];
      renderErrors();
    } else if (button.dataset.noteRemove) {
      exercise().notes[button.dataset.noteRemove].splice(Number(button.dataset.index), 1);
      renderErrors();
    } else if (button.dataset.step) {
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
    } else if (button.dataset.points && shown() === 2) {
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
    if (input.dataset.noteDraft) {
      drafts[shown()][input.dataset.noteDraft] = input.value;
      updateAddNote(input.dataset.noteDraft);
      return;
    }
    const key = input.dataset.field;
    if (!key) return;
    const digits = input.value.replace(/\D/g, '').slice(0, key === 'stoppingDistance' ? 10 : 3);
    input.value = key === 'stoppingDistance' ? digits : digits.length > 1 ? digits[0] + '.' + digits.slice(1) : digits;
    exercise().errors[key] = input.value;
    if (shown() >= 2 && (key === 'time' || key === 'rerideTime')) updateTimingWarnings();
    if (shown() === 2 && (key === 'time' || key === 'rerideTime')) updateDistance();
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
  if (reviewing) {
    const show = (index) => {
      viewing = index;
      render();
    };
    for (let index = 0; index < 4; index++) {
      const tab = byId('exercise-tab-' + index);
      tab.addEventListener('click', () => show(index));
      tab.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: 3, ArrowRight: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        show((index + step) % 4);
        byId('exercise-tab-' + viewing).focus();
      });
    }
    if (readOnly) {
      byId('draw-actions').hidden = true;
      canvas.style.pointerEvents = 'none';
    }
    // Edits made during review must still satisfy the required fields before the result is shown.
    window.DTIMotorcycleReview = {
      ready() {
        for (const index of [2, 3]) {
          const reason = model.incompleteReason({ ...state, active: index });
          if (!reason) continue;
          show(index);
          validation.textContent = 'Exercise ' + (index + 1) + ': ' + reason;
          validation.hidden = false;
          return false;
        }
        return persist();
      }
    };
    render();
    return;
  }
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
