(() => {
  const params = new URLSearchParams(window.location.search);
  const connected = () => navigator.onLine;
  window.DTIConnection = { connected };

  const first = (params.get('firstName') || '').trim();
  const middle = (params.get('middleName') || '').trim();
  const last = (params.get('lastName') || '').trim();
  const suffix = (params.get('suffix') || '').trim();
  const name = first || last
    ? [first, middle ? middle.charAt(0).toUpperCase() + '.' : '', last, suffix].filter(Boolean).join(' ')
    : 'Jordan A. Reyes';
  const testType = params.get('testType') || 'nc';
  const testTypeLabel = { nc: 'Non-commercial road test', commercial: 'Commercial road test' }[testType] || testType;
  const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const signalIcon = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="15" width="3.5" height="6" rx="1"></rect><rect x="8.5" y="11" width="3.5" height="10" rx="1"></rect><rect x="14" y="7" width="3.5" height="14" rx="1"></rect><rect x="19.5" y="3" width="3.5" height="18" rx="1"></rect></svg>';
  const rendered = new WeakMap();

  function render() {
    const online = connected();
    document.querySelectorAll('[data-test-header]').forEach((el) => {
      if (el.closest('x-dc')) return;
      const { testType: type = testTypeLabel, variant = 'default', routeName, startTime, result } = el.dataset;
      const savedName = el.dataset.customer || name;
      const customer = suffix && !savedName.endsWith(' ' + suffix) ? savedName + ' ' + suffix : savedName;
      const key = JSON.stringify([customer, type, variant, routeName, startTime, result, online]);
      if (rendered.get(el) === key && el.firstChild) return;
      rendered.set(el, key);
      const badge = result && ['Pass', 'Fail', 'Canceled'].includes(result)
        ? '<span class="test-header-result ' + (result === 'Pass' ? 'is-pass' : 'is-fail') + '">' + result + '</span>' : '';
      el.innerHTML =
        '<header class="test-header' + (variant === 'live' ? ' is-live' : '') + '">' +
          '<div class="test-header-customer' + (result !== undefined ? ' has-result' : '') + '"><div class="test-header-name-row"><div class="test-header-name">' + escape(customer) + '</div>' + badge + '</div><div class="test-header-type">' + escape(type) + '</div></div>' +
          (result !== undefined ? '' : '<div class="test-header-field">' + (routeName !== undefined ? '<span>Route</span><strong>' + escape(routeName) + '</strong>' : '') + '</div>') +
          '<div class="test-header-field">' + (startTime !== undefined ? '<span>Start time</span><strong>' + escape(startTime) + '</strong>' : '') + '</div>' +
          '<div class="test-header-warning" aria-live="polite">' + (online ? '' : 'Tablet not connected. Test data will save locally until connection is established.') + '</div>' +
          '<div class="test-header-status ' + (online ? 'is-connected' : 'is-offline') + '" role="status">' + signalIcon + (online ? 'Connected' : 'Not connected') + '</div>' +
        '</header>';
    });
  }

  function init() {
    new MutationObserver(render).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-customer', 'data-test-type', 'data-variant', 'data-route-name', 'data-start-time', 'data-result'] });
    window.addEventListener('online', render);
    window.addEventListener('offline', render);
    render();
  }
  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
})();
