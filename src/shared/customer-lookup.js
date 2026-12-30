(() => {
  const scenarios = ['eligible', 'new', 'in-progress', 'paused', 'failed-today', 'passed-today', 'failed-earlier', 'no-record', 'connection-error', 'creation-error'];
  const instancePrefix = 'dtiTestInstance:';
  const customerImage = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#e5e7eb"/><circle cx="60" cy="43" r="20" fill="#475569"/><path d="M25 105a35 35 0 0 1 70 0" fill="#475569"/></svg>');
  const customers = [
    { customerId: 'DTI-C-20481', firstName: 'Jordan', middleName: 'Avery', lastName: 'Reyes', suffix: '', dob: '03/14/2007', dlId: 'D12345678', permitNumber: 'LP-7021846', permitStatus: 'Valid', demoSsn: '900001234' },
    { customerId: 'DTI-C-20482', firstName: 'Jordan', middleName: 'Morgan', lastName: 'Reyes', suffix: 'Jr.', dob: '03/14/2007', dlId: 'D87654321', permitNumber: 'LP-7029130',     permitStatus: 'Valid', demoSsn: '900005678' },
        // Under 18, to demonstrate the motorcycle helmet requirement.
        { customerId: 'DTI-C-20483', firstName: 'Taylor', middleName: 'Quinn', lastName: 'Sample', suffix: '', dob: '05/20/2010', dlId: 'D00000016', permitNumber: 'LP-0000016', permitStatus: 'Valid', demoSsn: '900000016' }
  ];
  const dateKey = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  function validDob(value, today = new Date()) {
    const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
    if (!parts || parts[3] === '0000') return false;
    const iso = `${parts[3]}-${parts[1]}-${parts[2]}`;
    const date = new Date(iso + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso && iso <= dateKey(today);
  }
  function blockers(customerId, testType, tests, today = new Date()) {
    const matching = tests.filter((test) => test.customerId === customerId && test.testType === testType);
    const messages = [];
    if (matching.some((test) => ['New', 'In Progress'].includes(test.status))) {
      const label = testType === 'nc' ? 'Non-commercial road test' : testType;
      messages.push({ kind: 'existing', text: 'A ' + label + ' already exists for this customer.' });
    }
    if (matching.some((test) => ['Fail', 'Pass'].includes(test.status) && test.completedDate === dateKey(today))) {
      messages.push({ kind: 'completed', text: 'Customer has completed this test today and cannot retake.' });
    }
    return messages;
  }
  const pausedTest = (customerId, testType, tests) => tests.find((test) => test.customerId === customerId && test.testType === testType && test.status === 'Paused') || null;
  const statusKey = (verificationQuery) => 'dtiTestStatus:' + window.DTIRouteSession.scopeFor(new URLSearchParams(verificationQuery));
  function savedTests(customerId, testType) {
    const storage = window.sessionStorage;
    const tests = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(instancePrefix)) continue;
      const record = JSON.parse(storage.getItem(key));
      if (customerId !== undefined && (record?.customerId !== customerId || record.testType !== testType)) continue;
      const update = record.verificationQuery && JSON.parse(storage.getItem(statusKey(record.verificationQuery)));
      tests.push({ ...record, ...update });
    }
    return tests;
  }
  const pad = (value) => String(value).padStart(2, '0');
  function formatTime(time, withSeconds = false) {
    const date = new Date(time);
    const hours = date.getHours();
    return pad(hours % 12 || 12) + ':' + pad(date.getMinutes()) +
      (withSeconds ? ':' + pad(date.getSeconds()) : '') + ' ' + (hours >= 12 ? 'PM' : 'AM');
  }
  function formatTimestamp(time) {
    const date = new Date(time);
    return pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + '/' + date.getFullYear() + ' ' + formatTime(time, true);
  }
  function listPaused(siteId, today = new Date()) {
    return savedTests().filter((test) => {
      if (test.status !== 'Paused') return false;
      if (!test.verificationQuery) throw new Error('Paused test has no verification context.');
      const query = new URLSearchParams(test.verificationQuery);
      if (window.DTIRouteSession.siteFor(query) !== siteId) return false;
      if (!Number.isFinite(test.createdAt) || !Number.isFinite(test.pausedAt)) throw new Error('Paused test has invalid timestamps.');
      return dateKey(new Date(test.createdAt)) === dateKey(today) && dateKey(new Date(test.pausedAt)) === dateKey(today);
    }).map((test) => {
      const query = new URLSearchParams(test.verificationQuery);
      const customer = [query.get('firstName'), query.get('middleName'), query.get('lastName'), query.get('suffix')].filter(Boolean).join(' ');
      if (!customer || !test.testId || !test.testType) throw new Error('Paused test has incomplete details.');
      return {
        ...test, customer,
        testLabel: { nc: 'Non-commercial road test', mc: 'Motorcycle test', commercial: 'Commercial road test' }[test.testType] || test.testType,
        startedTime: formatTime(test.createdAt), pausedTime: formatTime(test.pausedAt)
      };
    });
  }
  function create(customer, testType, query, scenario) {
    if (scenario === 'creation-error') throw new Error('Simulated test creation failure.');
    const id = 'DTI-' + window.crypto.randomUUID();
    const verification = new URLSearchParams(query);
    verification.set('testId', id);
    const verificationQuery = verification.toString();
    const record = { testId: id, testType, customerId: customer.customerId, status: 'New', createdAt: Date.now(), verificationQuery };
    window.sessionStorage.setItem(instancePrefix + id, JSON.stringify(record));
    return verificationQuery;
  }
  function resume(test, resumedTimestamp, verificationQuery) {
    const update = { status: 'In Progress', resumedTimestamp };
    const statusKeyForQuery = statusKey(new URLSearchParams(verificationQuery));
    const existingStatus = JSON.parse(window.sessionStorage.getItem(statusKeyForQuery) || 'null');
    const previousKey = test.verificationQuery ? statusKey(test.verificationQuery) : null;
    const previousStatus = previousKey && previousKey !== statusKeyForQuery
      ? JSON.parse(window.sessionStorage.getItem(previousKey) || 'null') : null;
    const instanceKey = instancePrefix + test.testId;
    const savedInstance = JSON.parse(window.sessionStorage.getItem(instanceKey) || 'null');
    window.sessionStorage.setItem(instanceKey, JSON.stringify({ ...(savedInstance || test), createdAt: savedInstance?.createdAt ?? test.createdAt ?? test.startedAt, ...update, verificationQuery }));
    if (previousKey && previousKey !== statusKeyForQuery) {
      window.sessionStorage.setItem(previousKey, JSON.stringify({ ...(previousStatus || {}), ...update }));
    }
    window.sessionStorage.setItem(statusKeyForQuery, JSON.stringify({ ...(existingStatus || {}), ...update }));
  }
  function search({ method, identifier, dob, testType, scenario }, today = new Date()) {
    if (!scenarios.includes(scenario) || !['dl', 'ssn'].includes(method)) throw new Error('Invalid demo lookup request.');
    if (scenario === 'connection-error') throw new Error('Simulated MAX connection error.');
    const found = scenario === 'no-record' ? null : customers.find((customer) =>
      (method === 'dl' ? customer.dlId === identifier.trim().toUpperCase() : customer.demoSsn === identifier.trim())
      && customer.dob === dob.trim());
    if (!found) return { customer: null, tests: [] };
    const { demoSsn, ...customer } = found;
    const status = { new: 'New', 'in-progress': 'In Progress', paused: 'Paused', 'failed-today': 'Fail', 'passed-today': 'Pass', 'failed-earlier': 'Fail' }[scenario];
    const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    const tests = status ? [{
      testId: 'DTI-' + (status === 'Paused' ? '0987' : '0986') + ['', '-B', '-C'][customers.indexOf(found)], customerId: customer.customerId, testType, status, siteId: 'other-demo-site',
      startedAt: status === 'Paused' ? new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9, 12, 30).getTime() : null,
      completedDate: ['Fail', 'Pass'].includes(status) ? dateKey(scenario === 'failed-earlier' ? yesterday : today) : null
    }] : [];
    const saved = scenario === 'paused'
      ? savedTests(customer.customerId, testType).filter((test) => test.status === 'Paused')
      : [];
    return { customer: { ...customer, customerImage }, tests: [...saved, ...tests.filter((test) => !saved.some((record) => record.testId === test.testId))] };
  }
  window.DTICustomerLookup = { search, blockers, pausedTest, validDob, create, resume, listPaused, formatTime, formatTimestamp };
})();
