import {readStageAsset, stageResources} from './usd/scene/sources.js';
import {createStageSourcePaths} from './usd/scene/source-paths.js';

export function canOpenStageSource(path) {
  return /\.(?:usd[acz]?|gltf|glb|drc)$/i.test(path.split(/[?#]/, 1)[0]);
}

/** Names discovered by the resolver belong to the project, even when a
 * different layer becomes its root. This index holds URLs, never response bodies. */
export function createRemoteFileProject(rootUrl) {
  const paths = createStageSourcePaths(rootUrl);
  const urls = new Set([rootUrl]);
  return {id:rootUrl, urls, path:url => paths.path(url)};
}

export function createLoadingFileInventory(project, rootUrl, files = [], catalogUrls = []) {
  const requested = new Set();
  if (project) for (const url of catalogUrls) project.urls.add(new URL(url, location.href).href);
  return {
    discover(transfers) {
      if (!project) return false;
      const before = requested.size;
      for (const {url, state} of transfers) {
        if (state === 'error' || !/^https?:\/\//.test(url)) continue;
        requested.add(url);
        project.urls.add(url);
      }
      return requested.size !== before;
    },
    rows() {
      if (project) return Array.from(project.urls, url => ({
        path:project.path(url), root:url === rootUrl, referenced:requested.has(url),
      }));
      return files.map(file => ({path:(file.path || file.name).replace(/^\/+/, ''), root:file === files[0]}));
    },
  };
}

/** File inventory for Files. Retain the original File or URL for opening a stage from the tree. */
export function createSourceFiles({files = [], asset, handle, usd, project, rootUrl}) {
  const entries = new Map();
  const sourcePaths = handle?.sourcePaths;
  const uploadPaths = files.length ? createStageSourcePaths('/' + (files[0].path || files[0].name).replace(/^\/+/, '')) : null;
  const add = entry => {
    if (entry.path) entries.set(entry.path, {...entry, ...entries.get(entry.path)});
  };
  const mountedUrls = new Set();
  for (const file of files) {
    const entry = {path:uploadPaths.path('/' + (file.path || file.name).replace(/^\/+/, '')), file, size:file.size};
    if (file.sourceUrl) {
      mountedUrls.add(file.sourceUrl);
      entry.url = file.sourceUrl;
    }
    add(entry);
  }
  for (const path of asset?.files || []) {
    const url = new URL('/test-fixtures/' + path, location.href).href;
    if (mountedUrls.has(url)) continue;
    add({path:uploadPaths ? uploadPaths.path('/' + path.replace(/^\/+/, '')) : sourcePaths ? sourcePaths.path(url) : path, url});
  }
  if (asset?.executable) for (const name of ['scene-helpers.js','pxr.js','execute.js','create-api-stage.js','worker.js']) {
    const url = new URL('/test-fixtures/api/' + name, location.href).href;
    add({path:uploadPaths ? uploadPaths.path('/api/' + name) : sourcePaths ? sourcePaths.path(url) : 'api/' + name, url});
  }
  async function read(entry, signal) {
    signal?.throwIfAborted();
    if (entry.file) return entry.file;
    const path = entry.url || entry.path;
    if (handle) return new Blob([await readStageAsset(handle, usd, path, {signal})]);
    // Catalog examples can be inspected before they create a USD stage.
    if (!entry.url) throw new Error(`File is unavailable: ${entry.path}`);
    const response = await fetch(entry.url, {signal});
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${entry.path}`);
    return response.blob();
  }
  const describe=entry=>({...entry, read:signal=>read(entry,signal),canOpenAsRoot:canOpenStageSource(entry.path)});
  const getFiles=({includeResources = true, includeProject = false} = {}) => {
    const current = new Map(entries);
    if (includeProject && project && sourcePaths) for (const url of project.urls) {
      if (mountedUrls.has(url)) continue;
      const path = sourcePaths.path(url);
      if (!current.has(path)) current.set(path, {path, url});
    }
    if (includeResources && handle) for (const path of stageResources(handle.scene, sourcePaths)) {
      current.set(path,{...current.get(path),path,loaded:true});
    }
    return [...current.values()].map(describe);
  };
  // Map a stage-relative dependency back into the folder supplied by the user.
  getFiles.projectPath = project ? (path => {
    const url = entries.get(path)?.url || new URL(path, rootUrl).href;
    return project.path(url);
  }) : uploadPaths?.resolve;
  // Explicit source navigation can request a dependency not yet loaded by Hydra.
  getFiles.resolve=identifier=>{const path=sourcePaths ? sourcePaths.path(identifier) : identifier;
    const entry={path,identifier:path,...(/^https?:\/\//i.test(identifier)?{url:identifier}:{})};add(entry);return describe(entry);};
  return getFiles;
}
