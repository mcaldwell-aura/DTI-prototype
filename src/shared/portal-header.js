(function () {
  class PortalHeader extends HTMLElement {
    connectedCallback() {
      this.innerHTML = `
        <header class="portal-header">
          <a class="brand-home" href="10-dashboard.html" aria-label="Portal dashboard">
            <img class="brand-logo" src="../shared/images/adot-logo-light.png" alt="ADOT">
          </a>
          <nav class="portal-navigation" aria-label="Portal navigation">
            <a href="10-dashboard.html?view=tabs"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect></svg>Dashboard V1</a>
            <a href="10-dashboard.html?view=tiles"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect></svg>Dashboard V2</a>
            <a href="12-users.html"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="10" cy="7" r="4"></circle><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"></path></svg>Users</a>
            <details class="portal-menu">
              <summary><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12"></path><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"></path></svg>Configuration</summary>
              <div class="portal-menu-items">
                <a href="13-routes.html">Routes</a>
                <button type="button" disabled title="Not available in this prototype">Locations</button>
              </div>
            </details>
          </nav>
          <div class="portal-account">
            <label for="portal-business-unit">Business unit</label>
            <select id="portal-business-unit"><option>All · Global admin</option></select>
            <span class="portal-avatar" aria-hidden="true">MA</span>
            <span>M. Alvarez</span>
          </div>
        </header>`;

      const current = location.pathname.split('/').pop();
      const view = new URLSearchParams(location.search).get('view');
      const active = current === '20-route-setup.html' ? '13-routes.html'
        : current === '10-dashboard.html' && (view === 'tabs' || view === 'tiles')
          ? '10-dashboard.html?view=' + view : current;
      const link = this.querySelector(`.portal-navigation a[href="${active}"]`);
      if (link) {
        link.setAttribute('aria-current', 'page');
        const menu = link.closest('.portal-menu');
        if (menu) menu.classList.add('is-current');
      }
    }
  }
  customElements.define('portal-header', PortalHeader);
}());
