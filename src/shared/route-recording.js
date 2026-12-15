(() => {
  const demoPath = [
    { latitude: 33.5000, longitude: -112.1600, direction: 'Start on Demo Avenue' },
    { latitude: 33.5020, longitude: -112.1600, direction: 'Continue on Demo Avenue' },
    { latitude: 33.5020, longitude: -112.1570, direction: 'Turn right onto Sample Road' },
    { latitude: 33.5040, longitude: -112.1570, direction: 'Turn left onto Example Lane' },
    { latitude: 33.5040, longitude: -112.1540, direction: 'Turn right onto Practice Street' },
    { latitude: 33.5010, longitude: -112.1540, direction: 'Turn right onto Training Drive' }
  ];
  const params = new URLSearchParams(window.location.search);
  const session = window.DTIRouteSession;
  const routeName = (params.get('routeName') || '').trim();
  const testTypes = (params.get('routeTestTypes') || '').trim();
  const validRoute = !!routeName && !!testTypes;
  const keyFor = (name) => 'dtiRouteRecording:' + JSON.stringify([session.context.siteId, name]);
  const pointValid = (point) => point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 &&
    Number.isFinite(point.at) && typeof point.direction === 'string' && point.simulated === true;
  function loadFor(name, types) {
    if (!name || !types) throw new Error('Route details are missing');
    const raw = window.sessionStorage.getItem(keyFor(name));
    if (raw === null) return null;
    const record = JSON.parse(raw);
    // Older demo recordings may contain multiple test types.
    if (!record || record.routeName !== name || record.siteId !== session.context.siteId ||
      typeof record.testTypes !== 'string' ||
      (record.testTypes !== types && !(types.indexOf(',') === -1 && record.testTypes.split(',').map((type) => type.trim()).includes(types))) ||
      !['recording', 'complete'].includes(record.status) ||
      !Array.isArray(record.points) || !record.points.length || record.points.length > demoPath.length ||
      !record.points.every(pointValid) || !Number.isFinite(record.startedAt) ||
      (record.status === 'complete' ? !Number.isFinite(record.endedAt) || typeof record.signalLostAtEnd !== 'boolean' : record.endedAt !== null)) {
      throw new Error('Invalid saved route recording');
    }
    return record;
  }
  function load() {
    return loadFor(routeName, testTypes);
  }
  function save(record) {
    window.sessionStorage.setItem(keyFor(routeName), JSON.stringify(record));
    return record;
  }
  function discard() {
    if (!validRoute) throw new Error('Route details are missing');
    const routesKey = 'dtiCreatedRoutes:' + session.context.siteId;
    const raw = window.sessionStorage.getItem(routesKey);
    if (raw !== null) {
      const routes = JSON.parse(raw);
      if (!Array.isArray(routes) || routes.some((route) => !route || typeof route.name !== 'string')) {
        throw new Error('Invalid saved routes');
      }
      const route = routes.find((entry) => entry.name === routeName);
      if (route && route.recorded === true) {
        route.recorded = false;
        window.sessionStorage.setItem(routesKey, JSON.stringify(routes));
      }
    }
    window.sessionStorage.removeItem(keyFor(routeName));
  }
  const capturedPoint = (index) => ({ ...demoPath[index], at: Date.now(), simulated: true });
  function start() {
    if (!validRoute) throw new Error('Route details are missing');
    return { routeName, siteId: session.context.siteId, testTypes, status: 'recording', startedAt: Date.now(), endedAt: null, points: [capturedPoint(0)] };
  }
  function next(record) {
    if (record.status !== 'recording') throw new Error('Recording is not active');
    if (record.points.length >= demoPath.length) return record;
    return { ...record, points: record.points.concat(capturedPoint(record.points.length)) };
  }
  function finish(record, gpsAvailable) {
    if (record.status !== 'recording') throw new Error('Recording is not active');
    return { ...record, status: 'complete', endedAt: Date.now(), signalLostAtEnd: !gpsAvailable };
  }
  function distanceMiles(points) {
    const radians = (degrees) => degrees * Math.PI / 180;
    return points.slice(1).reduce((total, point, index) => {
      const previous = points[index];
      const lat = radians(point.latitude - previous.latitude);
      const lon = radians(point.longitude - previous.longitude);
      const a = Math.sin(lat / 2) ** 2 + Math.cos(radians(previous.latitude)) * Math.cos(radians(point.latitude)) * Math.sin(lon / 2) ** 2;
      return total + 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }, 0);
  }
  const plot = (point) => ({
    x: Math.round(100 + (point.longitude + 112.1600) * 100000),
    y: Math.round(440 - (point.latitude - 33.5000) * 85000)
  });
  const coordinates = (point) => point.latitude.toFixed(4) + ', ' + point.longitude.toFixed(4);
  window.DTIRouteRecording = {
    routeName, testTypes, validRoute, load, loadFor, save, discard, start, next, finish, distanceMiles, plot, coordinates,
    initialPoint: demoPath[0], maxPoints: demoPath.length
  };
})();
