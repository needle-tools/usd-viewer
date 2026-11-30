// Keep source inspection and authoring out of the viewing module graph.
export function mountLazyCodePane(container, {isVisible = () => true, load = () => import('./viewer-code.js'), ...options} = {}) {
  let pane, loading, binding = null, disposed = false, selection, followed;
  let loadingFiles;
  async function ensure() {
    if (disposed || !isVisible()) return;
    try {
      const {mountCodePane} = await (loading ||= load());
      // Visibility and binding can both change while the module is in flight.
      if (disposed || !isVisible() || pane) return;
      pane = mountCodePane(container, {...options, isVisible});
      pane.show(binding?.isCurrent && !binding.isCurrent() ? null : binding);
      if (loadingFiles && !binding) pane.showLoadingFiles(loadingFiles);
      if (selection !== undefined) pane.select(selection);
      if (followed !== undefined) pane.follow(followed);
      pane.refreshVisibility();
    } catch (error) {
      loading = null;
      if (!disposed) console.warn('Files pane could not load', error);
    }
  }
  return {
    beginLoadingFiles(inventory) {
      loadingFiles = inventory;
      if (pane && isVisible()) pane.showLoadingFiles(inventory);
      else void ensure();
    },
    updateLoadingFiles(files) {
      if (!loadingFiles?.discover(files)) return;
      if (!binding && pane && isVisible()) pane.showLoadingFiles(loadingFiles);
    },
    show(next, retain = false) {
      // A variant or payload can discover more project files after the stage opens.
      if (!next) loadingFiles = undefined;
      if (disposed) return;
      binding = next; selection = undefined; followed = undefined;
      if (pane) pane.show(next, retain); else if (!retain) void ensure();
    },
    finishReplacement() {
      pane?.finishReplacement();
      if (!binding && loadingFiles && isVisible()) pane?.showLoadingFiles(loadingFiles);
    },
    invalidate() { if (!disposed) pane?.invalidate(); },
    refreshVisibility() {
      if (disposed) return;
      if (!pane) { void ensure(); return; }
      pane.refreshVisibility();
      if (!binding && loadingFiles && isVisible()) pane.showLoadingFiles(loadingFiles);
    },
    select(key) { if (disposed) return false; if (pane) return pane.select(key); selection = key; void ensure(); return false; },
    follow(path) { if (disposed) return; followed = path; pane?.follow(path); },
    get sources() { return pane?.sources || []; },
    get selected() { return pane?.selected || ''; },
    get text() { return pane?.text || ''; },
    get byteLength() { return pane?.byteLength || 0; },
    dispose() { if (disposed) return; disposed = true; binding = null; selection = undefined; pane?.dispose(); pane = null; },
  };
}
