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
