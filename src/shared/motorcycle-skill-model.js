(() => {
  const instructions = [
    'Starting from the T, ride to the right of the first cone, to the left of the second, and so on. Weave past all five cones without touching or skipping a cone or putting a foot down. Turn left and ride toward the opposite side of the course, and make a smooth non-skidding stop with your front tire inside the box. Do not touch the lines. Remain stopped.',
    'Starting from the T, make a right turn between the boundary lines. Do not touch either line or put a foot down. Diagonally, cross to the opposite side of the track and make a left U-turn inside the painted box at the far end of the track. Do not touch the solid line (motorcycles 600cc/40HP or more) or the dashed line (motorcycles less than 600cc/40HP) or put a foot down. Stop with your front tire inside the box and remained stopped.',
    'Starting from the T, accelerate straight ahead and stabilize your speed between 12-18 mph before you reach the first line. Maintain a steady speed through the timing zone. When your front tire crosses the second line, stop as fast as you safely can. You will not lost points if you skid. Remain stopped; do not allow your motorcycle to roll in either direction.',
    'Starting at the same T, accelerate straight ahead, stabilizing your speed between 12-18 mph before you reach the first line. Maintain a steady speed through the timing zone. When your front tire crosses the second line, swerve right or left, as directed by the examiner. Avoid the obstacle line and stay inside the sideline, do not touch either line. Stop smoothly.'
  ];
  const errors = () => [
    { tireSkips: [0, 0, 0, 0, 0], footDown: [0, 0, 0, 0, 0], skid: false, stoppingPosition: false },
    { pathCount: 0, turnFootDown: false, uTurnPath: false, uTurnFootDown: false },
    { time: '', rerideTime: '', stoppingDistance: '', points: null },
    { time: '', rerideTime: '', swervePath: false }
  ];
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const create = () => ({
    version: 1, active: 0, engineStalling: 0, status: 'in-progress',
    exercises: errors().map((entry) => ({ errors: entry, completed: false, history: [[]], historyIndex: 0 }))
  });
  const count = (value) => Number.isSafeInteger(value) && value >= 0;
  const bool = (value) => typeof value === 'boolean';
  const digits = (value) => typeof value === 'string' && /^\d*$/.test(value);
  const partialTime = (value) => typeof value === 'string' && /^(?:\d(?:\.\d{0,2})?)?$/.test(value);
  const validTime = (value) => /^\d\.\d{2}$/.test(value);
  function allowedDistance(time) {
    if (!validTime(time)) return null;
    const hundredths = Number(time.replace('.', ''));
    if (hundredths < 72) return null;
    const limits = [[75, 20], [79, 18], [84, 16], [90, 14], [97, 13], [105, 11], [114, 9]];
    return limits.find(([upper]) => hundredths <= upper)?.[1] ?? 8;
  }
  const rowPoints = (values) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    return total === 0 ? 0 : total === 1 ? 3 : 5;
  };
  function validate(state) {
    if (!state || state.version !== 1 || !Number.isInteger(state.active) || state.active < 0 || state.active > 3 ||
        !count(state.engineStalling) || state.engineStalling > 4 || !['in-progress', 'review'].includes(state.status) ||
        (state.status === 'review' && state.active !== 3) ||
        !Array.isArray(state.exercises) || state.exercises.length !== 4) throw new Error('Invalid skill test.');
    state.exercises.forEach((exercise, index) => {
      if (!exercise || !bool(exercise.completed) || exercise.completed !== (index < state.active || state.status === 'review') ||
          !Array.isArray(exercise.history) || !exercise.history.length || !Number.isInteger(exercise.historyIndex) ||
          exercise.historyIndex < 0 || exercise.historyIndex >= exercise.history.length ||
          !exercise.history.every((drawing) => Array.isArray(drawing) && drawing.every((stroke) =>
            Array.isArray(stroke) && stroke.length > 0 && stroke.every((point) =>
              point && Number.isFinite(point.x) && point.x >= 0 && point.x <= 1 &&
              Number.isFinite(point.y) && point.y >= 0 && point.y <= 1)))) throw new Error('Invalid exercise.');
    });
    const validNotes = (notes) => notes === undefined || (!!notes && typeof notes === 'object' &&
      Object.values(notes).every((list) => Array.isArray(list) && list.every((note) => typeof note === 'string' && note.length <= 256)));
    if (!state.exercises.every((exercise) => validNotes(exercise.notes))) throw new Error('Invalid exercise notes.');
    const [one, two, three, four] = state.exercises.map((exercise) => exercise.errors);
    if (!one || ![one.tireSkips, one.footDown].every((row) => Array.isArray(row) && row.length === 5 && row.every(count)) ||
        !bool(one.skid) || !bool(one.stoppingPosition) || !two || !count(two.pathCount) ||
        ![two.turnFootDown, two.uTurnPath, two.uTurnFootDown].every(bool) ||
        !three || !partialTime(three.time) || !partialTime(three.rerideTime) || !digits(three.stoppingDistance) ||
        (three.points != null && (!Number.isInteger(three.points) || three.points < 1 || three.points > 5)) ||
        !four || !partialTime(four.time) || !partialTime(four.rerideTime) ||
        (four.swervePath !== undefined && !bool(four.swervePath))) throw new Error('Invalid exercise errors.');
    return state;
  }
  function incompleteReason(state) {
    const entry = state.exercises[state.active].errors;
    if (state.active >= 2 && !validTime(entry.time)) return 'Enter a time in the format 0.00.';
    if (state.active >= 2 && entry.rerideTime && !validTime(entry.rerideTime)) return 'Enter a re-ride time in the format 0.00.';
    if (state.active === 2 && allowedDistance(entry.time) === null) return 'Time must be at least 0.72.';
    if (state.active === 2 && entry.rerideTime && allowedDistance(entry.rerideTime) === null) return 'Re-ride time must be at least 0.72.';
    if (state.active === 2 && !entry.stoppingDistance) return 'Enter the stopping distance.';
    return '';
  }
  function formatTimestamp(date) {
    const pad = (value) => String(value).padStart(2, '0');
    const hours = date.getHours();
    return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + '/' + date.getFullYear() + ' ' +
      pad(hours % 12 || 12) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + ' ' + (hours >= 12 ? 'PM' : 'AM');
  }
  function readInstance(session) {
    if (!session.instanceKey) throw new Error('Missing test instance.');
    const instance = JSON.parse(window.sessionStorage.getItem(session.instanceKey));
    if (!instance || instance.testType !== 'mc') throw new Error('Missing motorcycle test instance.');
    return instance;
  }
  function save(session, state, reviewTimestamp) {
    validate(state);
    const instance = readInstance(session);
    const update = { ...instance, motorcycleSkillTest: state };
    if (reviewTimestamp) update.reviewTimestamp = reviewTimestamp;
    window.sessionStorage.setItem(session.instanceKey, JSON.stringify(update));
  }
  function paint(canvas, strokes) {
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.strokeStyle = '#B42318';
    context.fillStyle = '#B42318';
    context.lineWidth = 8;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    strokes.forEach((stroke) => {
      context.beginPath();
      context.moveTo(stroke[0].x * canvas.width, stroke[0].y * canvas.height);
      if (stroke.length === 1) context.lineTo(stroke[0].x * canvas.width + 0.1, stroke[0].y * canvas.height + 0.1);
      else stroke.slice(1).forEach((point) => context.lineTo(point.x * canvas.width, point.y * canvas.height));
      context.stroke();
    });
  }
  window.DTIMotorcycleSkill = { instructions, create, validate, copy, rowPoints, allowedDistance, incompleteReason, formatTimestamp, readInstance, save, paint };
})();
