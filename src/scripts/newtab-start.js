// Applies the last known theme and background before the first frame. The page
// itself reads the settings later, which would show as a flash of colour.
(function () {
  const root = document.documentElement;
  let look = {};
  try { look = JSON.parse(localStorage.getItem('bluetab-new-tab-look')) || {}; } catch {}
  root.classList.toggle('dark', look.theme === 'dark'
    || look.theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.newTabBackground = look.background || 'pearl';
})();

// Puts the cursor in the new tab's search box as soon as the box is parsed.
// A plain script on purpose: a module only runs after the whole page and its
// bundles have loaded, and what was typed until then would be lost.
if (location.hash === '#focus-search') {
  history.replaceState(history.state, '', location.pathname + location.search);
  const observer = new MutationObserver(() => {
    const input = document.getElementById('query');
    if (!input) return;
    observer.disconnect();
    input.focus({ preventScroll: true });
  });
  observer.observe(document, { childList: true, subtree: true });
}
