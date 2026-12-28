(() => {
  const params = new URLSearchParams(window.location.search);
  let connection = { status: 'Checking', time: null };
  let request = null;
  let sequence = 0;
  let dialog = null;
  let dialogOpener = null;
  const connected = () => navigator.onLine && ['Good', 'Fair'].includes(connection.status);
  window.DTIConnection = { connected };

  const first = (params.get('firstName') || '').trim();
  const middle = (params.get('middleName') || '').trim();
  const last = (params.get('lastName') || '').trim();
  const suffix = (params.get('suffix') || '').trim();
  const name = first || last
    ? [first, middle ? middle.charAt(0).toUpperCase() + '.' : '', last, suffix].filter(Boolean).join(' ')
    : 'Jordan A. Reyes';
  const testType = params.get('testType') || 'nc';
  const testTypeLabel = { nc: 'Non-commercial road test', mc: 'Motorcycle test', commercial: 'Commercial road test' }[testType] || testType;
  const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const heart = '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35 10.55 20C5.4 15.36 2 12.28 2 8.5A5.5 5.5 0 0 1 7.5 3c1.74 0 3.41.81 4.5 2.09A5.98 5.98 0 0 1 16.5 3 5.5 5.5 0 0 1 22 8.5c0 3.78-3.4 6.86-8.55 11.51z"></path></svg>';
  const rendered = new WeakMap();

  function render() {
    document.querySelectorAll('[data-test-header]').forEach((el) => {
      if (el.closest('x-dc')) return;
      const { testType: type = testTypeLabel, variant = 'default', routeName, startTime, result } = el.dataset;
      const savedName = el.dataset.customer || name;
      const customer = suffix && !savedName.endsWith(' ' + suffix) ? savedName + ' ' + suffix : savedName;
      const key = JSON.stringify([customer, type, variant, routeName, startTime, result, connection.status]);
      if (rendered.get(el) === key && el.firstChild) return;
      const restoreFocus = el.contains(document.activeElement) && document.activeElement.classList.contains('test-header-status');
      rendered.set(el, key);
      const badge = result && ['Pass', 'Fail', 'Canceled'].includes(result)
        ? '<span class="test-header-result ' + (result === 'Pass' ? 'is-pass' : 'is-fail') + '">' + result + '</span>' : '';
      el.innerHTML =
        '<header class="test-header' + (variant === 'live' ? ' is-live' : '') + '">' +
          '<div class="test-header-customer' + (result !== undefined ? ' has-result' : '') + '"><div class="test-header-name-row"><div class="test-header-name">' + escape(customer) + '</div>' + badge + '</div><div class="test-header-type">' + escape(type) + '</div></div>' +
          (result !== undefined ? '' : '<div class="test-header-field">' + (routeName !== undefined ? '<span>Route</span><strong>' + escape(routeName) + '</strong>' : '') + '</div>') +
          '<div class="test-header-field">' + (result === undefined && startTime !== undefined ? '<span>Start time</span><strong>' + escape(startTime) + '</strong>' : '') + '</div>' +
          '<div class="test-header-warning" aria-live="polite">' + (connection.status === 'Poor' ? 'Tablet not connected. Test data will save locally until connection is established.' : '') + '</div>' +
          '<button type="button" class="test-header-status is-' + connection.status.toLowerCase() + '" aria-label="Connection status: ' + connection.status + '. Open connection information" aria-haspopup="dialog">' + heart + '</button>' +
        '</header>';
      if (restoreFocus) el.querySelector('.test-header-status').focus();
    });
  }

  function renderDetails() {
    if (!dialog) return;
    const time = connection.time ? connection.time.toLocaleString('en-US', {
      month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
    }) : 'Checking...';
    dialog.querySelector('tbody').innerHTML =
      '<tr><td class="connection-indicator is-' + connection.status.toLowerCase() + '">' + heart + '<span class="connection-sr-only">' + connection.status + '</span></td>' +
      '<td>Connection Status: ' + connection.status + '</td><td>' + escape(window.location.hostname || 'Local file (no server)') + '</td><td>' + time + '</td></tr>';
  }

  function setConnection(status) {
    connection = { status, time: new Date() };
    render();
    renderDetails();
    window.dispatchEvent(new Event('dti-connection-change'));
  }

  async function checkConnection() {
    if (request) return;
    if (!navigator.onLine || !/^https?:$/.test(window.location.protocol)) {
      setConnection('Poor');
      return;
    }
    const current = ++sequence;
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    const started = performance.now();
    let status = 'Poor';
    try {
      const response = await fetch(new URL('shared/test-header.js', window.location.href), { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Connection check returned HTTP ' + response.status);
      status = performance.now() - started < 1000 ? 'Good' : 'Fair';
    } catch (error) {
      status = 'Poor';
    } finally {
      window.clearTimeout(timeout);
      if (request === controller) request = null;
    }
    if (current === sequence) setConnection(status);
  }

  function openDetails(opener) {
    dialogOpener = opener.closest('[data-test-header]');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'connection-dialog';
      dialog.setAttribute('aria-labelledby', 'connection-dialog-title');
      dialog.innerHTML = '<h2 id="connection-dialog-title">Connection Information</h2>' +
        '<table><thead><tr><th scope="col"><span class="connection-sr-only">Indicator</span></th><th scope="col">Status</th><th scope="col">Server</th><th scope="col">Time</th></tr></thead><tbody></tbody></table>' +
        '<div class="connection-dialog-actions"><button type="button">Close</button></div>';
      dialog.querySelector('button').addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => dialogOpener?.querySelector('.test-header-status')?.focus());
      document.body.appendChild(dialog);
    }
    renderDetails();
    dialog.showModal();
  }

  function sizeTouchTarget() {
    const scale = Math.max(0.01, Math.min((window.innerWidth - 32) / 1280, (window.innerHeight - 32) / 800));
    document.documentElement.style.setProperty('--test-header-touch-size', Math.max(44, Math.ceil(44 / scale)) + 'px');
  }

  function init() {
    new MutationObserver(render).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-customer', 'data-test-type', 'data-variant', 'data-route-name', 'data-start-time', 'data-result'] });
    document.addEventListener('click', (event) => {
      const opener = event.target.closest('.test-header-status');
      if (opener) openDetails(opener);
    });
    window.addEventListener('resize', sizeTouchTarget);
    window.addEventListener('online', checkConnection);
    window.addEventListener('offline', () => {
      sequence++;
      if (request) request.abort();
      request = null;
      setConnection('Poor');
    });
    sizeTouchTarget();
    render();
    checkConnection();
    window.setInterval(checkConnection, 30000);
  }
  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
})();
