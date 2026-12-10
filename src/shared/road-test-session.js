(() => {
  const session = window.DTIRouteSession;
  const params = new URLSearchParams(window.location.search);
  const safetyLabels = [
    'Locate speedometer',
    'Engage and disengage emergency brakes',
    'Locate defroster',
    'Locate hazard lights and demonstrate',
    'Demonstrate hand signals (left, right, and stop)',
    'Locate high beams and demonstrate',
    'Locate windshield wipers and demonstrate',
    'When active emergency vehicles approach you, what side of the road must you yield to?'
  ];
  const rubric = [
    { name: 'Severe - 10 Points Each', items: [
      { id: 'full-stop', label: 'Fails to make full stop at sign/light', points: 10 },
      { id: 'yield', label: 'Fails to yield', points: 10 },
      { id: 'following', label: 'Following distance', points: 10 },
      { id: 'center-line', label: 'Crowding center line', points: 10 },
      { id: 'impeding', label: 'Impeding the flow of traffic', points: 10 },
      { id: 'speeding', label: 'Speeding (5-9) mph', points: 10 }
    ] },
    { name: 'Moderate - 4 Points Each', items: [
      { id: 'seat-belt', label: 'Not wearing a seat belt', points: 4 },
      { id: 'signaling', label: 'Signaling', points: 4 },
      { id: 'brakes', label: 'Improper use of brakes', points: 4 },
      { id: 'lane-choice', label: 'Choice of proper lane', points: 4 },
      { id: 'lane-change', label: 'Improper lane change', points: 4 },
      { id: 'curb-hit', label: 'Jump or hit curb', points: 4 },
      { id: 'curb-distance', label: 'Parking too far from the curb', points: 4 },
      { id: 'parking-space', label: 'Vehicle outside of parking space', points: 4 }
    ] },
    { name: 'Minor - 2 Points Each', items: [
      { id: 'operation', label: 'Operation of motor vehicle', points: 2 },
      { id: 'stop-position', label: 'Position after stopping', points: 2 },
      { id: 'waits', label: 'Waits too long', points: 2 },
      { id: 'slow', label: 'Too slow', points: 2 },
      { id: 'steering', label: 'Steering', points: 2 },
      { id: 'turn', label: 'Improper turn', points: 2 },
      { id: 'parallel', label: 'Vehicle not parallel with curb', points: 2 }
    ] }
  ];
  const elements = rubric.flatMap((group) => group.items);
  const stopFailureReason = 'Two failures to make a full stop at a sign/light';
  const manualFailureReasons = ['Major Violation', 'Dangerous Action', 'Vehicle Accident', 'Mechanical Failure'];
  const middleName = (params.get('middleName') || (params.has('firstName') || params.has('lastName') ? '' : 'A')).trim();
  const examinerFirst = (params.get('examinerFirstName') || '').trim() || 'Morgan';
  const examinerLast = (params.get('examinerLastName') || '').trim() || 'Alvarez';
  const examinerName = examinerFirst.charAt(0).toUpperCase() + '. ' + examinerLast;
  const customerName = [(params.get('firstName') || 'Jordan').trim(), middleName ? middleName.charAt(0).toUpperCase() + '.' : '', (params.get('lastName') || 'Reyes').trim()].filter(Boolean).join(' ');
  const identity = {
    testId: params.get('testId') || 'DTI-1042', testKey: session.roadTestStorageKey,
    customerName, testType: session.context.testType,
    testTypeLabel: session.context.testType === 'nc' ? 'Non-commercial road test' : session.context.testType === 'commercial' ? 'Commercial road test' : session.context.testType,
    siteId: session.context.siteId, siteName: session.context.siteName
  };
  const totalPoints = (saved) => saved.some((error) => error.points === null) ? null : saved.reduce((total, error) => total + error.points, 0);
  const validTime = (value) => Number.isFinite(value) && value > 0;
  const validLocation = (value) => value && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90 && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180 && value.simulated === true;
  const uuid = () => window.crypto.randomUUID();
  const elapsed = (startedAt, timestamp) => {
    const seconds = startedAt === null ? 0 : Math.max(0, Math.floor((timestamp - startedAt) / 1000));
    const hours = Math.floor(seconds / 3600);
    return (hours ? String(hours).padStart(2, '0') + ':' : '') + String(Math.floor(seconds / 60) % 60).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  };
  const timelineTime = (seconds) => {
    const whole = Math.max(0, Math.floor(seconds));
    return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
  };
  const stamp = () => ({ savedAt: Date.now(), location: { latitude: 33.4884, longitude: -112.1494, simulated: true }, loc: '33.4884, -112.1494' });
  const assertActive = (record) => {
    if (!record.startedAt || record.endedAt !== null) throw new Error('The road test is not active.');
  };
  const fullStops = (record) => record.saved.filter((error) => error.source === 'road' && error.elementId === 'full-stop');
  const needsStopFailure = (record) => fullStops(record).length >= 2
    && !record.events.some((event) => event.type === 'automatic-failure' && event.reason === stopFailureReason);
  const addedInReview = (record, error) => error.reviewAdded === true || error.postTest === true
    || (error.reviewAdded === undefined && record.reviewAt != null && error.savedAt > record.reviewAt);
  function isEarlyTermination(record, route, location) {
    if (record.events.some((event) => event.type === 'automatic-failure')) return false;
    if (!route || !validLocation(route.endLocation) || !validLocation(location)) throw new Error('Route or simulated location is unavailable. Cannot check distance to the end of the route.');
    const radians = (degrees) => degrees * Math.PI / 180;
    const lat1 = radians(location.latitude), lat2 = radians(route.endLocation.latitude);
    const dLat = lat2 - lat1, dLon = radians(route.endLocation.longitude - location.longitude);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    const miles = 3958.7613 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    return Math.round(miles * 1e9) / 1e9 > 0.5;
  }
  function validate(record) {
    if (!record || record.schemaVersion !== 2 || record.testKey !== identity.testKey
      || (record.startedAt !== null && !validTime(record.startedAt))
      || (record.endedAt !== null && (!validTime(record.endedAt) || !record.startedAt || record.endedAt < record.startedAt))
      || (record.reviewAt !== undefined && (!validTime(record.reviewAt) || !record.startedAt || record.reviewAt < record.startedAt))
      || !Array.isArray(record.saved) || !record.saved.every((error) => error && typeof error.id === 'string' && error.testKey === identity.testKey
        && typeof error.label === 'string' && typeof error.note === 'string' && typeof error.loc === 'string' && typeof error.time === 'string'
        && (error.source === 'road' || error.source === 'safety')
        && ((Number.isInteger(error.points) && error.points > 0) || (error.legacy && error.points === null))
        && (validTime(error.savedAt) || (error.legacy && error.savedAt === null))
        && ((error.noteAuthor === undefined && error.noteSavedAt === undefined)
          || (typeof error.noteAuthor === 'string' && error.noteAuthor.trim() && validTime(error.noteSavedAt)))
        && (validLocation(error.location) || (error.legacy && error.location === null)))
      || new Set(record.saved.map((error) => error.id)).size !== record.saved.length
      || !record.safetyResults || typeof record.safetyResults !== 'object' || Array.isArray(record.safetyResults)
      || !Object.entries(record.safetyResults).every(([id, value]) => safetyLabels[Number(id)] && String(Number(id)) === id && (value === 'pass' || value === 'fail'))
      || typeof record.safetyNote !== 'string'
      || !Array.isArray(record.events) || !record.events.every((event) => event && typeof event.id === 'string' && event.testKey === identity.testKey
        && ['automatic-failure', 'test-ended'].includes(event.type) && typeof event.reason === 'string' && validTime(event.savedAt) && validLocation(event.location)
        && (event.reasons === undefined || (Array.isArray(event.reasons) && event.reasons.length > 0
          && event.reasons.every((reason) => typeof reason === 'string' && reason.trim()) && new Set(event.reasons).size === event.reasons.length))
        && (event.occurredAt === undefined || event.occurredAt === null || validTime(event.occurredAt)))) {
      throw new Error('Invalid saved road test.');
    }
    if (record.evaluationPoints !== undefined && (!Array.isArray(record.evaluationPoints) || !record.evaluationPoints.every((point) =>
      point && typeof point.id === 'string' && point.testKey === identity.testKey && Number.isInteger(point.number) && point.number > 0
      && typeof point.name === 'string' && typeof point.street === 'string' && validTime(point.savedAt)
      && ['scored', 'skipped'].includes(point.status) && point.simulated === true
      && typeof point.skipReason === 'string' && (point.status !== 'skipped' || point.skipReason.trim())))) {
      throw new Error('Invalid saved evaluation points.');
    }
    if (record.submission !== undefined && (!record.submission || record.submission.mode !== 'mock'
      || record.submission.status !== 'saved-locally' || !validTime(record.submission.submittedAt)
      || record.submission.payload?.testKey !== identity.testKey || record.endedAt === null)) {
      throw new Error('Invalid saved prototype submission.');
    }
    if (record.submissionSteps !== undefined && (!Array.isArray(record.submissionSteps) || record.submissionSteps.length !== 3
      || !/^(?:completed,)*(?:(?:in-progress|failed),)?(?:not-started,)*$/.test(record.submissionSteps.join(',') + ','))) {
      throw new Error('Invalid saved submission status.');
    }
    if (record.annotations !== undefined && (!Array.isArray(record.annotations) || !record.annotations.every((note) =>
      note && typeof note.id === 'string' && typeof note.targetId === 'string'
      && typeof note.text === 'string' && note.text.trim() && note.text.length <= 256
      && typeof note.author === 'string' && note.author.trim() && validTime(note.savedAt)
      && (record.saved.some((error) => error.id === note.targetId)
        || record.events.some((event) => event.type === 'automatic-failure' && event.id === note.targetId))))) {
      throw new Error('Invalid saved event notes.');
    }
    return record;
  }
  function addNote(record, targetId, text, author) {
    assertReviewEditable(record);
    if (typeof text !== 'string' || !text.trim() || text.length > 256 || typeof author !== 'string' || !author.trim()) throw new Error('Enter a note of up to 256 characters.');
    if (!record.saved.some((error) => error.id === targetId)
      && !record.events.some((event) => event.type === 'automatic-failure' && event.id === targetId)) throw new Error('This event is no longer available.');
    return { ...record, annotations: (record.annotations || []).concat({ id: uuid(), targetId, text: text.trim(), author: author.trim(), savedAt: Date.now() }) };
  }
  function create(started = true) {
    return { schemaVersion: 2, ...identity, routeId: session.load()?.routeId || null, startedAt: started ? Date.now() : null, endedAt: null, saved: [], safetyResults: {}, safetyNote: '', events: [], totalErrorPoints: 0, handoff: null };
  }
  function read() {
    const raw = window.sessionStorage.getItem(identity.testKey);
    if (raw === null) return null;
    let record = JSON.parse(raw);
    if (record && record.schemaVersion === undefined) {
      if ((record.startedAt !== null && !validTime(record.startedAt)) || !record.safetyResults || typeof record.safetyNote !== 'string'
        || !Array.isArray(record.saved) || !record.saved.every((error) => error && typeof error.label === 'string' && typeof error.note === 'string' && typeof error.loc === 'string' && typeof error.time === 'string' && ['road', 'safety'].includes(error.source))) throw new Error('Invalid earlier prototype record.');
      const aliases = { 'Impeding flow of traffic': 'impeding', 'Not wearing seatbelt': 'seat-belt', 'Parked too far from curb': 'curb-distance', 'Vehicle outside of parking space': 'parking-space', 'Vehicle not parallel with curb': 'parallel' };
      record = { ...create(false), ...record, saved: record.saved.map((error, index) => {
        const element = elements.find((item) => item.label === error.label || item.id === aliases[error.label]);
        return { ...error, id: 'legacy-' + index, testKey: identity.testKey, elementId: error.source === 'safety' ? 'safety-' + error.itemId : element?.id || null, points: error.source === 'safety' ? 1 : element?.points ?? null, savedAt: null, location: null, legacy: true };
      }) };
    }
    validate(record);
    if (!record.submission && needsStopFailure(record)) return write(record);
    return { ...record, totalErrorPoints: totalPoints(record.saved) };
  }
  function write(record) {
    const updated = ensureStopFailure(validate(record));
    const next = validate({ ...updated, totalErrorPoints: totalPoints(updated.saved), result: calculateResult(updated) });
    window.sessionStorage.setItem(identity.testKey, JSON.stringify(next));
    return next;
  }
  function makeLines(record, selected, note) {
    assertActive(record);
    const captured = stamp();
    const batchId = uuid();
    return selected.map((element) => ({
      id: uuid(), testKey: identity.testKey, batchId, source: element.source || 'road', elementId: element.id,
      label: element.label, points: element.points, note, ...captured, time: elapsed(record.startedAt, captured.savedAt), reviewAdded: false,
      ...(note ? { noteAuthor: examinerName, noteSavedAt: captured.savedAt } : {})
    }));
  }
  function makeReviewLine(record, element, note) {
    assertReviewEditable(record);
    if (!record.reviewAt && record.endedAt === null) throw new Error('Errors can only be added during review.');
    const captured = stamp();
    return {
      id: uuid(), testKey: identity.testKey, batchId: uuid(), source: element.source || 'road', elementId: element.id,
      label: element.label, points: element.points, note, ...captured, time: elapsed(record.startedAt, captured.savedAt),
      postTest: record.endedAt !== null, reviewAdded: true,
      ...(note ? { noteAuthor: examinerName, noteSavedAt: captured.savedAt } : {})
    };
  }
  function updateOriginalNote(error, note) {
    if (error.note === note) return error;
    const { noteAuthor, noteSavedAt, ...rest } = error;
    return { ...rest, note, ...(note ? { noteAuthor: examinerName, noteSavedAt: Date.now() } : {}) };
  }
  function assertReviewEditable(record) {
    validate(record);
    if (record.submission || record.submissionSteps?.some((step) => step !== 'not-started')) {
      throw new Error('This test cannot be changed after submission starts.');
    }
  }
  function ensureStopFailure(record) {
    if (!needsStopFailure(record)) return record;
    const stops = fullStops(record).slice().sort((a, b) => (a.savedAt ?? Infinity) - (b.savedAt ?? Infinity));
    const second = stops[1];
    const occurredAt = second.savedAt !== null && !addedInReview(record, second)
      && (record.endedAt === null || second.savedAt <= record.endedAt) ? second.savedAt : null;
    return { ...record, events: record.events.concat({ id: uuid(), testKey: identity.testKey, type: 'automatic-failure', reason: stopFailureReason, ...stamp(), occurredAt }) };
  }
  function recordFailure(record, reasons) {
    validate(record);
    assertActive(record);
    if (!Array.isArray(reasons) || reasons.length === 0 || new Set(reasons).size !== reasons.length
      || !reasons.every((reason) => manualFailureReasons.includes(reason))) throw new Error('Select one or more valid automatic-failure reasons.');
    const event = { id: uuid(), testKey: identity.testKey, type: 'automatic-failure', reason: reasons.join(', '), reasons: reasons.slice(), ...stamp() };
    return { ...record, events: record.events.concat(event) };
  }
  function end(record) {
    assertActive(record);
    record = ensureStopFailure(validate(record));
    const captured = stamp();
    const events = record.events.concat({ id: uuid(), testKey: identity.testKey, type: 'test-ended', reason: 'Examiner ended the test', ...captured });
    const ended = { ...record, endedAt: captured.savedAt, events, totalErrorPoints: totalPoints(record.saved) };
    ended.handoff = {
      mode: 'mock', status: 'simulated', preparedAt: captured.savedAt,
      payload: {
        testId: record.testId, testKey: record.testKey, customerName: record.customerName, testType: record.testType,
        siteId: record.siteId, routeId: record.routeId, startedAt: record.startedAt, endedAt: ended.endedAt,
        errors: record.saved, safetyResults: record.safetyResults, safetyNote: record.safetyNote, events,
        totalErrorPoints: ended.totalErrorPoints,
        recordings: { simulated: true, cameraConnected: session.cameraConnected, mediaFiles: [] }
      }
    };
    return ended;
  }
  function calculateResult(record) {
    const failed = record.events.some((event) => event.type === 'automatic-failure') || fullStops(record).length >= 2;
    return {
      outcome: failed ? 'fail' : 'pending',
      reason: failed ? 'Recorded automatic failure' : 'Normal scoring rule is not configured',
      errorPoints: totalPoints(record.saved), score: null, ruleStatus: 'not-configured'
    };
  }
  function prepareReview(record) {
    validate(record);
    if (record.endedAt === null && !record.reviewAt) throw new Error('Open the road test review first.');
    const reviewEnd = record.endedAt ?? record.reviewAt;
    // Sample evaluation points are separate from examiner-recorded evidence and never add points.
    const evaluationPoints = record.evaluationPoints === undefined ? [
      { number: 1, name: 'Right turn', street: 'Demo Oak Street', status: 'scored', skipReason: '', fraction: 0.2 },
      { number: 2, name: 'Lane change', street: 'Demo Pine Avenue', status: 'skipped', skipReason: 'Road closure (simulated)', fraction: 0.5 },
      { number: 3, name: 'Controlled intersection', street: 'Demo Cedar Drive', status: 'scored', skipReason: '', fraction: 0.8 }
    ].map(({ fraction, ...point }) => ({
      ...point, id: uuid(), testKey: identity.testKey, simulated: true,
      savedAt: record.startedAt + Math.floor((reviewEnd - record.startedAt) * fraction)
    })) : record.evaluationPoints;
    return { ...record, evaluationPoints, result: calculateResult(record) };
  }
  function reviewData(record, reviewEnd = record.endedAt ?? record.reviewAt ?? Date.now()) {
    const duration = reviewEnd - record.startedAt;
    const evaluations = record.evaluationPoints || [];
    const failureTime = (event) => {
      if (event.occurredAt !== undefined) return event.occurredAt;
      if (event.savedAt <= reviewEnd) return event.savedAt;
      if (event.reason !== stopFailureReason) return null;
      const stops = record.saved.filter((error) => error.source === 'road' && error.elementId === 'full-stop' && error.savedAt !== null)
        .map((error) => error.savedAt).sort((a, b) => a - b);
      return stops.length >= 2 ? stops[1] : null;
    };
    const rows = evaluations.map((point) => ({
      ...point, kind: point.status, label: point.status === 'skipped' ? point.skipReason : point.name,
      locationLabel: point.street, note: ''
    })).concat(record.saved.map((error) => ({
      ...error, kind: 'error', label: (error.source === 'safety' ? 'Basic Safety · ' : '') + error.label,
      addedInReview: addedInReview(record, error),
      locationLabel: error.location ? error.loc + ' (simulated GPS)' : 'GPS not captured', simulated: false
    })), record.events.filter((event) => event.type === 'automatic-failure').map((event) => ({
      ...event, recordedAt: event.savedAt, savedAt: failureTime(event), kind: 'failure', label: event.reason,
      locationLabel: event.location ? event.loc + ' (simulated GPS)' : 'GPS not captured', simulated: false
    }))).sort((a, b) => (a.savedAt ?? Infinity) - (b.savedAt ?? Infinity));
    const plottable = rows.map((entry) => ({
      ...entry, plottedAt: entry.addedInReview ? (record.reviewAt ?? record.endedAt) : entry.savedAt
    })).filter((entry) => entry.plottedAt !== null && entry.plottedAt !== undefined
      && entry.plottedAt >= record.startedAt && entry.plottedAt <= reviewEnd);
    const width = Math.max(720, Math.ceil(duration / 180000) * 100);
    const groups = new Map();
    const plottedMarkers = [];
    plottable.forEach((entry) => {
      if (entry.kind !== 'error') {
        plottedMarkers.push(entry);
        return;
      }
      const key = entry.addedInReview ? 'review' : entry.batchId ? 'batch:' + entry.batchId + ':' + entry.plottedAt : 'error:' + entry.id;
      if (!groups.has(key)) {
        const group = { ...entry, groupKey: key, entries: [] };
        groups.set(key, group);
        plottedMarkers.push(group);
      }
      groups.get(key).entries.push(entry);
    });
    const lanes = { error: [], evaluation: [] };
    const markers = plottedMarkers.map((entry) => {
      const position = duration === 0 ? 0 : (entry.plottedAt - record.startedAt) / duration * 100;
      const x = position / 100 * width + (entry.addedInReview ? 48 : 0);
      return { ...entry, position, x };
    }).sort((a, b) => a.x - b.x).map((entry) => {
      const interactive = entry.kind === 'error' || entry.kind === 'failure';
      const ends = lanes[interactive ? 'error' : 'evaluation'];
      let lane = entry.addedInReview ? 1 : 0;
      while (ends[lane] !== undefined && entry.x - ends[lane] < (interactive ? 48 : 36)) lane++;
      ends[lane] = entry.x;
      return { ...entry, lane, elapsed: timelineTime((entry.plottedAt - record.startedAt) / 1000) };
    });
    const lineY = 30 + lanes.error.length * 48;
    const ticks = [{ label: '00:00', position: 0 }];
    for (let ms = 180000; ms < duration; ms += 180000) ticks.push({ label: timelineTime(ms / 1000), position: ms / duration * 100 });
    const endLabel = timelineTime(duration / 1000);
    if (ticks.length > 1 && ticks[ticks.length - 1].label === endLabel) ticks[ticks.length - 1].position = 100;
    else ticks.push({ label: endLabel, position: 100 });
    return {
      rows, markers: markers.map((entry) => ({ ...entry, top: entry.kind === 'error' || entry.kind === 'failure' ? lineY - 48 * entry.lane : lineY + (entry.lane + 1) * 32 })),
      ticks, lineY, width, height: lineY + Math.max(1, lanes.evaluation.length) * 32 + 76,
      tickTop: lineY + Math.max(1, lanes.evaluation.length) * 32 + 22,
      unplottedCount: rows.length - plottable.length,
      scored: evaluations.filter((point) => point.status === 'scored').length,
      skipped: evaluations.filter((point) => point.status === 'skipped').length
    };
  }
  function submit(record) {
    validate(record);
    if (record.submission) throw new Error('The test has already been submitted.');
    if (record.endedAt === null) {
      if (!record.reviewAt) throw new Error('Open the road test review before submitting it.');
      record = end(record);
    }
    const outcome = calculateResult(record).outcome === 'fail' ? 'fail' : 'pass';
    const payload = { ...record.handoff.payload, errors: record.saved, events: record.events, annotations: record.annotations || [], totalErrorPoints: totalPoints(record.saved) };
    return write({ ...record, submission: { mode: 'mock', status: 'saved-locally', submittedAt: Date.now(), payload, outcome } });
  }
  function discard() {
    session.clear();
    window.sessionStorage.removeItem(identity.testKey);
    if (session.instanceKey && window.sessionStorage.getItem(session.instanceKey)) {
      session.clearPreExam();
      window.sessionStorage.removeItem(session.statusKey);
      window.sessionStorage.removeItem(session.instanceKey);
    }
  }
  window.DTIRoadTest = {
    rubric, elements, safetyLabels, identity, examinerName, manualFailureReasons, stopFailureReason,
    create, read, write, validate, addNote, makeLines, makeReviewLine, updateOriginalNote, assertReviewEditable, recordFailure, end, assertActive, isEarlyTermination, elapsed, timelineTime,
    calculateResult, prepareReview, reviewData, submit, discard,
    formatDate: (timestamp) => timestamp === null ? 'Not captured' : new Date(timestamp).toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' }),
    formatTime: (timestamp) => timestamp === null ? 'Not captured' : new Date(timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
  };
})();
