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
      const sample = instance.motorcycleSkillTest || model.create();
      [[2, 'time', '1.23'], [2, 'stoppingDistance', '15'], [3, 'time', '1.45']].forEach(([index, key, value]) => {
        const entry = sample.exercises[index].errors;
        if (entry[key]) return;
        entry[key] = value;
        sampled = true;
      });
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
  byId('review-content').hidden = false;
})();
