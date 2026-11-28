/* UI audit report — theme toggle and finding filters.
 *
 * No dependencies, no build step. The report must work from a file:// URL in
 * any browser, so nothing here may assume a server.
 */
(function () {
  'use strict';

  var root = document.documentElement;
  var STORE_KEY = 'ui-audit-theme';

  /* ---- theme ---------------------------------------------------------- */

  function readStoredTheme() {
    try {
      return window.localStorage.getItem(STORE_KEY);
    } catch (err) {
      return null;
    }
  }

  function storeTheme(value) {
    try {
      window.localStorage.setItem(STORE_KEY, value);
    } catch (err) {
      /* private mode, file:// restrictions — the toggle still works for this session */
    }
  }

  var toggle = document.getElementById('theme-toggle');
  var toggleLabel = document.getElementById('theme-toggle-label');

  function activeTheme() {
    var stamped = root.getAttribute('data-theme');
    if (stamped) return stamped;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function paintToggle() {
    if (!toggle) return;
    var dark = activeTheme() === 'dark';
    toggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    toggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    if (toggleLabel) toggleLabel.textContent = dark ? 'Dark' : 'Light';
  }

  if (toggle) {
    toggle.addEventListener('click', function () {
      var next = activeTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      storeTheme(next);
      paintToggle();
    });
  }

  var stored = readStoredTheme();
  if (stored === 'light' || stored === 'dark') root.setAttribute('data-theme', stored);
  paintToggle();

  /* ---- filters -------------------------------------------------------- */

  var rows = Array.prototype.slice.call(document.querySelectorAll('.finding'));
  var countEl = document.getElementById('filter-count');
  var emptyEl = document.getElementById('filter-empty');

  function value(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim().toLowerCase() : '';
  }

  function matches(row, q, sev, kind, finder, theme, vp) {
    if (sev && row.dataset.severity !== sev) return false;
    if (kind && row.dataset.kind !== kind) return false;
    if (finder && row.dataset.finder !== finder) return false;
    if (theme && row.dataset.theme !== theme) return false;
    if (vp && row.dataset.viewport !== vp) return false;
    if (q) {
      var haystack = (row.dataset.text || row.textContent || '').toLowerCase();
      if (haystack.indexOf(q) === -1) return false;
    }
    return true;
  }

  function apply() {
    var q = value('f-q');
    var sev = value('f-sev');
    var kind = value('f-kind');
    var finder = value('f-finder');
    var theme = value('f-theme');
    var vp = value('f-vp');
    var shown = 0;

    rows.forEach(function (row) {
      var ok = matches(row, q, sev, kind, finder, theme, vp);
      row.hidden = !ok;
      if (ok) shown++;
    });

    if (countEl) countEl.textContent = shown + ' of ' + rows.length + ' findings';
    if (emptyEl) emptyEl.hidden = shown !== 0;
  }

  ['f-q', 'f-sev', 'f-kind', 'f-finder', 'f-theme', 'f-vp'].forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', apply);
    el.addEventListener('change', apply);
  });

  var reset = document.getElementById('filter-reset');
  if (reset) {
    reset.addEventListener('click', function () {
      ['f-q', 'f-sev', 'f-kind', 'f-finder', 'f-theme', 'f-vp'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
      });
      apply();
      var q = document.getElementById('f-q');
      if (q) q.focus();
    });
  }

  var expand = document.getElementById('filter-expand');
  if (expand) {
    expand.addEventListener('click', function () {
      var open = expand.getAttribute('aria-pressed') !== 'true';
      rows.forEach(function (row) {
        if (!row.hidden) row.open = open;
      });
      expand.setAttribute('aria-pressed', open ? 'true' : 'false');
      expand.textContent = open ? 'Collapse all' : 'Expand all';
    });
  }

  if (rows.length) apply();
})();
