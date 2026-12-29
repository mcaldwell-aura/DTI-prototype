(() => {
  const params = new URLSearchParams(window.location.search);
  // Testers open motorcycle screens directly, so supply whatever the earlier steps would have.
  const screenName = (window.location.pathname || '').split('/').pop();
  const directMotorcycle = /^0\d-motorcycle-[\w-]+\.html$/.test(screenName) || (params.get('testType') === 'mc' &&
    ['04-verify-customer.html', '04-customer-acknowledgement.html', '04-session-information.html'].includes(screenName));
  if (directMotorcycle) {
    const original = params.toString();
    params.set('testType', 'mc');
    if (!params.get('testId')) {
      params.set('testId', 'DEMO-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    }
    if (!params.get('firstName') && !params.get('lastName')) {
      const customer = {
        firstName: 'Jordan', middleName: 'Avery', lastName: 'Reyes', dlId: 'D12345678',
        permitNumber: 'LP-7021846', permitStatus: 'Valid'
      };
      for (const [key, value] of Object.entries(customer)) params.set(key, value);
    }
    if (!params.get('dob')) params.set('dob', '03/14/2007');
    if (params.toString() !== original) window.history.replaceState(null, '', '?' + params);
  }
  const siteIds = new Map([
    ['Chandler', 'chandler'], ['Glendale', 'glendale'], ['Mesa', 'mesa'],
    ['Phoenix', 'west-phoenix'], ['West Phoenix MVD', 'west-phoenix'],
    ['Scottsdale', 'scottsdale'], ['Tucson', 'tucson']
  ]);
  const siteFor = (query) => {
    const site = query.get('siteId') || query.get('location') || 'west-phoenix';
    return siteIds.get(site) || site;
  };
  const siteId = siteFor(params);
  const context = {
    testType: params.get('testType') || 'nc',
    siteId,
    siteName: params.get('location') || (siteId === 'west-phoenix' ? 'West Phoenix MVD' : siteId)
  };
  const routes = [
    { id: 'west-loop-a', name: 'West Loop A', minutes: 22, miles: 5.4, testType: 'nc', siteId: 'west-phoenix', enabled: true, variant: 'a' },
    { id: 'west-loop-b', name: 'West Loop B', minutes: 18, miles: 4.2, testType: 'nc', siteId: 'west-phoenix', enabled: true, variant: 'b' },
    { id: 'neighborhood-c', name: 'Neighborhood C', minutes: 15, miles: 3.1, testType: 'nc', siteId: 'west-phoenix', enabled: true, variant: 'c' },
    { id: 'inactive-loop', name: 'Inactive Loop', minutes: 20, miles: 4.8, testType: 'nc', siteId: 'west-phoenix', enabled: false, variant: 'a' },
    { id: 'east-loop', name: 'East Demo Loop', minutes: 19, miles: 4.6, testType: 'nc', siteId: 'east-demo', enabled: true, variant: 'b' },
    { id: 'commercial-loop', name: 'Commercial Practice Loop', minutes: 30, miles: 8.2, testType: 'commercial', siteId: 'west-phoenix', enabled: true, variant: 'a' }
  ];
  for (const siteId of ['chandler', 'glendale', 'mesa', 'scottsdale', 'tucson']) {
    routes.push(
      { id: siteId + '-sample-primary', name: 'Sample primary route', minutes: 22, miles: 5.4, testType: 'nc', siteId, enabled: true, variant: 'a' },
      { id: siteId + '-sample-alternate', name: 'Sample alternate route', minutes: 18, miles: 4.2, testType: 'nc', siteId, enabled: true, variant: 'b' }
    );
  }
  const eligibleRoutes = routes.filter((route) => route.enabled && route.testType === context.testType && route.siteId === context.siteId)
    .map((route) => ({ ...route, endLocation: { latitude: 33.4884, longitude: -112.1494, simulated: true } }));
  const scopeFor = (query) => {
    return JSON.stringify([
      query.get('testId') || 'DTI-1042',
      query.get('customerId') || query.get('dlId') || [query.get('firstName'), query.get('middleName'), query.get('lastName'), query.get('dob')],
      query.get('testType') || 'nc', siteFor(query), query.get('appointmentDate')
    ]);
  };
  const testScope = scopeFor(params);
  const storageKey = 'dtiTestRoute:' + testScope;
  const checksKey = 'dtiPreTestChecks:' + testScope;
  const fieldsKey = (screen) => 'dtiPreExamFields:' + testScope + ':' + screen;
  const validateChecks = (checks) => {
    if (checks === null) return null;
    if (!checks || typeof checks !== 'object' || Array.isArray(checks)
      || ['registration', 'insurance'].some((key) => checks[key] !== undefined && typeof checks[key] !== 'boolean')
      || (checks.status !== undefined && (!checks.status || typeof checks.status !== 'object' || Array.isArray(checks.status)
        || Object.values(checks.status).some((value) => value !== null && !['pass', 'fail', 'na'].includes(value))))) {
      throw new Error('Invalid saved pre-test checks.');
    }
    return checks;
  };
  window.DTIRouteSession = {
    context,
    eligibleRoutes,
    scopeFor, siteFor,
    instanceKey: params.has('testId') ? 'dtiTestInstance:' + params.get('testId') : null,
    statusKey: 'dtiTestStatus:' + testScope,
    checksKey, fieldsKey, validateChecks,
    loadChecks: () => {
      const raw = window.sessionStorage.getItem(checksKey);
      return validateChecks(raw === null ? null : JSON.parse(raw));
    },
    clearPreExam: () => [checksKey, fieldsKey('Customer Information'), fieldsKey('Acknowledge'), fieldsKey('Camera Verification')].forEach((key) => window.sessionStorage.removeItem(key)),
    roadTestStorageKey: 'dtiRoadTest:' + testScope,
    clear: () => window.sessionStorage.removeItem(storageKey),
    cameraConnected: params.get('cameraConnected') !== 'false',
    url: (screen) => screen + window.location.search,
    siteUrl: (screen) => {
      const siteParams = new URLSearchParams();
      for (const key of ['siteId', 'location']) if (params.has(key)) siteParams.set(key, params.get(key));
      const query = siteParams.toString();
      return screen + (query ? (screen.includes('?') ? '&' : '?') + query : '');
    },
    load: () => {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw === null) return null;
      const record = JSON.parse(raw);
      if (!record || (record.routeId !== null && typeof record.routeId !== 'string')) throw new Error('Invalid saved route selection');
      return record;
    },
    save: (routeId) => {
      if (routeId !== null && !eligibleRoutes.some((route) => route.id === routeId)) throw new Error('Selected route is not eligible');
      window.sessionStorage.setItem(storageKey, JSON.stringify({ routeId, testType: context.testType, siteId: context.siteId }));
    }
  };
  const demoStart = params.get('demoStart');
  const demoKey = 'dtiDemoEntry:' + testScope;
  if (params.get('testId')?.startsWith('DEMO-') && demoStart) {
    try {
      if (window.sessionStorage.getItem(demoKey) === null) {
        if (['camera', 'road', 'review'].includes(demoStart)) {
          if (!eligibleRoutes.length) throw new Error('No eligible route for demo entry');
          window.DTIRouteSession.save(eligibleRoutes[0].id);
        }
        if (['acknowledgement', 'session', 'checks', 'route', 'camera', 'road', 'review'].includes(demoStart)) {
          window.sessionStorage.setItem(fieldsKey('Customer Information'), JSON.stringify({ customerInformationVerified: true, photoCaptured: true }));
        }
        if (context.testType === 'mc' && ['checks', 'skill'].includes(demoStart)) {
          window.sessionStorage.setItem(fieldsKey('Acknowledge'), JSON.stringify({ statementVersion: 2, helmetDecision: 'wear' }));
        }
        if (demoStart === 'paused') {
          const now = Date.now();
          window.sessionStorage.setItem(window.DTIRouteSession.instanceKey, JSON.stringify({
            testId: params.get('testId'), testType: context.testType, customerId: params.get('customerId'),
            status: 'Paused', createdAt: now, pausedAt: now, pauseScreen: 'Customer Information',
            verificationQuery: params.toString()
          }));
        } else if (window.sessionStorage.getItem(window.DTIRouteSession.instanceKey) === null) {
          window.sessionStorage.setItem(window.DTIRouteSession.instanceKey, JSON.stringify({
            testId: params.get('testId'), testType: context.testType, customerId: params.get('customerId'),
            status: 'New', createdAt: Date.now(), verificationQuery: params.toString()
          }));
        }
        window.sessionStorage.setItem(demoKey, 'initialized');
      }
    } catch (error) {
      if (typeof document === 'undefined') throw error;
      document.addEventListener('DOMContentLoaded', () => {
        const message = document.createElement('div');
        message.setAttribute('role', 'alert');
        message.style.cssText = 'position:fixed;z-index:1000;top:0;left:0;right:0;padding:16px;background:#a40000;color:white;font:16px sans-serif';
        message.textContent = 'Unable to prepare demo data. Check browser storage and reopen the screen from the index.';
        document.body.appendChild(message);
      });
    }
  }
  if (directMotorcycle) {
    try {
      const { instanceKey } = window.DTIRouteSession;
      if (window.sessionStorage.getItem(instanceKey) === null) {
        window.sessionStorage.setItem(instanceKey, JSON.stringify({
          testId: params.get('testId'), testType: 'mc', customerId: params.get('customerId'),
          status: 'New', createdAt: Date.now(), verificationQuery: params.toString()
        }));
      }
      if (screenName === '05-motorcycle-pre-test-checks.html') {
        const saved = JSON.parse(window.sessionStorage.getItem(fieldsKey('Acknowledge')) || 'null');
        if (!['wear', 'not-wear'].includes(saved?.helmetDecision)) {
          window.sessionStorage.setItem(fieldsKey('Acknowledge'),
            JSON.stringify({ ...(saved || { statementVersion: 2 }), helmetDecision: 'wear' }));
        }
      }
    } catch (error) {
      // Each screen reports its own storage and saved-data errors.
    }
  }
})();
