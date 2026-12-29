(() => {
  const model = window.DTIMotorcycleSkill;
  const byId = (id) => document.getElementById(id);
  let state;
  let instance;
  try {
    instance = model.readInstance(window.DTIRouteSession);
    const params = new URLSearchParams(window.location.search);
    // Opened without finishing the earlier steps: fill the gaps so testers can still view this screen.
    let sampled = false;
    if (instance.motorcycleSkillTest?.status !== 'review') {
      let sample = instance.motorcycleSkillTest;
      if (!sample) {
        sample = model.create();
        sample.exercises[2].errors.time = '1.23';
        sample.exercises[2].errors.stoppingDistance = '15';
        sample.exercises[3].errors.time = '1.45';
        sampled = true;
      }
      sample.active = 3;
      sample.status = 'review';
      sample.exercises.forEach((exercise) => { exercise.completed = true; });
      model.save(window.DTIRouteSession, sample, model.formatTimestamp(new Date()));
      instance = model.readInstance(window.DTIRouteSession);
    }
    if (params.get('result') === '1' && !instance.examinerSignature) {
      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = 400;
      sampleCanvas.height = 140;
      const sampleContext = sampleCanvas.getContext('2d');
      sampleContext.fillStyle = '#FFFFFF';
      sampleContext.fillRect(0, 0, 400, 140);
      sampleContext.fillStyle = '#202938';
      sampleContext.font = 'italic 28px sans-serif';
      sampleContext.fillText('Demo signature', 20, 75);
      instance.examinerSignature = {
        signature: sampleCanvas.toDataURL('image/png'), signedBy: 'Morgan Alvarez',
        timestamp: model.formatTimestamp(new Date())
      };
      window.sessionStorage.setItem(window.DTIRouteSession.instanceKey, JSON.stringify(instance));
      sampled = true;
    }
    if (params.get('result') === '1') {
      document.title = 'DTI Examiner - Motorcycle result';
      byId('review-title').textContent = 'Test result';
      byId('review-note').textContent = 'Read-only result preview. No outcome is calculated or submitted.';
    }
    if (sampled) {
      byId('review-note').textContent += ' Sample data shown.';
    }
    state = model.validate(instance.motorcycleSkillTest);
    if (state.status !== 'review' || !instance.reviewTimestamp) throw new Error('Review is not available.');
  } catch (error) {
    byId('load-error').hidden = false;
    return;
  }
  byId('review-timestamp').textContent = instance.reviewTimestamp;
  byId('stall-count').textContent = state.engineStalling;
  byId('stall-warning').hidden = state.engineStalling !== 4;
  byId('review-content').hidden = false;
  const yesNo = (value) => value ? 'Yes' : 'No';
  const formatRow = (values) => values.map((value, index) => 'Cone ' + (index + 1) + ': ' + value).join(', ');
  state.exercises.forEach((exercise, index) => {
    const entry = exercise.errors;
    const lines = index === 0 ? [
      'Cone Weave - Tire Skips: ' + formatRow(entry.tireSkips),
      'Cone Weave - Foot Down: ' + formatRow(entry.footDown),
      'Normal Stop - Skid: ' + yesNo(entry.skid),
      'Normal Stop - Stopping Position: ' + yesNo(entry.stoppingPosition)
    ] : index === 1 ? [
      'Turn From a Stop - Path: ' + entry.pathCount,
      'Turn From a Stop - Foot Down: ' + yesNo(entry.turnFootDown),
      'U-Turn - Path: ' + yesNo(entry.uTurnPath),
      'U-Turn - Foot Down: ' + yesNo(entry.uTurnFootDown)
    ] : [
      'Time: ' + entry.time,
      'Re-ride Time: ' + (entry.rerideTime || 'Not recorded'),
      ...(index === 2 ? ['Stopping Distance: ' + entry.stoppingDistance,
        'Points: ' + (entry.points ?? 'Not recorded')] :
        ['Path: ' + (entry.swervePath === undefined ? 'Not recorded' : yesNo(entry.swervePath))])
    ];
    const details = document.createElement('details');
    details.open = index === 0;
    const summary = document.createElement('summary');
    summary.textContent = 'Exercise ' + (index + 1);
    const content = document.createElement('div');
    content.className = 'exercise';
    const diagram = document.createElement('div');
    diagram.className = 'diagram';
    const image = document.createElement('img');
    image.src = 'shared/images/motorcycle-exercise-placeholder.png';
    image.alt = 'Exercise ' + (index + 1) + ' placeholder diagram';
    const canvas = document.createElement('canvas');
    canvas.width = 553;
    canvas.height = 1340;
    canvas.setAttribute('aria-label', 'Saved diagram markings for exercise ' + (index + 1));
    diagram.append(image, canvas);
    const data = document.createElement('div');
    const instruction = document.createElement('p');
    instruction.className = 'instruction';
    instruction.textContent = model.instructions[index];
    const errors = document.createElement('p');
    errors.className = 'review-data';
    errors.textContent = lines.join('\n');
    data.append(instruction, errors);
    content.append(diagram, data);
    details.append(summary, content);
    byId('exercises').appendChild(details);
    model.paint(canvas, exercise.history[exercise.historyIndex]);
  });
})();
