import {GLTF_SAMPLE_ASSETS_INDEX, mergeGltfSampleCards, normalizeModelKey, originalGltfConverter} from './viewer-gltf-catalog.mjs';
import {prepareViewportGuides,showViewportHelpers,syncViewportHelpers} from './viewer-helpers.js';
import {loadSimreadyResources,simreadyLocation,warmSimreadyComposition} from './viewer-simready.js';
import {preferredRenderMode, preferredDetail, readRenderSettings, saveRenderSettings, readSessionPurpose, saveSessionPurpose} from './viewer-preferences.js';
import {createPathTracingTextureSources, createViewerTextureCompressor, supportsViewerTextureCompression} from './viewer-texture-compression.js';
import {museumProject, viewerUsdReady, startupSimreadyReady, assetDownloads, startupPackageAbort, takeStartupPackage} from './viewer-startup.js';
import {viewerToneMapping,mountDisplayControl,renderWithCameraExposure} from './viewer-display.js';
import {counterToneMapBackdrop} from './viewer-backdrop.js';
import {
  Vector3,
  AnimationMixer,
  Box3,
  PerspectiveCamera,
  Scene,
  Color,
  AmbientLight,
  Group,
  WebGLRenderer,
  SRGBColorSpace,
  AgXToneMapping,
  CubeUVReflectionMapping,
  PMREMGenerator,
  EquirectangularReflectionMapping,
  createThreeHydra,
  addPluginForNeedleEngine,
  getHydraHandleFromNeedleEngineAsset,
  loadExrLoader,
  RGBELoader,
  KTX2Loader,
  RoomEnvironment,
  loadGltfExporter,
  loadGltfLoader,
  OrbitControls,
  runtimeViewerMode,
} from 'viewer-runtime';
import { track, trackError, bucketBytes } from './analytics.js';
import {loadLocalProject,saveLocalProject} from './viewer-local-projects.js';
import { stashHandoffPayload } from './cloud-handoff-store.js';
import { testAssetLibrary, fixtureUrl as testFixtureUrl } from '/test-fixtures/test-asset-library.js';
import { fixtureNavigation } from './viewer-fixture-routing.js';
import { runApiExample } from './viewer-api-examples.js';
import { canOpenStageSource, createLoadingFileInventory, createRemoteFileProject, createSourceFiles } from './viewer-source-files.js';
import {formatBytes} from './viewer-transfer-tracker.js';
import {fetchAsset} from './usd/assetFetch.js';
import { replExamples, apiExampleAssets } from '/test-fixtures/api/examples.js';
import { viewerIcon } from './usd/viewer/icons.js';
import { createSimreadyCentralLibrary } from './viewer-simready-central.js';
import { assetSourceLinks, SIMREADY_CENTRAL_URL } from './viewer-asset-links.js';
import { inspectUsdPhysics } from './usd/physics/readPhysics.js';
import {createCollectionLibrary,parseCollection} from './viewer-collections.js';
import { isUsdMuseumFile, usdMuseumAssetForUrl, usdMuseumCards, usdMuseumSource, usdMuseumWingCards } from './viewer-usd-museum.js';
import { setupViewerPhysics } from './viewer-physics.js';
import {createGltfPhysicsSource} from './viewer-gltf-physics.mjs';
import {registerSimreadyLoader} from '@needle-tools/simready/gltf';
import { createViewerLighting } from './viewer-lighting.js';
import { stageVariants, setVariant } from './usd/scene/index.js';

let viewerPhysics = null;
function setViewerPhysics(physics) {
  viewerPhysics=physics;
  window.usdPhysics=physics || undefined;
  window.usdWorkbench?.setPhysics(physics);
}
let viewerLighting = null;
let usdShadowMapsDirty = false;
let usdShadowCameraLayers;

const SHOW_OPENUSD_TEST_ASSETS = false;
const DEFAULT_ENVIRONMENT = "neutral";
const NEEDLE_MAGIC_ENVIRONMENTS = {
  "studio": "https://cdn.needle.tools/static/skybox/modelviewer-Neutral.pmrem4x4.ktx2?pmrem",
  "blurred-skybox": "https://cdn.needle.tools/static/skybox/blurred-skybox.pmrem4x4.ktx2?pmrem",
  "quicklook": "https://cdn.needle.tools/static/skybox/QuickLook-ObjectMode.pmrem4x4.ktx2?pmrem",
  "quicklook-ar": "https://cdn.needle.tools/static/skybox/QuickLook-ARMode.pmrem4x4.ktx2?pmrem",
};
const FASTHDR_ENVIRONMENTS = {
  "fasthdr-studio": "https://cdn.needle.tools/static/hdris/studio_small_09_2k.pmrem.ktx2",
  "photo-studio": "https://cdn.needle.tools/static/hdris/photo_studio_01_2k.pmrem.ktx2",
  "brown-photostudio": "https://cdn.needle.tools/static/hdris/brown_photostudio_02_2k.pmrem.ktx2",
  "venice-sunset": "https://cdn.needle.tools/static/hdris/venice_sunset_2k.pmrem.ktx2",
  "spruit-sunrise": "https://cdn.needle.tools/static/hdris/spruit_sunrise_2k.pmrem.ktx2",
  "meadow": "https://cdn.needle.tools/static/hdris/meadow_2k.pmrem.ktx2",
  "canary-wharf": "https://cdn.needle.tools/static/hdris/canary_wharf_2k.pmrem.ktx2",
  "shanghai-bund": "https://cdn.needle.tools/static/hdris/shanghai_bund_2k.pmrem.ktx2",
  "cayley-interior": "https://cdn.needle.tools/static/hdris/cayley_interior_2k.pmrem.ktx2",
  "fireplace": "https://cdn.needle.tools/static/hdris/fireplace_2k.pmrem.ktx2",
  "sky-on-fire": "https://cdn.needle.tools/static/hdris/the_sky_is_on_fire_2k.pmrem.ktx2",
  "dikhololo-night": "https://cdn.needle.tools/static/hdris/dikhololo_night_2k.pmrem.ktx2",
};
const LOCAL_ENVIRONMENTS = {
  "neutral": "environments/neutral.hdr",
  "helicopter": "environments/helicopter-landing-pad-vis-4K.hdr",
  "helicopter-landing-pad": "environments/helicopter-landing-pad-vis-4K.hdr",
};
const ENVIRONMENT_PRESETS = {
  ...LOCAL_ENVIRONMENTS,
  ...NEEDLE_MAGIC_ENVIRONMENTS,
  ...FASTHDR_ENVIRONMENTS,
};

// Vanilla counterpart of needle-cloud's Svelte `use:tooltip` action
// (`needle-share-admin/src/lib/actions/tooltip.ts`): one shared body-level
// portal so tooltips are never clipped by segmented controls or dropdowns.
const TOOLTIP_GAP = 8;
const TOOLTIP_MARGIN = 8;
const TOOLTIP_DELAY = 500;
let tooltipPortal = null;
let tooltipActiveTarget = null;
let tooltipFlashTimer = null;
let tooltipShowTimer = null;

function ensureTooltipPortal() {
  if (tooltipPortal && tooltipPortal.isConnected) return tooltipPortal;
  tooltipPortal = document.createElement('div');
  tooltipPortal.className = 'ui-tooltip';
  tooltipPortal.id = 'ui-tooltip';
  tooltipPortal.setAttribute('role', 'tooltip');
  // A manual popover lets the same tooltip sit above modal pane headers too.
  tooltipPortal.setAttribute('popover', 'manual');
  document.body.appendChild(tooltipPortal);
  return tooltipPortal;
}

function getTooltipText(target) {
  if (!target) return '';
  const container = document.getElementById('container');
  const fileLoaded = container && container.classList.contains('have-custom-file');
  if (target.matches?.('.export-button') && !fileLoaded) {
    return target.dataset.disabledTip || target.dataset.tip || '';
  }
  return target.dataset.tip || '';
}

function positionTooltip(target, preferredPlacement = target.closest('.usd-menu-body') ? 'right' : 'bottom') {
  const portal = ensureTooltipPortal();
  const targetRect = target.getBoundingClientRect();
  const tipRect = portal.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  let placement = preferredPlacement;
  if (placement === 'right' && targetRect.right + TOOLTIP_GAP + tipRect.width > viewportWidth - TOOLTIP_MARGIN) {
    placement = targetRect.left - TOOLTIP_GAP - tipRect.width >= TOOLTIP_MARGIN ? 'left' : 'bottom';
  }

  if (placement === 'bottom' && targetRect.bottom + TOOLTIP_GAP + tipRect.height > viewportHeight - TOOLTIP_MARGIN) {
    placement = 'top';
  } else if (placement === 'top' && targetRect.top - TOOLTIP_GAP - tipRect.height < TOOLTIP_MARGIN) {
    placement = 'bottom';
  }

  const naturalLeft = placement === 'right' ? targetRect.right + TOOLTIP_GAP : placement === 'left' ? targetRect.left - TOOLTIP_GAP - tipRect.width : targetRect.left + targetRect.width / 2 - tipRect.width / 2;
  const minLeft = TOOLTIP_MARGIN;
  const maxLeft = viewportWidth - tipRect.width - TOOLTIP_MARGIN;
  const left = Math.max(minLeft, Math.min(naturalLeft, Math.max(minLeft, maxLeft)));
  const top = placement === 'right' || placement === 'left' ? targetRect.top + (targetRect.height-tipRect.height)/2 : placement === 'bottom'
    ? targetRect.bottom + TOOLTIP_GAP
    : targetRect.top - TOOLTIP_GAP - tipRect.height;
  const clampedTop = Math.max(TOOLTIP_MARGIN, Math.min(top, viewportHeight - tipRect.height - TOOLTIP_MARGIN));

  portal.dataset.placement = placement;
  portal.style.left = `${left}px`;
  portal.style.top = `${clampedTop}px`;
}

function showTooltip(target, text = getTooltipText(target), duration = 0) {
  if (!target || !text || !target.isConnected || !target.getClientRects().length) return;
  const portal = ensureTooltipPortal();
  if (tooltipActiveTarget && tooltipActiveTarget !== target) {
    removeTooltipDescription(tooltipActiveTarget);
  }
  tooltipActiveTarget = target;
  target.setAttribute('aria-describedby', [...new Set([...(target.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean), portal.id])].join(' '));
  portal.textContent = text;
  portal.classList.add('visible');
  portal.showPopover?.();
  positionTooltip(target);
  requestAnimationFrame(() => {
    if (tooltipActiveTarget === target) positionTooltip(target);
  });
  if (tooltipFlashTimer) clearTimeout(tooltipFlashTimer);
  if (duration > 0) {
    tooltipFlashTimer = setTimeout(() => hideTooltip(target), duration);
  }
}

function removeTooltipDescription(target) {
  const references=(target.getAttribute('aria-describedby') || '').split(/\s+/).filter(id=>id && id!==tooltipPortal?.id);
  if (references.length) target.setAttribute('aria-describedby',references.join(' '));
  else target.removeAttribute('aria-describedby');
}

function hideTooltip(target = tooltipActiveTarget) {
  clearTimeout(tooltipShowTimer); tooltipShowTimer = null;
  if (!tooltipPortal || !tooltipActiveTarget) return;
  if (target && target !== tooltipActiveTarget) return;
  removeTooltipDescription(tooltipActiveTarget);
  tooltipActiveTarget = null;
  tooltipPortal.classList.remove('visible');
  tooltipPortal.hidePopover?.();
  if (tooltipFlashTimer) {
    clearTimeout(tooltipFlashTimer);
    tooltipFlashTimer = null;
  }
}

function tooltipTargetFromEvent(event) {
  const target = event.target?.closest?.('[data-tip],[title]');
  if (!target) return null;
  // Tooltips are used by the header controls, loaded-file row, and dialogs.
  const container = document.getElementById('container');
  const allowed = container?.contains(target) ||
    target.closest('#usd-workbench') ||
    target.closest('.filename-bar') ||
    target.closest('.dialog-overlay');
  if (!allowed) return null;
  if (target.hasAttribute('title')) { target.dataset.tip=target.getAttribute('title'); target.removeAttribute('title'); }
  return target;
}

function isInsideTarget(target, relatedTarget) {
  return relatedTarget instanceof Node && target.contains(relatedTarget);
}

document.addEventListener('pointerover', (event) => {
  if (event.pointerType === 'touch') return;
  const target = tooltipTargetFromEvent(event);
  if (!target || isInsideTarget(target, event.relatedTarget)) return;
  hideTooltip(); tooltipShowTimer=setTimeout(() => showTooltip(target), TOOLTIP_DELAY);
});

document.addEventListener('pointerout', (event) => {
  const target = tooltipTargetFromEvent(event);
  if (!target || isInsideTarget(target, event.relatedTarget)) return;
  hideTooltip(target);
});

document.addEventListener('focusin', (event) => {
  const target = tooltipTargetFromEvent(event);
  if (target?.matches(':focus-visible')) { hideTooltip(); tooltipShowTimer=setTimeout(() => showTooltip(target), TOOLTIP_DELAY); }
});

document.addEventListener('focusout', (event) => {
  const target = tooltipTargetFromEvent(event);
  if (target) hideTooltip(target);
});

document.addEventListener('keydown', (event) => {
  hideTooltip();
});
document.addEventListener('pointerdown', () => hideTooltip(), true);
document.addEventListener('toggle', event => { if (event.target !== tooltipPortal) hideTooltip(); }, true);

window.addEventListener('resize', () => {
  hideTooltip();
});

window.addEventListener('scroll', () => {
  hideTooltip();
}, true);

// --- Upload-to-Needle-Cloud capture ---------------------------------------
// As files are loaded we keep the ORIGINAL bytes + their relative paths so the
// user can upload the exact USD set (a USD can reference external layers/textures)
// to Needle Cloud — where it's converted to glTF and hosted. Reset whenever the
// stage is cleared (i.e. a new model is loaded).
let localProject;
let remoteProject;
let capturedFiles = [];          // Original Files, read only for upload.
let capturedRootFilename = null; // the entrypoint USD's relative path
// URL / sample loads (?file=…) are downloaded INSIDE the USD WASM runtime, so JS
// never sees the bytes. We remember the source URL + name and re-fetch on upload.
let loadedSourceUrl = null;
let loadedSourceFilename = null;

// Where the Needle Cloud upload flow lives. Localhost dev points at the cloud dev
// server so the whole flow can be tested locally; an explicit `?cloud=` query or a
// `needle_cloud_base` localStorage value overrides it.
function needleCloudBase() {
  const override = new URLSearchParams(location.search).get('cloud')
    || (typeof localStorage !== 'undefined' && localStorage.getItem('needle_cloud_base'));
  if (override) return override.replace(/\/+$/, '');
  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return 'https://localhost:5173';
  return 'https://cloud.needle.tools';
}

// Stash the captured USD set and hand off to the (non-isolated) /cloud-handoff
// page, which postMessages it to Needle Cloud. Returns false if nothing is loaded.
async function uploadToNeedleCloud(asset) {
  let files = asset?.files || capturedFiles;
  let rootFilename = asset?.rootFilename || capturedRootFilename;

  // Capture the original catalog bundle only when the user requests an upload.
  if (!files.length && loadedSourceUrl) {
    try {
      const catalog = activeCatalogAsset;
      if (catalog?.files?.length && new URL(loadedSourceUrl, location.href).href === new URL(testFixtureUrl(catalog.root), location.href).href) {
        rootFilename = catalog.root;
        files = [];
        for (const relativePath of new Set([...catalog.files, rootFilename])) {
          files.push({relativePath, file:await fetchCatalogFile(relativePath)});
        }
      } else {
        const resp = await fetch(loadedSourceUrl);
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        rootFilename = cloudUploadBasename(loadedSourceUrl, loadedSourceFilename);
        files = [{relativePath:rootFilename, bytes:await resp.arrayBuffer()}];
      }
    } catch (err) {
      console.error('[needle-cloud] could not fetch source for upload', err);
      trackError('upload_to_cloud_fetch', err);
      return false;
    }
  }

  if (!files.length || !rootFilename) return false;
  // Stable content-item name (upsert key on the cloud) = the asset filename
  // without its extension, so re-uploading the same asset updates the same item
  // as a new version instead of creating a new one.
  const name = rootFilename.replace(/\.[^./\\]+$/, '') || rootFilename;
  const payload = {
    type: 'needle-cloud-import',
    source: 'usd-viewer',
    name,
    rootFilename,
    files: await Promise.all(files.map(async f => ({relativePath:f.relativePath, bytes:f.bytes ?? await f.file.arrayBuffer()}))),
  };
  await stashHandoffPayload(payload);
  track('upload_to_cloud', { format: /\.(glb|gltf|zip|usdz|usd|usda|usdc)$/i.exec(rootFilename)?.[1].toLowerCase()||'other', files: files.length===1?'one':files.length<=8?'few':'many' });
  return true;
}

// Is there anything to upload right now (a drop set or a URL/sample load)?
function hasUploadableAsset() {
  return (capturedFiles.length > 0 && !!capturedRootFilename) || !!loadedSourceUrl;
}

// Reduce a URL (or a possibly-dirty name) to a plain filename like "Avocado.usdz".
// The upload SDK rejects filenames containing slashes or a full URL.
function cloudUploadBasename(url, fallbackName) {
  let name = '';
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || ''); } catch {}
  if (!name && fallbackName) name = String(fallbackName).split(/[\\/]/).pop().split('?')[0];
  name = name || 'model.usdz';
  // Collapse a pipeline-style compound extension to a single clean one
  // (e.g. "Avocado.glb.three.usdz" → "Avocado.usdz"). The intermediate ".glb"/
  // ".three" parts confuse cloud type detection and the converted-GLB naming.
  // Only safe here because this is a single, self-contained file (a .usdz / .usd);
  // multi-file drops keep their exact relative paths (USD references depend on them).
  const parts = name.split('.');
  if (parts.length > 2) name = parts[0] + '.' + parts[parts.length - 1];
  return name;
}

// Show / hide a .dialog-overlay with a quick fade + lift. The dialogs default to
// display:none in CSS; we set display first, force a reflow so the opacity/
// transform transition has a start state, then flip .is-open. On close we drop
// .is-open (transitioning back out) and hide after the animation — guarded so a
// reopen mid-animation cancels the pending hide. Works with reduced motion too
// (the timeout still hides it even when the transition is disabled).
//
// Defined at module scope (not inside init()) so BOTH the About dialog wiring
// below and the export/feedback wiring inside init() can use it.
const DIALOG_ANIM_MS = 220; // must be >= the CSS transition duration
function openDialogAnimated(el) {
  if (!el) return;
  el.style.display = 'block';
  void el.offsetWidth; // reflow: commit display + opacity:0 before .is-open
  el.classList.add('is-open');
}
function closeDialogAnimated(el) {
  if (!el) return;
  el.classList.remove('is-open');
  window.setTimeout(() => {
    if (!el.classList.contains('is-open')) el.style.display = 'none';
  }, DIALOG_ANIM_MS);
}

function formatOpenUsdBuildInfo(buildInfo) {
  const modules = Object.entries(buildInfo.modules ?? {})
    .filter(([, enabled]) => enabled)
    .map(([name]) => name)
    .join(", ");
  const sha = buildInfo.openusd?.gitSha ? buildInfo.openusd.gitSha.slice(0, 8) : "unknown";
  return `OpenUSD ${buildInfo.openusd?.version ?? "unknown"} (${sha}) - ${modules}`;
}

function updateOpenUsdBuildInfo(Usd) {
  const element = document.getElementById("openusd-build-info");
  if (!element || typeof Usd?.GetBuildInfoJson !== "function") return;
  try {
    element.textContent = formatOpenUsdBuildInfo(JSON.parse(Usd.GetBuildInfoJson()));
  } catch (error) {
    console.warn("Failed to read OpenUSD build info", error);
  }
}

// Best-effort classification of a failed load into a user-facing message. Only
// called on the failure path, so the extra request never slows a successful load.
// A HEAD lets us name a 404 specifically; if it's blocked (CORS / network /
// method-not-allowed) we fall back to a generic message.
async function classifyLoadError(url, filename) {
  const name = filename || 'this file';
  // File inputs and downloaded bundles already supplied their bytes. Their
  // paths belong to the virtual filesystem, not the web server.
  if (!url) return { status: 'unknown', message: `Couldn't read “${name}” — it may be invalid or use an unsupported format.` };
  // `status` is reported to Rybbit alongside the failure: an HTTP code when we
  // can read it, 'blocked' when the probe is CORS/network-blocked, or 'unknown'.
  let status = url ? 'blocked' : 'unknown';
  if (url) {
    try {
      const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      status = res.status;
      if (res.status === 404) return { status, message: `“${name}” was not found (404). The link may be broken or the file removed.` };
      if (!res.ok) return { status, message: `Couldn't load “${name}” — the server returned ${res.status}.` };
    } catch {
      // CORS-blocked, offline, or HEAD not allowed — fall through to the generic message.
    }
  }
  return { status, message: `Couldn't load “${name}” — it may be missing, blocked, or an unsupported format.` };
}

function onDomReady(callback) {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", callback, { once: true });
  } else {
    callback();
  }
}

function setHeaderOverflowOpen(open) {
  const overflow = document.getElementById('header-overflow');
  const button = overflow && overflow.querySelector('.header-overflow-button');
  if (!overflow || !button) return;
  overflow.classList.toggle('menu-open', open);
  button.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function closeHeaderOverflowMenu() {
  setHeaderOverflowOpen(false);
}

onDomReady(function() {
  const overflow = document.getElementById('header-overflow');
  const button = overflow && overflow.querySelector('.header-overflow-button');
  if (!overflow || !button) return;

  button.addEventListener('click', function(event) {
    event.preventDefault();
    event.stopPropagation();
    setHeaderOverflowOpen(!overflow.classList.contains('menu-open'));
  });

  document.addEventListener('click', function(event) {
    if (!overflow.contains(event.target)) closeHeaderOverflowMenu();
  });

  document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') closeHeaderOverflowMenu();
  });
});

// About dialog functionality - runs when module is loaded
onDomReady(function() {
  const aboutLinks = Array.from(document.querySelectorAll('[data-open-about]'));
  const aboutDialog = document.getElementById('about-dialog');
  const dialogCloseBtn = document.getElementById('dialog-close-btn');

  // openDialogAnimated / closeDialogAnimated are module-scope helpers (hoisted)
  // that fade + lift the dialog in/out — see their definition further below.
  function openAboutDialog() {
    openDialogAnimated(aboutDialog);
  }

  function closeAboutDialog() {
    closeDialogAnimated(aboutDialog);
  }

  aboutLinks.forEach(function(aboutLink) {
    aboutLink.addEventListener('click', function(event) {
      event.preventDefault();
      closeHeaderOverflowMenu();
      track('open_about');
      openAboutDialog();
    });
  });

  if (dialogCloseBtn) {
    dialogCloseBtn.addEventListener('click', closeAboutDialog);
  }

  // Close dialog when clicking outside of it
  if (aboutDialog) {
    aboutDialog.addEventListener('click', function(event) {
      if (event.target === aboutDialog) {
        closeAboutDialog();
      }
    });
  }

  // Track clicks on the About footer links. Rybbit auto-tracks outbound clicks,
  // but this attributes them to the About dialog and labels which link it was.
  const aboutActions = aboutDialog && aboutDialog.querySelector('.dialog-actions');
  if (aboutActions) {
    aboutActions.addEventListener('click', function(event) {
      const link = event.target.closest('a');
      if (!link) return;
      const href = link.getAttribute('href') || '';
      let target = 'other';
      if (href.includes('github.com/needle-tools/usd-viewer')) target = 'github';
      else if (href.includes('cloud.needle.tools')) target = 'cloud';
      else if (href.includes('autodesk')) target = 'autodesk';
      track('about_link_click', { target, url: href });
    });
  }

  // Console output redirection to message log (warnings and errors only)
  const messageLog = document.getElementById('message-log');
  const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error,
    info: console.info
  };
  
  function addToMessageLog(message, type = 'log') {
    if (messageLog) {
      const timestamp = new Date().toLocaleTimeString();
      const prefix = type === 'error' ? '❌' : type === 'warn' ? '⚠️' : type === 'info' ? 'ℹ️' : '📝';
      const logEntry = `[${timestamp}] ${prefix} ${message}`;
      
      // Add new message
      const currentText = messageLog.textContent;
      if (currentText === "Waiting for initialization to start...") {
        messageLog.textContent = logEntry;
      } else {
        messageLog.textContent = currentText + '\n' + logEntry;
      }
      
      // Auto-scroll to bottom
      messageLog.scrollTop = messageLog.scrollHeight;
      
      // Keep only last 50 lines to prevent memory issues
      const lines = messageLog.textContent.split('\n');
      if (lines.length > 50) {
        messageLog.textContent = lines.slice(-50).join('\n');
      }
    }
  }
  
  // Clear console log function
  window.clearMessageLog = function() {
    const messageLog = document.getElementById('message-log');
    if (messageLog) {
      messageLog.textContent = '';
    }
  }
  
  // Add clear button functionality
  const clearLogBtn = document.getElementById('clear-log-btn');
  if (clearLogBtn) {
    clearLogBtn.addEventListener('click', window.clearMessageLog);
  }

  // Loading-state helper: toggles the footer spinner. Pass { lockClear: true }
  // while the USD module loads to disable the log "Clear" button so the loading
  // messages stay put; file loads reuse the spinner but leave Clear enabled.
  const loadingSpinner = document.getElementById('loading-spinner');
  window.setViewerLoading = function(isLoading, { lockClear = false } = {}) {
    if (loadingSpinner) loadingSpinner.hidden = !isLoading;
    if (clearLogBtn) clearLogBtn.disabled = isLoading && lockClear;
  };

  // Centered "Loading <filename>" overlay shown while a file is loading.
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingOverlayFilename = document.getElementById('loading-overlay-filename');
  const loadingOverlayProgress = document.getElementById('loading-overlay-progress');
  let loadFrame, loadPresentation = 0;
  function retainLoadFrame() {
    if (loadFrame || !(window.usdHydra || window.needleEngineContext || window.usdRoot?.children.length)) return;
    const source = (window.needleEngineContext?.renderer || window.renderer)?.domElement;
    const viewport = window.usdWorkbench?.viewport;
    if (!source?.width || !source.height || !viewport) return;
    // Keep one screen-sized frame while the previous native stage is disposed.
    // The new renderer can prepare underneath it without exposing empty frames.
    const frame=document.createElement('canvas'); frame.className='usd-load-frame'; frame.setAttribute('aria-hidden','true');
    frame.width=source.width; frame.height=source.height;
    try {
      // Drawing buffers are cleared after presentation unless preservation is
      // enabled. Draw through the active presentation before copying its frame.
      window.usdStagePanel?.updateCamera();
      if (window.needleEngineContext) window.needleEngineContext.renderNow();
      else if (window.renderUsdFrame) window.renderUsdFrame();
      else window.renderer.render(window.scene,window.usdViewportCamera || window.usdRenderCamera || window.camera);
      frame.getContext('2d').drawImage(source,0,0);
    }
    catch { frame.width=frame.height=0; return; }
    frame.style.background=getComputedStyle(viewport).backgroundColor;
    loadFrame=frame; viewport.append(frame);
  }
  function formatLoadingPercent(progress) {
    if (!progress) return '';
    let ratio = Number.NaN;
    if (typeof progress.ratio === 'number') ratio = progress.ratio;
    else if (typeof progress.loaded === 'number' && typeof progress.total === 'number' && progress.total > 0) {
      ratio = progress.loaded / progress.total;
    }
    if (!Number.isFinite(ratio)) return progress.text || '';
    const percent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    return progress.text || `${percent}%`;
  }
  window.showLoadingOverlay = function(name) {
    if (!loadingOverlay) return;
    ++loadPresentation; retainLoadFrame();
    // A new load supersedes any previous failure.
    if (window.hideLoadError) window.hideLoadError();
    if (window.updateLoadingOverlayProgress) window.updateLoadingOverlayProgress(null);
    const display = String(name || '').split('/').pop().split('#')[0].split('?')[0] || 'file';
    if (loadingOverlayFilename) {
      loadingOverlayFilename.textContent = display;
      loadingOverlayFilename.title = display;
    }
    loadingOverlay.classList.add('visible');
  };
  window.updateLoadingOverlayProgress = function(progress) {
    if (!loadingOverlayProgress) return;
    const text = formatLoadingPercent(progress);
    loadingOverlayProgress.textContent = text;
    loadingOverlayProgress.hidden = !text;
  };
  window.hideLoadingOverlay = function() {
    const version=++loadPresentation;
    // Let the completed scene draw before revealing its canvas. A newer load
    // invalidates this reveal, including rapid clicks through several examples.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (version!==loadPresentation) return;
      window.usdWorkbench?.finishPanelReplacement();
      if (loadingOverlay) loadingOverlay.classList.remove('visible');
      if (window.updateLoadingOverlayProgress) window.updateLoadingOverlayProgress(null);
      if (loadFrame) { loadFrame.remove(); loadFrame.width=loadFrame.height=0; loadFrame=null; }
    }));
  };

  // Centered load-error card (shown when a file fails to load, e.g. a 404).
  const loadError = document.getElementById('load-error');
  const loadErrorMessage = document.getElementById('load-error-message');
  window.showLoadError = function(message) {
    if (!loadError) return;
    if (loadErrorMessage) loadErrorMessage.textContent = message || "Couldn't load this file.";
    loadError.classList.add('visible');
  };
  window.hideLoadError = function() {
    if (loadError) loadError.classList.remove('visible');
  };
  const loadErrorDismiss = document.getElementById('load-error-dismiss');
  if (loadErrorDismiss) loadErrorDismiss.addEventListener('click', () => window.hideLoadError());

  // Archive extraction can be cancelled before it reaches the USD WASM driver.
  const loadingCancelBtn = document.getElementById('loading-cancel-btn');
  if (loadingCancelBtn) {
    loadingCancelBtn.addEventListener('click', function() {
      if (openingArchive) {
        openingArchive.abort();
        window.hideLoadingOverlay?.();
        return;
      }
      // The USD WASM driver has no abort API.
      window.location.href = '?file=';
    });
  }

  // Surface otherwise-silent errors (uncaught exceptions, unhandled promise
  // rejections from the un-awaited load calls) in the footer terminal log.
  window.addEventListener('error', function(event) {
    if (!event || !event.message) return; // ignore resource-load errors without a message
    addToMessageLog(event.message, 'error');
    // Catch-all for uncaught errors not already reported with context above.
    trackError('uncaught', event.error || event.message);
    window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
  });
  window.addEventListener('unhandledrejection', function(event) {
    const reason = event && event.reason;
    addToMessageLog(reason && reason.stack ? reason.stack : String(reason), 'error');
    // Catch-all: load failures with file context are reported in loadUsdFile and
    // so are caught there (never reaching here); this covers everything else.
    trackError('unhandledrejection', reason);
    window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
  });

  // Override console methods - only warnings and errors
  console.warn = function(...args) {
    originalConsole.warn.apply(console, args);
    window.dispatchEvent(new CustomEvent('usd-viewer-console-warn', { detail: args }));
    addToMessageLog(args.join(' '), 'warn');
  };
  
  console.error = function(...args) {
    originalConsole.error.apply(console, args);
    window.dispatchEvent(new CustomEvent('usd-viewer-console-error', { detail: args }));
    addToMessageLog(args.join(' '), 'error');
  };
  
  // Keep original log and info methods unchanged
  // console.log and console.info will only appear in browser dev console
});

export function init(options = {
  hdrPath: 'environments/neutral.hdr'
}) {

// wait for document
onDomReady(function() {

let scene;
let defaultTexture;
let USD;
let resolveUsdModuleReady;
let rejectUsdModuleReady;
const usdModuleReadyPromise = new Promise((resolve, reject) => {
  resolveUsdModuleReady = resolve;
  rejectUsdModuleReady = reject;
});

const debugFileHandling = false;

let params = (new URL(document.location)).searchParams;
let name = params.get("name");

// "?debug_menu_items" reveals menu items hidden by default (e.g. dead-link samples)
if (params.has("debug_menu_items")) document.body.classList.add("show-debug-menu");

let filename = params.get("file") || ""; // || 'https://cdn.glitch.global/bee386a1-31e6-4710-8850-a1d5b7026a09/speeder.usdz'; // default file
let messageLog = document.querySelector("#message-log");
let currentDisplayFilename = "";
const testFixtureBaseUrl = testFixtureUrl("");
const hasEnvironmentUrlParam = params.has("environment") || params.has("env");
const selectedEnvironment = resolveEnvironment(environmentUrlParam());
const VIEWER_MODE_THREE = "three";
const VIEWER_MODE_NEEDLE_LOADER = "needle-loader";
const VIEWER_MODE_STORAGE_KEY = "usd-viewer-mode";
let viewerMode = normalizeViewerMode(runtimeViewerMode);
const renderPreference = preferredRenderMode(params);
const useNodeRenderer = viewerMode === VIEWER_MODE_THREE;
let renderModes;
let renderModesUi;
let startRenderMode;
const pathTracingTextureSources = createPathTracingTextureSources();
let suiteControls;
let reloadView;
let deferRenderGeneration, openingFrame;
let preparingTimelineFrame, presentedSeek;
try {
  const saved = JSON.parse(sessionStorage.getItem('usd-viewer-reload-view'));
  sessionStorage.removeItem('usd-viewer-reload-view');
  if (saved?.href === location.href) reloadView = saved.view;
} catch {}

function engineOrbit(context) {
  let orbit;
  context?.scene.traverse(object => {
    for (const component of object.userData.components || []) {
      if (component.controls?.object?.isCamera && (!orbit || component.controls.object === context.mainCamera)) orbit = component;
    }
  });
  return orbit;
}

function captureView() {
  const controls = engineOrbit(window.needleEngineContext)?.controls || window._controls;
  if ((!currentHydraHandle && !nativeGltfRoot) || !controls?.target) return;
  const camera = controls.object;
  return {position:camera.position.toArray(), target:controls.target.toArray(), zoom:camera.zoom, fov:camera.fov,
    near:camera.near, far:camera.far, authored:window.usdRenderCamera?.userData.usdPath};
}

function restoreOrbit(view, context) {
  const orbit = engineOrbit(context);
  const controls = orbit?.controls || window._controls;
  if (!view || !controls) return;
  const camera = controls.object;
  camera.position.fromArray(view.position);
  controls.target.fromArray(view.target);
  if (orbit) {
    // Register the restored target before Engine picks one on its first frame.
    orbit.stopCameraLerp();
    orbit.stopLookTargetLerp();
    orbit.setLookTargetPosition(controls.target,true);
  }
  Object.assign(camera,{zoom:view.zoom, near:view.near, far:view.far});
  if (Number.isFinite(view.fov)) camera.fov = view.fov;
  camera.updateProjectionMatrix();
  controls.update();
}

function navigateWithView(url) {
  try { sessionStorage.setItem('usd-viewer-reload-view',JSON.stringify({href:url.href,view:captureView()})); } catch {}
  window.location.href = url.href;
}
let activeCatalogAsset = catalogAssetForUrlPath(filename.split('?')[0]);
let lightingPreference = readRenderSettings().lighting || 'auto';
const useCameraLight = () => lightingPreference === 'usdview' || lightingPreference === 'auto' && activeCatalogAsset?.lighting === 'usdview';

function updateViewportLighting() {
  const enabled = useCameraLight();
  currentHydraHandle?.setRasterShadows(!enabled);
  viewerLighting?.setCameraLight(enabled);
}

let apiExampleAbort = null;
let ensureViewerRepl;
const initialNavigation = filename && activeCatalogAsset
  ? fixtureNavigation(location.href, activeCatalogAsset, viewerMode === VIEWER_MODE_THREE ? 'three' : 'needle', useNodeRenderer)
  : null;
if (initialNavigation) { location.replace(initialNavigation); return; }
let hostEnvironmentTexture = null;
let hostEnvironmentPromise = null;
let waitForMaterials = parseBooleanUrlParam(params.get("waitForMaterials"));
let complexity = preferredDetail(params);
// Limit-surface tessellation, bounded by the Very high triangle count.
const DEFAULT_DETAIL = 'adaptive';
const requestedBackground = params.get('background');
let backgroundChoice = ['dark', 'light'].includes(requestedBackground) ? requestedBackground : 'theme';
const backdropColor = new Color();
const backdropState = new WeakMap();
const DEFAULT_CAMERA_FIT_OFFSET = 1.5;
var currentRootFileName = undefined;
var timeout = 40;
var endTimeCode = 1;
var ready = false;
var loadGeneration = 0;
let openingArchive;
var currentHydraHandle = null;
var pendingHydraFiles = [];
var lastAnimationTimeSeconds = performance.now() / 1000;
let needleEngineElement = null;
let viewportInteraction;
let resizeRequested = false;
let removeNeedleEngineUsdPlugin = null;
let needleEngineSimreadyPlugin;
let needleLoaderFiles = [];
let nativeGltfRoot = null;
let nativeGltfRootOwnedByNeedle = false;
let nativeGltfMixers = [];
let openingGltf;
let fileLinkLoadRunning = false;
let pendingFileLinkRequest = null;

// Lowercase file extension from a name or URL, with any query/hash stripped.
// Used only for analytics — extensions are not sensitive (unlike names/paths).
function extOf(name) {
  return String(name || "").split("#")[0].split("?")[0].split(".").pop().toLowerCase();
}

function isUsdFileName(name) {
  return ['usd', 'usdz', 'usda', 'usdc'].includes(extOf(name));
}

function isGltfFileName(name) {
  return ['glb', 'gltf'].includes(extOf(name));
}

function isMaterialXFileName(name) {
  return extOf(name) === 'mtlx';
}

function usdStringFile(content, name) {
  return new File([new TextEncoder().encode(content)], name, { type: "model/vnd.usda" });
}

function makeReferenceUsda(referencePath, files) {
  const fileName = referencePath.split("/").pop();
  const directory = referencePath.slice(0, referencePath.length - fileName.length);
  let wrapperName = `${fileName.replace(/\.[^/.]+$/, "") || "asset"}.usda`;
  for (let index = 1; files.some(file => file.path === directory + wrapperName); index++) {
    wrapperName = `${fileName}.${index}.usda`;
  }
  const content = `#usda 1.0
(
    defaultPrim = "Asset"
    upAxis = "Y"
)

def "Asset" (
    prepend references = @./${fileName}@
)
{
}
`;
  return toHydraFile(usdStringFile(content, wrapperName), directory + wrapperName);
}

function inferMaterialXMaterialName(content) {
  try {
    const document = new DOMParser().parseFromString(content, "application/xml");
    const parserError = document.querySelector("parsererror");
    if (parserError) {
      console.warn("Failed to parse MaterialX document for material preview", parserError.textContent);
      return "";
    }

    const surfaceMaterials = document.getElementsByTagName("surfacematerial");
    for (const material of surfaceMaterials) {
      const name = material.getAttribute("name");
      if (name) return name;
    }

    const materials = document.querySelectorAll('[type="material"][name]');
    for (const material of materials) {
      const name = material.getAttribute("name");
      if (name) return name;
    }
  } catch (error) {
    console.warn("Failed to inspect MaterialX document for material preview", error);
  }

  return "";
}

function makeMaterialXReferenceUsda(referencePath, materialName) {
  const normalized = String(referencePath || "").replaceAll("\\", "/");
  const fileName = normalized.split("/").pop() || "material.mtlx";
  const directory = normalized.includes("/") ? normalized.slice(0, normalized.length - fileName.length) : "";
  const wrapperName = `${fileName.replace(/\.[^/.]+$/, "") || "material"}.usda`;
  const wrapperPath = `${directory}${wrapperName}`;
  const previewGeometryUrl = new URL("/assets/materialx-preview/needle-shaderball.usdc", location.href).href;
  const content = `#usda 1.0
(
    defaultPrim = "World"
    metersPerUnit = 1
    upAxis = "Y"
)

def Xform "World"
(
    references = @${previewGeometryUrl}@
)
{
    double3 xformOp:translate = (0, -0.5, 0)
    uniform token[] xformOpOrder = ["xformOp:translate"]

    over "PreviewMesh"
    {
        over "PreviewMesh" (
            prepend apiSchemas = ["MaterialBindingAPI"]
        )
        {
            rel material:binding = </Materials/MaterialX/Materials/${materialName}>
        }
    }
}

def Scope "Materials"
{
    def "MaterialX" (
        references = [
            @./${fileName}@</MaterialX>
        ]
    )
    {
    }
}
`;
  return { file: usdStringFile(content, wrapperName), path: wrapperPath };
}

// Basename truncated for analytics: directory segments stripped, only the last
// 40 chars kept (so the extension survives). Filenames in a pro 3D tool are low
// sensitivity, but stripping paths + truncating keeps long/identifying paths
// out. Caveat: a name can still contain personal data (e.g. "personnel_scan") —
// an accepted, documented low risk for this tool. Returns "" for empty input.
function safeName(name) {
  const base = String(name || "").split("/").pop().split("\\").pop();
  return base.length > 40 ? base.slice(-40) : base;
}

function setFilenameText(name, fromUrl = false) {
  let _filename = (fromUrl ? name.split(/[?#]/,1)[0] : name).split('/').pop();
  if (fromUrl) {
    try { _filename = decodeURIComponent(_filename); } catch { /* Keep literal percent signs. */ }
  }
  // Display the base name with all extensions stripped (everything from the
  // first dot). Converter variants differ only in their extension chain
  // (e.g. "Foo.glb.blender.usdz" vs "Foo.glb.openusd-adobe-gltf.usdz"), so
  // showing just "Foo" keeps the panel width stable when switching converters.
  const _dot = _filename.indexOf('.');
  const _display = _dot > 0 ? _filename.slice(0, _dot) : _filename;
  /** @type {HTMLElement | null} */
  const _el = document.querySelector(".filename-text");
  if (_el) _el.innerText = _display;
  // Keep the full name for analytics + export naming.
  currentDisplayFilename = _filename;
  window.usdWorkbench?.setFilename(_filename);
}

function viewerExposure() {
  try {
    const value = readRenderSettings().exposure;
    if (Number.isFinite(value) && value >= 0 && value <= 32) return value;
  } catch {}
  return 1;
}

function applyAgXToneMapping(rendererLike) {
  const candidates = [
    rendererLike,
    rendererLike?.renderer,
    rendererLike?.threeRenderer,
  ];
  for (const renderer of candidates) {
    if (!renderer || typeof renderer !== "object") continue;
    renderer.toneMapping = viewerToneMapping();
    if (renderer.shadowMap) renderer.shadowMap.enabled = true;
    if ("toneMappingExposure" in renderer) renderer.toneMappingExposure = viewerExposure();
  }
}

function normalizeEnvironmentName(value) {
  return String(value || "").trim().toLowerCase();
}

function environmentUrlParam() {
  return params.get("environment") || params.get("env") || options.hdrPath || DEFAULT_ENVIRONMENT;
}

function resolveEnvironment(value) {
  const raw = String(value || DEFAULT_ENVIRONMENT).trim();
  const key = normalizeEnvironmentName(raw);
  if (!key || key === "default") return resolveEnvironment(DEFAULT_ENVIRONMENT);
  if (key === "none" || key === "off") {
    return { id: key, source: "", needleValue: "", threeValue: "", type: "none" };
  }
  if (key === "room" || key === "roomenvironment" || key === "room-environment") {
    return { id: "room", source: "room", needleValue: "studio", threeValue: "room", type: "room" };
  }
  const preset = ENVIRONMENT_PRESETS[key];
  if (preset) {
    return {
      id: key,
      source: preset,
      needleValue: NEEDLE_MAGIC_ENVIRONMENTS[key] ? key : preset,
      threeValue: preset,
      type: preset.includes(".ktx2") ? "ktx2" : "texture",
    };
  }
  if (/^(https?:|\/|\.\/|\.\.\/|blob:|data:)/i.test(raw) || /\.(hdr|exr|ktx2|png|jpe?g)([?#].*)?$/i.test(raw)) {
    return {
      id: raw,
      source: raw,
      needleValue: raw,
      threeValue: raw,
      type: raw.toLowerCase().includes(".ktx2") ? "ktx2" : "texture",
    };
  }
  console.warn(`Unknown environment "${raw}", using ${DEFAULT_ENVIRONMENT}.`);
  return resolveEnvironment(DEFAULT_ENVIRONMENT);
}

function applyNeedleEngineEnvironment(element, environment) {
  if (!element) return;
  if (!environment?.needleValue) {
    element.removeAttribute("environment-image");
    return;
  }
  element.setAttribute("environment-image", environment.needleValue);
}

function isPmremEnvironmentUrl(url) {
  return /\.ktx2([?#].*)?$/i.test(url) && /pmrem/i.test(url);
}

async function loadThreeEnvironment(scene, renderer, environment) {
  if (!environment || environment.type === "none") {
    scene.environment = null;
    return;
  }

  const pmremGenerator = renderer.isWebGPURenderer ? null : new PMREMGenerator(renderer);
  try {
    if (environment.type === "room") {
      scene.environment = pmremGenerator ? pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture : null;
      return;
    }

    const url = environment.threeValue;
    if (!url) return;
    const lowerUrl = url.toLowerCase();
    if (lowerUrl.includes(".ktx2")) {
      const loader = new KTX2Loader()
        .setTranscoderPath("/three/examples/jsm/libs/basis/")
        .detectSupport(renderer);
      const texture = await loader.loadAsync(url);
      texture.mapping = isPmremEnvironmentUrl(url) ? CubeUVReflectionMapping : EquirectangularReflectionMapping;
      texture.needsUpdate = true;
      scene.environment = texture;
      loader.dispose();
      return;
    }

    const Loader = lowerUrl.includes(".exr") ? await loadExrLoader() : RGBELoader;
    const loader = new Loader();
    const texture = await loader.loadAsync(url);
    texture.mapping = EquirectangularReflectionMapping;
    texture.needsUpdate = true;
    scene.environment = pmremGenerator ? pmremGenerator.fromEquirectangular(texture).texture : texture;
    if (pmremGenerator) texture.dispose?.();
  } catch (err) {
    console.error(`An error occurred loading the ${environment.id} environment map.`, err);
  } finally {
    pmremGenerator?.dispose();
  }
}

function loadHostEnvironment(renderer) {
  if (!hostEnvironmentPromise) {
    const stagingScene = new Scene();
    hostEnvironmentPromise = loadThreeEnvironment(stagingScene, renderer, selectedEnvironment).then(() => {
      hostEnvironmentTexture = stagingScene.environment;
      return hostEnvironmentTexture;
    });
  }
  return hostEnvironmentPromise;
}

async function applyStageLighting(handle, context, stage, generation) {
  const scene = context?.scene || window.scene;
  viewerLighting ||= createViewerLighting({ scene,
    loadEnvironment: () => loadHostEnvironment(context?.renderer || window.renderer),
    isCurrent: () => generation === loadGeneration && currentHydraHandle === handle,
  });
  updateViewportLighting();
  await viewerLighting.apply({ root: handle.scene, stage,
    suppressEnvironment: activeCatalogAsset?.environment === 'none' || selectedEnvironment.type === 'none',
    explicitEnvironment: hasEnvironmentUrlParam,
  });
}

function catalogAssetForUrlPath(urlPath) {
  if (urlPath?.startsWith(location.origin + '/')) urlPath = urlPath.slice(location.origin.length);
  // The USD-WG quickstart opens this enclosed scene from its authored camera.
  if (urlPath === 'https://raw.githubusercontent.com/usd-wg/assets/main/full_assets/StandardShaderBall/standard_shader_ball_scene.usda') {
    return {initialCamera: '/standard_shader_ball_scene/camera'};
  }
  if (!urlPath?.startsWith(testFixtureBaseUrl)) return usdMuseumAssetForUrl(urlPath);
  const root = decodeURIComponent(urlPath.substring(testFixtureBaseUrl.length));
  return testAssetLibrary.find(asset => asset.root === root);
}

function safeLocalStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // localStorage may be blocked in private/cross-origin contexts.
  }
}

function normalizeViewerMode(value) {
  return value === "needle" || value === VIEWER_MODE_NEEDLE_LOADER ? VIEWER_MODE_NEEDLE_LOADER : VIEWER_MODE_THREE;
}

function parseBooleanUrlParam(value) {
  return value === "1" || value === "true" || value === "yes";
}

function hasDebugUrlParam() {
  return diagnosticsMode();
}

function diagnosticsMode() {
  return window.__usdViewerDiagnosticsMode === true || params.has("debug") || navigator.webdriver === true;
}

function updateLoadingByteProgress(loaded, total, label = currentDisplayFilename || "file") {
  if (!(total > 0) || !(loaded >= 0)) return;
  const clampedLoaded = Math.min(loaded, total);
  window.updateLoadingOverlayProgress?.({ loaded: clampedLoaded, total });
  if (messageLog) {
    const percent = Math.round((clampedLoaded / total) * 100);
    messageLog.textContent = `Loading ${label} ${percent}%`;
  }
}

function updateUsdAssetFetchProgress(progress) {assetDownloads.update(progress);}
function resetAssetTransfers() {assetDownloads.reset();}
let simreadyResources = null, compositionWarmupAbort, requestFileLinkLoad;
const requestedTextureResolution=new URL(location.href).searchParams.get('textures') || readRenderSettings().textures;
let textureResolution=['preview','original'].includes(requestedTextureResolution)?requestedTextureResolution:'preview';
async function prepareSimreadyResources(url) {
  simreadyResources=null;
  if(!simreadyLocation(url))return;
  try {simreadyResources=await loadSimreadyResources(url);
    if(url===params.get('file') && !startupPackageAbort.signal.aborted)await startupSimreadyReady;
    else if(window.__usdViewerAssetCacheMode && navigator.serviceWorker?.controller) {
      compositionWarmupAbort=new AbortController();
      await warmSimreadyComposition(simreadyResources,updateUsdAssetFetchProgress,compositionWarmupAbort.signal);
    }
  }
  catch(error){console.warn('SimReady texture resolutions unavailable',error);}
}
function resolveViewerTextureUrl(url) {
  return textureResolution==='original'?url:simreadyResources?.resolveTextureUrl(url) || url;
}
function sparkTexturesEnabled() {
  return (new URLSearchParams(location.search).get('sparkTextures') ?? '1') === '1';
}
function viewerTextureCompressor(renderer) {
  if (window.__usdViewerBuild?.sparkTextures && sparkTexturesEnabled() && (!simreadyResources || textureResolution === 'original')) {
    return createViewerTextureCompressor(renderer, viewerMode === VIEWER_MODE_THREE ? pathTracingTextureSources : undefined);
  }
}
function reloadTextureSettings(setParam) {
  const url = new URL(location.href);
  setParam(url.searchParams);
  history.replaceState(history.state, '', url);
  requestFileLinkLoad({href: url.href, dataset: {force: 'true', name: currentDisplayFilename || filename}, textContent: ''});
}
function showTextureResolution() {
  const host = document.getElementById('usd-texture-controls');
  if (!host) return;
  host.replaceChildren();
  if (simreadyResources?.textureBytes) {
    const label = document.createElement('label'); label.className = 'usd-settings-row'; label.textContent = 'Textures';
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Texture resolution');
    const original = new Option('Original resolution', 'original');
    original.title = `Original texture files: ${formatBytes(simreadyResources.textureBytes)}`;
    select.append(new Option('Preview (up to 512 px)', 'preview'), original);
    select.value = textureResolution;
    select.onchange = () => {
      textureResolution = select.value;
      saveRenderSettings({textures: textureResolution});
      reloadTextureSettings(params => params.set('textures', textureResolution));
    };
    label.append(select); host.append(label);
  }
  const renderer = viewerMode === VIEWER_MODE_NEEDLE_LOADER ? window.needleEngineContext?.renderer : window.renderer;
  if (window.__usdViewerBuild?.sparkTextures && supportsViewerTextureCompression(renderer) && (!simreadyResources || textureResolution === 'original')) {
    const label = document.createElement('label'); label.className = 'usd-settings-row'; label.textContent = 'Compress GPU textures';
    label.dataset.tip = 'Keep original resolution and reduce GPU memory with spark.js.';
    const toggle = document.createElement('input'); toggle.type = 'checkbox'; toggle.checked = sparkTexturesEnabled();
    toggle.onchange = () => reloadTextureSettings(params => {
      if (toggle.checked) params.delete('sparkTextures');
      else params.set('sparkTextures', '0');
    });
    label.append(toggle); host.append(label);
  }
  host.hidden = !host.childElementCount;
}


async function waitForAssetCacheReady() {
  try {
    await Promise.race([
      window.__usdViewerAssetCacheReady,
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
  } catch {
    // Asset caching accelerates diagnostics but must not block diagnostics.
  }
}

function setViewerModeUrlParam(url) {
  url.searchParams.set("viewer", viewerMode === VIEWER_MODE_NEEDLE_LOADER ? "needle" : viewerMode);
}

function setWaitForMaterialsUrlParam(url) {
  if (waitForMaterials) {
    url.searchParams.set("waitForMaterials", "1");
  } else {
    url.searchParams.delete("waitForMaterials");
  }
}

function applyViewerModeUi() {
  document.body.classList.toggle("viewer-mode-three", viewerMode === VIEWER_MODE_THREE);
  document.body.classList.toggle("viewer-mode-needle-loader", viewerMode === VIEWER_MODE_NEEDLE_LOADER);
  for (const button of document.querySelectorAll("[data-viewer-mode]")) {
    const active = button.getAttribute("data-viewer-mode") === viewerMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function applyMaterialLoadPolicyUi() {
  const toggle = document.getElementById("wait-materials-toggle");
  if (toggle instanceof HTMLInputElement) {
    toggle.checked = waitForMaterials;
  }
}
  
if (filename) {
  /** @type {HTMLElement | null} */
  const el = document.querySelector("#container");
  if (el) el.classList.add("have-custom-file");
  // get filename from URL
  setFilenameText(filename,true);
}  

applyViewerModeUi();
applyMaterialLoadPolicyUi();
  
function updateUrl(replaceHistory = false, targetParams) {

  // Workaround for CORS issues: 
  // rewrite GitHub links in the form https://github.com/usd-wg/assets/blob/main/full_assets/ElephantWithMonochord/SoC-ElephantWithMonochord.usdc
  // to the raw version https://raw.githubusercontent.com/usd-wg/assets/main/full_assets/ElephantWithMonochord/SoC-ElephantWithMonochord.usdc
  if (filename.includes("github.com")) {
    filename = filename.replace("github.com", "raw.githubusercontent.com");
    filename = filename.replace("/blob/", "/");
  }
  
  // set quick look link
  let indexOfQuery = filename.indexOf('?');
  let url = filename;
  if (indexOfQuery >= 0)
    url = url.substring(0, indexOfQuery);

  /** @type {HTMLLinkElement | null} */
  const quickLookLink = document.querySelector("a#quick-look-link");
  if (quickLookLink) quickLookLink.href = url;
  
  const currentUrl = targetParams ? projectNavigationUrl(targetParams) : new URL(window.location.href);
  // Only carry the file query parameter when something is actually loaded,
  // otherwise drop it so the URL is not cluttered with an empty "?file=".
  if (filename) {
    currentUrl.searchParams.set("file", filename);
  } else {
    currentUrl.searchParams.delete("file");
  }
  setViewerModeUrlParam(currentUrl);
  setWaitForMaterialsUrlParam(currentUrl);
  if (!replaceHistory) currentUrl.searchParams.delete('download');
  if (replaceHistory) window.history.replaceState(history.state, filename, currentUrl);
  else window.history.pushState({}, filename, currentUrl);
}

if (messageLog) messageLog.textContent = "Initializing...";
if (window.setViewerLoading) window.setViewerLoading(true, { lockClear: true });
const startupFilename = filename, startupGeneration = loadGeneration;
const downloadStartupZip = params.get('download') === 'zip';
let startupLocal = history.state?.usdLocalProject && history.state;
const initPromise = init();
let startupPackagePromise;

console.log("Loading USD Module...");
if (messageLog) messageLog.textContent = "Loading USD Module – this can take a moment...";
if (window.setViewerLoading) window.setViewerLoading(true, { lockClear: true });
// Normalizing a restored document must preserve its Forward history entries.
updateUrl(true);
// A USDZ is self-contained, so its bytes can arrive while OpenUSD and the
// renderer initialize. Pass them to Hydra once, keeping the source URL intact.
if (viewerMode === VIEWER_MODE_THREE && /\.usdz(?:[?#]|$)/i.test(filename) && !activeCatalogAsset?.files?.length) {
  const url = filename.split('?')[0];
  startupPackagePromise = takeStartupPackage(url) || fetchAsset(url,updateUsdAssetFetchProgress,{signal:startupPackageAbort.signal}).then(bytes=>bytes.buffer);
  // Startup can be cancelled before the runtime is ready to consume the bytes.
  void startupPackagePromise.catch(() => {});
}
try {
  Promise.all([viewerUsdReady, initPromise]).then(async ([Usd]) => {
    USD = Usd;
    resolveUsdModuleReady?.(USD);
    updateOpenUsdBuildInfo(USD);
    if (window.setViewerLoading) window.setViewerLoading(false);
    // Automation waits on this flag rather than on visible messages.
    window.__usdViewerRuntimeReady = true;
    if (messageLog) messageLog.innerHTML = '<svg class="log-icon notranslate" translate="no" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Loading done. Drop a USD file and its dependencies to view it, or select a sample above.';
    animate();
    if (startupLocal && loadGeneration === startupGeneration) {
      await restoreLocalRoot(startupLocal);
      startupLocal = undefined;
    } else if (startupFilename && loadGeneration === startupGeneration) {
      console.log("Loading File...");
      if (messageLog) messageLog.textContent = "Loading File " + filename;
      if (window.setViewerLoading) window.setViewerLoading(true);

      // Privacy-safe: send only the file type and the source host — never the
      // full URL, which can carry signed-link tokens or private asset ids.
      let host = "";
      try { host = new URL(filename).hostname; } catch { /* relative/odd URL */ }
      if (!diagnosticsMode()) {
        track('load_url', { method: 'url', type: extOf(filename), host });
      }

      const startupClear = clearStage({ preserveStartupPackage: true });
      const generation = loadGeneration;
      await startupClear;
      if (generation !== loadGeneration) {
        window.usdWorkbench?.setReady();
        return;
      }
      const sourcePath = new URL(document.location).searchParams.get("file");
      const urlPath = sourcePath.split('?')[0];
      const catalogAsset = catalogAssetForUrlPath(urlPath);
      if (catalogAsset?.executable || catalogAsset?.files?.length) {
        await loadCatalogAssetBundle(catalogAsset, filename);
      } else {
        const parts = filename.split('/');
        const displayFilename = parts[parts.length - 1];
        const packagePromise = startupPackagePromise;
        startupPackagePromise = undefined;
        await loadUsdFile(undefined, displayFilename, isGltfFileName(urlPath) ? sourcePath : urlPath, true, undefined, packagePromise);
      }
      if (downloadStartupZip && generation === loadGeneration && ready) {
        void window.usdWorkbench?.downloadZip().catch(error => console.error('ZIP download failed:', error));
      }
    }
    window.usdWorkbench?.setReady();
  }).catch((error) => {
    // Async rejections aren't caught by the surrounding try/catch — surface them.
    startupPackageAbort.abort();
    startupPackagePromise = undefined;
    rejectUsdModuleReady?.(error);
    if (window.setViewerLoading) window.setViewerLoading(false);
    const err = "Failed to load the USD module: " + error;
    console.error(err);
    trackError('usd_module_init', error);
  });
}
catch (error) {
  startupPackageAbort.abort();
  startupPackagePromise = undefined;
  rejectUsdModuleReady?.(error);
  if (window.setViewerLoading) window.setViewerLoading(false);
  if(error.toString().indexOf("SharedArrayBuffer") >= 0) {
    let err = "Your current browser doesn't support SharedArrayBuffer which is required for USD.";
    console.log(error, err);
    if (messageLog) messageLog.textContent = err;
    trackError('unsupported_browser', error, { reason: 'SharedArrayBuffer' });
  }
  else {
    let err = "Your current browser doesn't support USD-for-web. Error during initialization: " + error;
    console.log(err);
    if (messageLog) messageLog.textContent = err;
    trackError('init', error);
  }
}

function viewerExportCreator() {
  const build = window.__usdViewerBuild;
  const viewer = build?.viewerVersion ? `USD Viewer ${build.viewerVersion}` : 'USD Viewer';
  const revision = build?.revision ? ` (${build.revision.slice(0, 12)})` : '';
  const sdk = build?.sdkVersion ? ` / @needle-tools/usd ${build.sdkVersion}` : '';
  return viewer + revision + sdk;
}

// The header owns format selection, progress and saving; every glTF download
// goes through the same exporter regardless of the current viewer mode.
async function exportCurrentGltf({onProgress,signal,textureResolution='original',output='blob',exportChangedPose=false}={}) {
  const generation=loadGeneration;
  track('export_gltf_started',{textures:textureResolution,simready:!!currentHydraHandle});
  try {
    const GLTFExporter=await loadGltfExporter();
    const exporter = new GLTFExporter();
    const creator = viewerExportCreator();
    exporter.register(writer => ({
      afterParse() { writer.json.asset.generator = creator + ' / ' + writer.json.asset.generator; },
    }));
    if(signal?.aborted||generation!==loadGeneration)throw new DOMException('Export cancelled','AbortError');
    const handle=currentHydraHandle;
    const root=nativeGltfRoot||window.usdRoot;
    const nativeSource=handle?null:createGltfPhysicsSource(root);
    const bytes=handle||nativeSource?await (await import('/usd/gltf/simready.js')).exportSimreadyGltf({
      handle:handle||nativeSource.handle,snapshot:nativeSource?await nativeSource.source.readSnapshot():undefined,
      semantics:nativeSource?.semantics,exporter,onProgress,textureResolution,output,signal,
      capturePose:viewerPhysics?.captureExportPose,exportChangedPose})
      :await exporter.parseAsync(root,{binary:true,maxTextureSize:textureResolution==='preview'?512:Infinity});
    if(signal?.aborted||generation!==loadGeneration)throw new DOMException('Export cancelled','AbortError');
    track('export_gltf',{textures:textureResolution,size:bucketBytes(bytes instanceof Blob?bytes.size:bytes.byteLength),simready:!!handle});
    return bytes;
  } catch(error) {if(error.name!=='AbortError')trackError('export_gltf',error);throw error;}
}

function exportCurrentUsdz({exportChangedPose=false, ...options}={}) {
  const handle=currentHydraHandle;
  if(!handle)throw new Error('USD archive export requires an open USD stage.');
  const previews = options.textureResolution === 'preview' && simreadyResources?.previewTextureUrls;
  const urlModifier = previews?.size ? async (url, {method}) => {
    if (method !== 'GET' || !/^https?:\/\/[^?#]+\.(?:png|jpe?g|webp)(?:[?#]|$)/i.test(url)) return;
    const preview = previews.get(url);
    if (!preview || preview === url) return;
    try {
      const response = await fetch(preview, {signal: options.signal});
      if (response.ok) return await response.arrayBuffer();
    } catch {
      options.signal?.throwIfAborted();
    }
  } : undefined;
  return handle.exportUsdz({
    ...options,
    urlModifier,
    creator: viewerExportCreator(),
    bodyTransforms: exportChangedPose ? viewerPhysics?.captureExportPose(true) : undefined,
  });
}

async function shareCurrentAsset({format='gltf',textureResolution='original',signal,onProgress,exportChangedPose=false}={}) {
  track('export_cloud_cta',{mode:hasUploadableAsset()?'upload':'open',format,textures:textureResolution});
  if(!hasUploadableAsset()){window.open(needleCloudBase(),'_blank','noopener');return;}
  const generation=loadGeneration;
  let bytes;
  if(format==='gltf')bytes=await exportCurrentGltf({textureResolution,signal,onProgress,exportChangedPose});
  else {
    bytes=await exportCurrentUsdz({textureResolution,signal,onProgress,exportChangedPose});
    if(format==='zip')bytes=await(await import('/usd/scene/compressArchive.js')).compressArchive(bytes,{signal,onProgress});
  }
  if(signal?.aborted||generation!==loadGeneration)throw new DOMException('Share cancelled','AbortError');
  const basename=cloudUploadBasename(loadedSourceUrl||'',currentDisplayFilename||loadedSourceFilename).replace(/\.[^.]+$/,'');
  const rootFilename=basename+(format==='gltf'?'.glb':'.'+format);
  const buffer=bytes instanceof Blob?await bytes.arrayBuffer():bytes instanceof ArrayBuffer?bytes:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  if(signal?.aborted||generation!==loadGeneration)throw new DOMException('Share cancelled','AbortError');
  try {sessionStorage.setItem('needle_cloud_base',needleCloudBase());}catch{}
  const returnUrl=location.href;
  if(await uploadToNeedleCloud({files:[{relativePath:rootFilename,bytes:buffer}],rootFilename}))location.assign('/cloud-handoff.html?return='+encodeURIComponent(returnUrl));
}

function setAssetDownload(handle,generation,formats=['zip','usdz','gltf']) {
  window.usdWorkbench?.setDownload(()=>({handle,filename:currentDisplayFilename||loadedSourceFilename,
    formats,exportGltf:exportCurrentGltf,exportUsdz:formats.includes('usdz')?exportCurrentUsdz:undefined,
    canExportChangedPose:viewerPhysics?()=>!!viewerPhysics?.simulation:undefined,share:shareCurrentAsset,isCurrent:()=>generation===loadGeneration}));
}

// File → Share USD keeps the Cloud introduction; both actions use the same
// export controller and texture choice as the header's split button.
const exportDialog = document.getElementById('export-dialog');
let exportDialogResolved = false;
function closeExportDialog(via) {
  closeDialogAnimated(exportDialog);
  if(!exportDialogResolved)track('export_dialog_dismissed',{via});
}
document.querySelectorAll('[data-export-gltf]').forEach(button=>button.addEventListener('click',event=>{
  event.preventDefault();
  if(!document.getElementById('container')?.classList.contains('have-custom-file')){
    showTooltip(button,getTooltipText(button),2500);return;
  }
  exportDialogResolved=false;track('open_export_dialog',{file:currentDisplayFilename||undefined});
  openDialogAnimated(exportDialog);
}));
document.getElementById('export-dialog-close-btn')?.addEventListener('click',()=>closeExportDialog('close_button'));
exportDialog?.addEventListener('click',event=>{if(event.target===exportDialog)closeExportDialog('backdrop');});
for(const [id,action] of [['export-download-direct','downloadGltf'],['export-cloud-cta','share']]){
  document.getElementById(id)?.addEventListener('click',event=>{
    event.preventDefault();exportDialogResolved=true;closeExportDialog(action);
    void window.usdWorkbench[action]().catch(error=>{console.error('Export failed:',error);trackError('export_share_dialog',error);});
  });
}

// "Feedback" opens a dialog that posts a message to the Needle team via the
// server-side Discord webhook (POST /api/feedback). The webhook URL is a secret
// held only on the server — this page just sends the message + light context.
const feedbackLinks = Array.from(document.querySelectorAll('[data-open-feedback]'));
const feedbackDialog = document.getElementById('feedback-dialog');
const feedbackDialogCloseBtn = document.getElementById('feedback-dialog-close-btn');
const feedbackForm = document.getElementById('feedback-form');
const feedbackMessage = document.getElementById('feedback-message');
const feedbackEmail = document.getElementById('feedback-email');
const feedbackWebsite = document.getElementById('feedback-website'); // honeypot
const feedbackSubmit = document.getElementById('feedback-submit');
const feedbackStatus = document.getElementById('feedback-status');

let feedbackSending = false;
// True once the form was successfully sent, so closing afterwards isn't counted
// as an abandonment.
let feedbackResolved = false;

function setFeedbackStatus(text, kind) {
  if (!feedbackStatus) return;
  feedbackStatus.textContent = text || '';
  feedbackStatus.classList.toggle('is-error', kind === 'error');
  feedbackStatus.classList.toggle('is-success', kind === 'success');
}

function openFeedbackDialog() {
  feedbackResolved = false;
  track('open_feedback', { file: currentDisplayFilename || undefined });
  setFeedbackStatus('');
  openDialogAnimated(feedbackDialog);
  // Defer focus until the dialog is painted.
  window.requestAnimationFrame(() => feedbackMessage && feedbackMessage.focus());
}

function closeFeedbackDialog(via) {
  // Count an abandonment only if the dialog is actually open, the user typed a
  // message, and it wasn't sent. We report the length (not the text) — content
  // the user chose not to send must not leak into analytics.
  const wasOpen = feedbackDialog && feedbackDialog.classList.contains('is-open');
  if (wasOpen && !feedbackResolved) {
    const chars = (feedbackMessage?.value || '').trim().length;
    if (chars > 0) {
      track('feedback_dismiss', {
        via: via || 'unknown',
        chars,
        has_email: !!(feedbackEmail?.value || '').trim(),
      });
    }
  }
  closeDialogAnimated(feedbackDialog);
}

if (feedbackLinks.length) {
  feedbackLinks.forEach((feedbackLink) => feedbackLink.addEventListener('click', (evt) => {
    evt.preventDefault();
    closeHeaderOverflowMenu();
    openFeedbackDialog();
  }));
}
if (feedbackDialogCloseBtn) feedbackDialogCloseBtn.addEventListener('click', () => closeFeedbackDialog('close_button'));
if (feedbackDialog) feedbackDialog.addEventListener('click', (event) => {
  if (event.target === feedbackDialog) closeFeedbackDialog('backdrop');
});

if (feedbackForm) {
  feedbackForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (feedbackSending) return;

    const message = (feedbackMessage?.value || '').trim();
    if (!message) {
      setFeedbackStatus('Please enter a message.', 'error');
      feedbackMessage && feedbackMessage.focus();
      return;
    }

    feedbackSending = true;
    if (feedbackSubmit) feedbackSubmit.disabled = true;
    setFeedbackStatus('Sending…');

    const body = {
      message,
      email: (feedbackEmail?.value || '').trim(),
      website: feedbackWebsite?.value || '', // honeypot — should be empty
      pageUrl: location.href,
      file: currentDisplayFilename || '',
      userAgent: navigator.userAgent,
    };

    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        let msg = 'Could not send feedback. Please try again later.';
        try {
          const data = await res.json();
          if (data && data.error) msg = data.error;
        } catch {
          // non-JSON error body — keep the generic message
        }
        throw new Error(msg);
      }
      feedbackResolved = true; // sent — closing now is not an abandonment
      track('feedback_submit', { has_email: !!body.email, file: currentDisplayFilename || undefined });
      setFeedbackStatus('Thanks! Your feedback was sent.', 'success');
      feedbackForm.reset();
      window.setTimeout(() => closeFeedbackDialog(), 1500);
    } catch (err) {
      // Surface the failure to the user; never pretend it succeeded.
      trackError('feedback_submit', err);
      setFeedbackStatus(err && err.message ? err.message : 'Could not send feedback.', 'error');
    } finally {
      feedbackSending = false;
      if (feedbackSubmit) feedbackSubmit.disabled = false;
    }
  });
}

function arrayFromUsdVector(vector) {
  if (!vector) return [];
  try { return Array.from({ length: vector.size() }, (_, index) => vector.get(index)); }
  finally { vector.delete?.(); }
}

function updateBackdrop(renderer) {
  if (!renderer) return;
  const color = backdropColor.getHex();
  const {toneMapping, toneMappingExposure} = renderer;
  const state = backdropState.get(renderer);
  if (state?.color === color && state.toneMapping === toneMapping && state.toneMappingExposure === toneMappingExposure) return;
  backdropState.set(renderer, {color, toneMapping, toneMappingExposure});
  // Classic WebGL already converts its clear color without tone mapping.
  const clear = renderer.isWebGLRenderer ? backdropColor : counterToneMapBackdrop(backdropColor, toneMapping, toneMappingExposure);
  renderer.setClearColor(clear, 1);
}

function applyViewerBackground(context = window.needleEngineContext) {
  document.body.dataset.background = backgroundChoice;
  backdropColor.setStyle(getComputedStyle(window.usdWorkbench?.viewport || document.body).backgroundColor);
  updateBackdrop(window.renderer);
  updateBackdrop(context?.renderer);
}

function showUsdBackground() {
  const container = document.getElementById('usd-background-controls');
  if (!container) return;
  container.replaceChildren(); container.hidden = false;
  const label = document.createElement('label'); label.className='usd-settings-row'; label.textContent = 'Background ';
  const select = document.createElement('select'); select.setAttribute('aria-label', 'Background');
  for (const [value, text] of [['theme', 'Theme'], ['light', 'Light'], ['dark', 'Dark']]) {
    const option = document.createElement('option'); option.value = value;
    option.textContent = text;
    option.selected = backgroundChoice === value; select.appendChild(option);
  }
  select.addEventListener('change', () => {
    backgroundChoice = select.value; applyViewerBackground();
    const url = new URL(location.href);
    if (backgroundChoice === 'theme') url.searchParams.delete('background');
    else url.searchParams.set('background', backgroundChoice);
    history.replaceState(history.state, '', url);
  });
  label.appendChild(select); container.appendChild(label);
}

function showUsdDetail(stage, handle) {
  const container = document.getElementById('usd-detail-controls');
  if (!container) return;
  container.replaceChildren(); container.hidden = true;
  if (!handle?.setComplexity || !handle.driver?.GetComplexity) return;
  const label = document.createElement('label'); label.className='usd-settings-row'; label.textContent = 'Detail ';
  const select = document.createElement('select'); select.setAttribute('aria-label', 'USD detail');
  const levels = [['low', 'Low', 1], ['medium', 'Medium', 1.1], ['high', 'High', 1.2], ['very-high', 'Very high', 1.3]];
  // Only offer Adaptive when the runtime implements limit-surface tessellation.
  const supportsAdaptive = typeof handle.driver.GetAdaptiveSubdivision === 'function';
  if (supportsAdaptive) levels.push(['adaptive', 'Adaptive', null]);
  const current = handle.driver.GetComplexity();
  let selected = supportsAdaptive && handle.driver.GetAdaptiveSubdivision()
    ? 'adaptive'
    : levels.find(([, , value]) => value !== null && Math.abs(current - value) < 1e-5)?.[0];
  if (!selected) { selected = String(current); levels.push([selected, selected, current]); }
  for (const [value, title] of levels) {
    const option = document.createElement('option'); option.value = value; option.textContent = title;
    option.selected = value === selected; select.appendChild(option);
  }
  select.addEventListener('change', async () => {
    const controls = document.querySelectorAll('#usd-detail-controls select, #usd-variant-controls select');
    controls.forEach(control => { control.disabled = true; });
    const generation = loadGeneration;
    try {
      viewerPhysics?.dispose(); setViewerPhysics(null);
      await handle.setComplexity(select.value);
      if (generation !== loadGeneration || currentHydraHandle !== handle) return;
      selected = select.value;
      complexity = selected;
      saveRenderSettings({detail: selected});
      const url = new URL(location.href); url.searchParams.set('complexity', selected);
      history.replaceState(history.state, '', url);
      await applyStageLighting(handle, window.needleEngineContext, stage, generation);
      const physics = await setupViewerPhysics(handle, window.needleEngineContext, window.camera, window._controls, () => generation === loadGeneration && currentHydraHandle === handle, options.physics);
      if (generation !== loadGeneration || currentHydraHandle !== handle) { physics?.dispose(); return; }
      setViewerPhysics(physics);
    } catch (error) { select.value = selected; console.error('Failed to change USD detail', error); }
    finally { controls.forEach(control => { control.disabled = false; }); }
  });
  label.appendChild(select); container.appendChild(label); container.hidden = false;
}

async function showUsdVariants(stage, handle) {
  const container = document.getElementById('usd-variant-controls');
  if (!container) return;
  container.replaceChildren(); container.hidden = true;
  if (!stage?.Traverse || !handle?.editStage) return;
  const variants = stageVariants(stage).map(variant => ({...variant, selected:variant.selection}));
  const requested = new URL(location.href).searchParams.get('stageVariant');
  for (const variant of variants) {
    const parts = requested?.includes('|') ? requested.split('|') : null;
    const requestedChoice = parts ? (parts[0] === variant.path && parts[1] === variant.setName ? parts[2] : null) : requested;
    if (requestedChoice && variant.choices.includes(requestedChoice) && requestedChoice !== variant.selected) {
      await setVariant(handle, variant.path, variant.setName, requestedChoice);
      variant.selected = requestedChoice;
    }
    const label = document.createElement('label'); label.textContent = variant.setName + ' ';
    const select = document.createElement('select');
    select.setAttribute('aria-label', variant.setName);
    select.dataset.usdVariantSet = variant.setName;
    for (const choice of variant.choices) {
      const option = document.createElement('option'); option.value = choice; option.textContent = choice;
      option.selected = choice === variant.selected; select.appendChild(option);
    }
    select.addEventListener('change', async () => {
      const controls = document.querySelectorAll('#usd-detail-controls select, #usd-variant-controls select');
      controls.forEach(control => { control.disabled = true; });
      const generation = loadGeneration;
      try {
        viewerPhysics?.dispose(); setViewerPhysics(null);
        await setVariant(handle, variant.path, variant.setName, select.value);
        if (generation !== loadGeneration || currentHydraHandle !== handle) return;
        await applyStageLighting(handle, window.needleEngineContext, stage, generation);
        const physics = await setupViewerPhysics(handle, window.needleEngineContext, window.camera, window._controls, () => generation === loadGeneration && currentHydraHandle === handle, options.physics);
        if (generation !== loadGeneration || currentHydraHandle !== handle) { physics?.dispose(); return; }
        setViewerPhysics(physics);
        const url = new URL(location.href);
        url.searchParams.set('stageVariant', [variant.path, variant.setName, select.value].join('|'));
        history.replaceState(history.state, '', url);
        await suiteControls?.refresh();
      } catch (error) { console.error('Failed to change USD variant', error); }
      finally { controls.forEach(control => { control.disabled = false; }); }
    });
    label.appendChild(select); container.appendChild(label);
  }
  container.hidden = variants.length === 0;
}

async function clearStage({ clearNeedleEngine = false, preserveStartupPackage = false, preserveView = false, replacing = false } = {}) {
  openingArchive?.abort();
  openingGltf?.abort();
  if (!preserveStartupPackage) {
    reloadView = preserveView ? captureView() : undefined;
    startupPackageAbort.abort();
    startupPackagePromise = undefined;
  }
  apiExampleAbort?.abort(); apiExampleAbort = null;
  compositionWarmupAbort?.abort();compositionWarmupAbort=null;
  openingFrame?.abort();
  const retiring = ++loadGeneration;
  // Disposing the stage resets the authored camera before removing its meshes.
  // A frame in that interval would draw the old project from the free camera.
  deferRenderGeneration = retiring;
  // Revoke the Files pane's stage listener before the Hydra handle is disposed.
  if (!replacing) window.usdWorkbench?.finishPanelReplacement();
  window.usdWorkbench?.code.show(null, replacing);
  viewportInteraction?.clear();
  const remove = replacing ? window.usdWorkbench?.retainPanelElement : undefined;
  suiteControls?.dispose(remove); suiteControls = null; window.usdStagePanel = null;
  window.usdWorkbench?.setStage(null);
  ready = false;
  viewerPhysics?.dispose(remove); setViewerPhysics(null);
  viewerLighting?.dispose(); viewerLighting = null;
  const variantControls = document.getElementById('usd-variant-controls');
  if (variantControls) { variantControls.replaceChildren(); variantControls.hidden = true; }
  await showViewportHelpers(window.usdWorkbench?.containers.helpers, null);
  const detailControls = document.getElementById('usd-detail-controls');
  if (detailControls) { detailControls.replaceChildren(); detailControls.hidden = true; }
  const textureControls=document.getElementById('usd-texture-controls');
  if(textureControls){textureControls.replaceChildren();textureControls.hidden=true;}
  simreadyResources=null;
  const backgroundControls = document.getElementById('usd-background-controls');
  if (backgroundControls) { backgroundControls.replaceChildren(); backgroundControls.hidden = true; }

  const handle = currentHydraHandle;
  window.usdWorkbench?.setDownload(null);
  currentHydraHandle = null;
  window.usdHydra = undefined;
  window.driver = undefined;
  window.usdStage = undefined;
  window.renderInterface = undefined;
  window.needleEngineContext = undefined;
  pendingHydraFiles = [];
  needleLoaderFiles = [];
  nativeGltfMixers = [];

  try {
    await handle?.dispose?.();
  } catch (error) {
    console.warn("Failed to dispose Hydra handle", error);
  }

  try {
    if (clearNeedleEngine && needleEngineElement) {
      // Do not do this for normal file switches: changing <needle-engine src>
      // performs scene cleanup while keeping the renderer/context alive. Emptying
      // src also lets a same-file settings change trigger a fresh Engine load.
      needleEngineElement.setAttribute("src", "");
    }
  } catch (error) {
    console.warn("Failed to clear Needle Engine scene", error);
  }

  try {
    disposeNativeGltfRoot();
  } catch (error) {
    console.warn("Failed to dispose native glTF scene", error);
  }

  if (!preserveStartupPackage) resetAssetTransfers();
  // A new model is being loaded — drop any previously captured upload set.
  capturedFiles = [];
  localProject = undefined;
  if (!replacing) remoteProject = undefined;
  capturedRootFilename = null;
  loadedSourceUrl = null;
  loadedSourceFilename = null;

  activeCatalogAsset = null;
  if (window.scene) window.scene.environment = hostEnvironmentTexture;
  window.usdRoot.clear();
  if (deferRenderGeneration === retiring) deferRenderGeneration = undefined;
  window.usdRoot.rotation.set(0, 0, 0);
  
  // Clear console output when stage is cleared
  if (window.clearMessageLog) {
    window.clearMessageLog();
  }
}

function disposeMaterial(material) {
  if (!material) return;
  const materials = Array.isArray(material) ? material : [material];
  for (const item of materials) {
    for (const value of Object.values(item)) {
      if (value && typeof value === "object" && typeof value.dispose === "function" && value.isTexture) {
        value.dispose();
      }
    }
    item.dispose?.();
  }
}

function disposeNativeGltfRoot() {
  if (!nativeGltfRoot) return;
  if (nativeGltfRootOwnedByNeedle) {
    nativeGltfRoot = null;
    nativeGltfRootOwnedByNeedle = false;
    return;
  }
  nativeGltfRoot.traverse?.(object => {
    object.geometry?.dispose?.();
    disposeMaterial(object.material);
  });
  nativeGltfRoot.parent?.remove?.(nativeGltfRoot);
  nativeGltfRoot = null;
}

function addPath(root, path) {
    const files = USD.FS_readdir(path);
    for (const file of files) {
      // skip self and parent
      if (file === "." || file === "..") continue;
      const newPath = path + file + "/";
      const data = USD.FS_analyzePath(path + file + "/");
      if (data.object.node_ops.readdir) {
        // default directories we're not interested in
        if (newPath == "/dev/" || newPath == "/proc/" || newPath== "/home/" || newPath== "/tmp/" || newPath== "/usd/") continue;
        root[file] = {};
        addPath(root[file], newPath);
      }
      else {
        root[file] = data;
      }
    }
}

function toHydraFile(file, path) {
  const hydraPath = (path || file.name).replace(/^\/+/, "");
  try {
    Object.defineProperty(file, "path", {
      value: hydraPath,
      configurable: true,
    });
  } catch {
    file.path = hydraPath;
  }
  return file;
}

async function waitMaybeAsync(value) {
  return value && typeof value.then === "function" ? await value : value;
}

function isSimreadySource(path) {
  return /(?:^|\/)simready_usd\//i.test(path || '') || !!(path && assetSourceLinks(path, location.href)?.simreadyPath);
}

function initialIncludedPurposes(path, sessionPurpose = readSessionPurpose()) {
  return sessionPurpose ?? (isSimreadySource(path) ? ['default', 'render'] : activeCatalogAsset?.includedPurposes);
}

async function ensureNeedleEngineLoader() {
  const engine = await import("@needle-tools/engine");
  if (!needleEngineSimreadyPlugin) {
    needleEngineSimreadyPlugin = {name: 'SimReady', onImport: registerSimreadyLoader};
    engine.addCustomExtensionPlugin(needleEngineSimreadyPlugin);
  }
  if (!removeNeedleEngineUsdPlugin) {
    removeNeedleEngineUsdPlugin = await addPluginForNeedleEngine({
      waitForMaterials,
      complexity: complexity ?? activeCatalogAsset?.complexity ?? DEFAULT_DETAIL,
      autoPlay: true,
      getFiles: () => needleLoaderFiles,
      getRasterShadows: () => !useCameraLight(),
      getScenePrimitiveLightIntensityScale: () => activeCatalogAsset?.scenePrimitiveLightIntensityScale ?? 1,
      ktx2TranscoderPath: "/three/examples/jsm/libs/basis/",
      onAssetFetchProgress: updateUsdAssetFetchProgress,
      resolveTextureUrl: resolveViewerTextureUrl,
      getMaxTextureSize: () => simreadyResources && textureResolution!=='original'?512:undefined,
      createTextureCompressor: viewerTextureCompressor,
      getComplexity: () => complexity ?? activeCatalogAsset?.complexity ?? DEFAULT_DETAIL,
      getIncludedPurposes: initialIncludedPurposes,
    });
  }
  if (!needleEngineElement) {
    needleEngineElement = document.createElement("needle-engine");
    needleEngineElement.className = "usd-viewer-needle-engine";
    // Docking and compact layouts can reparent the live viewport. This viewer
    // retains its Needle context across those moves; clearing a file still
    // disposes its Hydra handle and clears src through clearStage().
    needleEngineElement.setAttribute("keep-alive", "true");
    needleEngineElement.setAttribute("camera-controls", "true");
    needleEngineElement.setAttribute("auto-rotate", "false");
    if (diagnosticsMode()) needleEngineElement.setAttribute("no-telemetry", "true");
    needleEngineElement.setAttribute("autoplay", "");
    needleEngineElement.setAttribute("contactshadows", "0.7");
    needleEngineElement.setAttribute("background-color", "rgba(0,0,0,0)");
    // Select fallback illumination after inspecting the loaded USD stage.
    applyNeedleEngineEnvironment(needleEngineElement, resolveEnvironment('none'));
    needleEngineElement.addEventListener("loadstart", () => {
      ready = false;
      // Supply Needle's supported custom loading element in the actual render
      // root. The workbench already owns progress/cancellation; its own loader
      // must not be covered by a second poster or completion fade.
      const root = needleEngineElement.shadowRoot || needleEngineElement;
      if (!root.querySelector('[data-usd-loading-style]')) {
        const style = document.createElement('style');
        style.dataset.usdLoadingStyle = '';
        style.textContent = '.loading { display: none !important; }';
        root.appendChild(style);
      }
      if (!root.querySelector('.loading')) {
        const loadingView = document.createElement('div');
        loadingView.className = 'loading';
        loadingView.style.setProperty('display', 'none', 'important');
        loadingView.setAttribute('aria-hidden', 'true');
        root.appendChild(loadingView);
      }
    });
    needleEngineElement.addEventListener("progress", event => {
      const progress = event.detail?.totalProgress01;
      if (typeof progress === "number") {
        window.updateLoadingOverlayProgress?.({ ratio: progress });
        if (messageLog) {
          messageLog.textContent = `Loading ${currentDisplayFilename || "file"} ${Math.round(progress * 100)}%`;
        }
      }
    });
    needleEngineElement.addEventListener("drop", dropHandler);
    needleEngineElement.addEventListener("dragover", dragOverHandler);
    (window.usdWorkbench?.viewport || document.body).appendChild(needleEngineElement);
  }
  needleEngineElement.setAttribute("auto-fit", reloadView ? "false" : "true");
  return needleEngineElement;
}

function sourceForNeedleEngine(path, filesForHydra) {
  if (!filesForHydra?.length) return path;
  const rootFile = filesForHydra[0];
  return rootFile?.path || path || rootFile?.name || "";
}

async function waitForNeedleHydraHandle(context) {
  const started = performance.now();
  let handle = null;
  while (!handle && performance.now() - started < 10_000) {
    handle = getHydraHandleFromNeedleEngineAsset(context?.scene);
    if (handle) break;
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  return handle;
}

function cameraFitOffset() {
  const offset = new Vector3(
    numberUrlParam("cameraX", 0),
    numberUrlParam("cameraY", 7),
    numberUrlParam("cameraZ", 7),
  );
  if (offset.lengthSq() <= 0) {
    offset.set(0, 7, 7);
  }
  return offset;
}

function numberUrlParam(name, fallback) {
  const value = Number(params.get(name));
  return Number.isFinite(value) ? value : fallback;
}

async function waitForNeedleHydraReady(handle, timeoutMs = 15000) {
  const promise = handle?.ready?.();
  if (!promise || typeof promise.then !== "function") return;
  let timedOut = false;
  let timeout = 0;
  await Promise.race([
    promise,
    new Promise(resolve => {
      timeout = setTimeout(() => {
        timedOut = true;
        resolve(undefined);
      }, timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout));
  if (timedOut) {
    console.warn(`Needle Engine USD readiness is still pending after ${timeoutMs}ms; continuing loader readiness.`);
  }
}

function fitNeedleCamera(context) {
  let fitted = false;
  context?.scene?.traverse(object => {
    if (fitted) return;
    for (const component of object.userData?.components || []) {
      if (typeof component.fitCamera === 'function' && component.controls?.object === context.mainCamera) {
        // Immediate: a later fit by the user (F, selection) must not be overridden by an animation.
        component.fitCamera({ immediate: true });
        fitted = true;
        return;
      }
    }
  });
}

// Bounds of the geometry that is currently shown, or null when nothing is.
function visibleSceneBounds(scene) {
  const bounds = new Box3();
  const part = new Box3();
  scene?.updateMatrixWorld?.();
  scene?.traverseVisible?.(object => {
    const geometry = object.geometry;
    if (!geometry || !(object.isMesh || object.isPoints || object.isLine)) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox?.();
    if (!geometry.boundingBox || geometry.boundingBox.isEmpty()) return;
    bounds.union(part.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld));
  });
  return bounds.isEmpty() ? null : bounds;
}

function sameBounds(a, b) {
  if (!a || !b) return a === b;
  const tolerance = 1e-3 * Math.max(a.min.distanceTo(a.max), b.min.distanceTo(b.max), 1e-6);
  return a.min.distanceTo(b.min) <= tolerance && a.max.distanceTo(b.max) <= tolerance;
}

async function loadNeedleEngineFile(filename, path, filesForHydra, generation) {
  const element = await ensureNeedleEngineLoader();
  if (generation !== loadGeneration) return null;
  needleLoaderFiles = filesForHydra || [];
  const source = sourceForNeedleEngine(path, filesForHydra);
  if (!source) throw new Error("Needle Engine USD load requires a source path");
  // Different dropped files can share a path. The element skips an unchanged src.
  if (element.getAttribute('src') === source) element.setAttribute('src', '');
  applyNeedleEngineEnvironment(element, resolveEnvironment('none'));

  const loadPromise = new Promise((resolve, reject) => {
    const cleanup = () => {
      element.removeEventListener("loadfinished", onLoadFinished);
      element.removeEventListener("error", onError);
    };
    const onLoadFinished = event => {
      cleanup();
      resolve(event.detail || { context: element.context, loadedFiles: [] });
    };
    const onError = event => {
      cleanup();
      reject(event.detail || new Error("Needle Engine failed to load " + source));
    };
    element.addEventListener("loadfinished", onLoadFinished, { once: true });
    element.addEventListener("error", onError, { once: true });
  });

  element.setAttribute("src", source);
  const loadDetail = await loadPromise;
  const context = loadDetail?.context || element.context;
  if (generation !== loadGeneration) return null;
  applyAgXToneMapping(context?.renderer);
  applyViewerBackground(context);

  const handle = await waitForNeedleHydraHandle(context);
  if (!handle) throw new Error("Needle Engine loaded " + filename + " without creating a USD Hydra handle");

  await waitForNeedleHydraReady(handle);
  if (activeCatalogAsset?.environment === 'none') {
    let hasDome = false;
    context.scene?.traverse(object => { if (object.userData?.usdTypeName === 'DomeLight') hasDome = true; });
    if (!hasDome && context.scene) context.scene.environment = null;
  }
  if (waitForMaterials) {
    await handle.materialsReady?.();
  } else if (!reloadView) {
    // Needle Engine fits the camera when the file finishes loading. Meshes whose
    // materials are still compiling (MaterialX) are hidden then, so that fit can
    // find nothing. Fit again once they show, unless the view has changed since
    // or the shown content is the same as at load.
    const camera = context?.mainCamera;
    camera?.updateMatrixWorld();
    const loadedView = camera?.matrixWorld.clone();
    const loadedBounds = visibleSceneBounds(context?.scene);
    void handle.materialsReady?.().then(() => {
      if (generation !== loadGeneration || !camera || !loadedView) return;
      camera.updateMatrixWorld();
      const unchanged = camera.matrixWorld.elements.every((value, index) => Math.abs(value - loadedView.elements[index]) < 1e-6);
      if (unchanged && !sameBounds(loadedBounds, visibleSceneBounds(context.scene))) fitNeedleCamera(context);
    }, err => {
      console.warn("Needle Engine USD materials finished with errors", err);
    });
  }
  if (generation !== loadGeneration) {
    await handle.dispose?.();
    return null;
  }
  return { handle, context };
}

async function loadNativeNeedleEngineGltf(filename, path, generation) {
  const element = await ensureNeedleEngineLoader();
  applyNeedleEngineEnvironment(element, selectedEnvironment);
  needleLoaderFiles = [];

  const loadPromise = new Promise((resolve, reject) => {
    const cleanup = () => {
      element.removeEventListener("loadfinished", onLoadFinished);
      element.removeEventListener("error", onError);
    };
    const onLoadFinished = event => {
      cleanup();
      resolve(event.detail || { context: element.context, loadedFiles: [] });
    };
    const onError = event => {
      cleanup();
      reject(event.detail || new Error("Needle Engine failed to load " + path));
    };
    element.addEventListener("loadfinished", onLoadFinished, { once: true });
    element.addEventListener("error", onError, { once: true });
  });

  element.setAttribute("src", path);
  const loadDetail = await loadPromise;
  const context = loadDetail?.context || element.context;
  if (generation !== loadGeneration) return null;
  applyAgXToneMapping(context?.renderer);
  applyViewerBackground(context);
  return {context, asset: loadDetail.loadedFiles?.[0]?.file ?? context.scene};
}

async function loadThreeGltf(path, generation) {
  const GLTFLoader = await loadGltfLoader();
  if (generation !== loadGeneration) return null;
  const loader = registerSimreadyLoader(new GLTFLoader());
  loader.setCrossOrigin?.("anonymous");
  return new Promise((resolve, reject) => {
    loader.load(
      path,
      resolve,
      event => {
        if (!event.lengthComputable) return;
        updateLoadingByteProgress(event.loaded, event.total, currentDisplayFilename || "glTF");
      },
      reject,
    );
  });
}

async function loadNativeGltfFile(filename, path) {
  setFilenameText(path,true);
  ready = false;
  const generation = loadGeneration;

  loadedSourceUrl = path;
  loadedSourceFilename = filename;

  const containerEl = document.querySelector("#container");
  if (containerEl) containerEl.classList.add("have-custom-file");
  if (window.showLoadingOverlay) window.showLoadingOverlay(filename);
  if (window.setViewerLoading) window.setViewerLoading(true);

  try {
    await window.usdWorkbench?.prepareStage();
    if (generation !== loadGeneration) return;
    if (viewerMode === VIEWER_MODE_NEEDLE_LOADER) {
      const loaded = await loadNativeNeedleEngineGltf(filename, path, generation);
      if (!loaded || generation !== loadGeneration) return;
      const {context, asset} = loaded;
      nativeGltfRoot = asset.scene || asset;
      nativeGltfRootOwnedByNeedle = true;
      window.needleEngineContext = context;
      if (reloadView) restoreOrbit(reloadView, context);
      window.usdHydra = undefined;
      window.driver = undefined;
      window.usdStage = undefined;
      window.renderInterface = undefined;
      const source = createGltfPhysicsSource(asset);
      if (source) {
        const configuration = options.physics === false ? false : {...options.physics, source: source.source};
        const physics = await setupViewerPhysics(source.handle, context, window.camera, window._controls,
          () => generation === loadGeneration, configuration);
        if (generation !== loadGeneration) { physics?.dispose(); return; }
        setViewerPhysics(physics);
      }
    } else {
      const gltf = await loadThreeGltf(path, generation);
      if (generation !== loadGeneration) return;
      nativeGltfRoot = gltf.scene || new Group();
      window.usdRoot.add(nativeGltfRoot);
      nativeGltfMixers = (gltf.animations || []).length ? [new AnimationMixer(nativeGltfRoot)] : [];
      for (const clip of gltf.animations || []) {
        nativeGltfMixers[0]?.clipAction(clip).play();
      }
      if (reloadView) restoreOrbit(reloadView);
      else fitCameraToSelection(window.camera, window._controls, [nativeGltfRoot]);
      const environment = await loadHostEnvironment(window.renderer);
      if (generation !== loadGeneration) return;
      window.scene.environment = environment;
      const source = createGltfPhysicsSource(gltf);
      if (source) {
        const configuration = options.physics === false ? false : {...options.physics, source: source.source};
        const physics = await setupViewerPhysics(source.handle, null, window.camera, window._controls,
          () => generation === loadGeneration, configuration);
        if (generation !== loadGeneration) { physics?.dispose(); return; }
        setViewerPhysics(physics);
      }
      window.needleEngineContext = undefined;
      window.usdHydra = undefined;
      window.driver = undefined;
      window.usdStage = undefined;
      window.renderInterface = undefined;
    }

    if (generation !== loadGeneration) return;
    ready = true;
    setAssetDownload(nativeGltfRoot||window.usdRoot,generation,['gltf']);

    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    if (messageLog) messageLog.textContent = "";
  } catch (err) {
    if (generation !== loadGeneration) return;
    console.error("Failed to load glTF file:", err);
    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    ready = false;
    const current = generation === loadGeneration;
    const info = current ? await classifyLoadError(path, filename) : null;
    trackError('gltf_load', err, { type: extOf(filename), name: safeName(filename), status: info?.status });
    // A local File -> Open can replace this load while its HTTP probe awaits.
    if (info && generation === loadGeneration && window.showLoadError) window.showLoadError(info.message);
  }
}

async function openCodeRoot(source, files) {
  const file = source.file;
  // Catalog files also have a public URL. Use normal viewer navigation for
  // addressable layers so the selected stage can be bookmarked and reloaded.
  if (source.url || (!file && loadedSourceUrl)) {
    const sourceUrl = source.url || new URL(source.path, new URL(loadedSourceUrl, location.href)).href;
    remoteProject?.urls.add(sourceUrl);
    const url = projectNavigationUrl([['file', sourceUrl]]);
    return requestFileLinkLoad({href: url.href, dataset: {name: source.label}});
  }
  if (!file || !files?.includes(file)) return;

  const generation = loadGeneration;
  const project = localProject || await rememberLocalProject(files);
  if (generation !== loadGeneration) return;
  localProject = project;
  return requestFileLinkLoad({href:projectNavigationUrl([]).href, local:{usdLocalProject:project.id,usdLocalRoot:file.path}});
}

async function rememberLocalProject(files, id) {
  const entries = files.map(file=>({file,path:file.path}));
  return {id:id ?? await saveLocalProject(entries), files:entries};
}

async function restoreLocalRoot(state) {
  if (localProject?.id !== state.usdLocalProject) {
    const generation = loadGeneration;
    let files;
    try { files = await loadLocalProject(state.usdLocalProject); }
    catch (error) {
      if (generation !== loadGeneration) return;
      await clearStage();
      filename = '';
      setFilenameText('');
      document.querySelector('#container')?.classList.remove('have-custom-file');
      window.setViewerLoading?.(false);
      window.showLoadError?.('Local files are unavailable. Open the folder again.');
      return;
    }
    if (generation !== loadGeneration) return;
    const entries = files.map(({file,path})=>droppedFileToEntry(file,'/'+path.replace(/^\/+/,'')));
    return handleFilesystemEntries(entries,state);
  }
  const project = localProject;
  const {file,path:rootPath} = project.files.find(entry=>entry.path===state.usdLocalRoot);
  const files = project.files.map(entry=>entry.file);
  const uploadFiles = capturedFiles;
  window.showLoadingOverlay?.(rootPath);
  const clearing = clearStage({replacing:true});
  const generation = loadGeneration;
  await clearing;
  if (generation !== loadGeneration) return;
  capturedFiles = uploadFiles;
  capturedRootFilename = rootPath;
  localProject = project;
  filename = '';
  const path = '/' + rootPath;
  const slash = path.lastIndexOf('/');
  await loadUsdFile(path.slice(0, slash + 1), path.slice(slash + 1), path, true,
    [file, ...files.filter(other => other !== file)]);
}

async function loadUsdFile(directory, filename, path, isRootFile = true, filesForHydra = undefined, packagePromise = undefined) {
  setFilenameText(directory === undefined ? path : filename, directory === undefined);
  if (debugFileHandling) console.warn("loading " + path, isRootFile, directory, filename);
  ready = false;
  const generation = loadGeneration;
  window.showLoadingOverlay?.(filename);
  const rootUrl = directory === undefined && path ? new URL(path, location.href).href : undefined;
  if (isRootFile) {
    if (!rootUrl) remoteProject = undefined;
    else if (!remoteProject?.urls.has(rootUrl)) remoteProject = createRemoteFileProject(rootUrl);
    const catalog = rootUrl && catalogAssetForUrlPath(path);
    const inventory = createLoadingFileInventory(remoteProject, rootUrl, filesForHydra, catalog?.files?.map(file => testFixtureUrl(file)));
    window.usdWorkbench?.code.beginLoadingFiles(inventory);
  }
  await prepareSimreadyResources(path);
  await window.usdWorkbench?.prepareStage();
  if (generation !== loadGeneration) return;

  // Remember a URL/sample source (no directory) so "Upload to Needle Cloud" can
  // re-fetch it — drag-drop loads are captured separately in loadFile.
  if (isRootFile && directory === undefined && path) {
    activeCatalogAsset = catalogAssetForUrlPath(path);
    loadedSourceUrl = path;
    loadedSourceFilename = filename;
  }

  // should be loaded last
  if (!isRootFile) return;

  // A file is now loaded — hide the drop hint (covers drag-drop, which otherwise
  // never sets this) and show the centered loading overlay.
  const containerEl = document.querySelector("#container");
  if (containerEl) containerEl.classList.add("have-custom-file");
  if (window.showLoadingOverlay) window.showLoadingOverlay(filename);

  let handle = null;
  let needleContext = null;
  let wrappedRoot;
  const initialCamera = reloadView ? reloadView.authored : activeCatalogAsset?.initialCamera;
  const sessionPurpose = readSessionPurpose();
  // Upload only what the opening shot sees. Rendering the free camera while Hydra
  // composes a tour can allocate textures for every gallery before the first frame.
  if (viewerMode === VIEWER_MODE_THREE) deferRenderGeneration = generation;
  try {
    if (rootUrl && isGltfFileName(path)) {
      const controller = openingGltf = new AbortController();
      const {prepareRemoteGltf} = await import('./viewer-gltf-import.js');
      try {
        const result = await prepareRemoteGltf(rootUrl, updateUsdAssetFetchProgress, controller.signal);
        if (generation !== loadGeneration) return;
        if (result.simready) {
          deferRenderGeneration = undefined;
          return await loadNativeGltfFile(filename, path);
        }
        filesForHydra = result.files;
      } finally {
        if (openingGltf === controller) openingGltf = undefined;
      }
    }
    await usdModuleReadyPromise;
    if (generation !== loadGeneration) return;
    if (viewerMode === VIEWER_MODE_NEEDLE_LOADER) {
      let engineFiles = filesForHydra;
      if (isGltfFileName(path) || extOf(path) === 'drc') {
        // The wrapper selects Needle Engine's USD loader by extension.
        if (!filesForHydra?.length) {
          const bytes = await fetchAsset(rootUrl, updateUsdAssetFetchProgress);
          if (generation !== loadGeneration) return;
          const sourceFile = toHydraFile(new File([bytes], filename), filename);
          sourceFile.sourceUrl = rootUrl;
          filesForHydra = [sourceFile];
        }
        wrappedRoot = filesForHydra[0];
        engineFiles = [makeReferenceUsda(wrappedRoot.path, filesForHydra), ...filesForHydra];
      }
      const result = await loadNeedleEngineFile(filename, path, engineFiles, generation);
      if (!result) return;
      handle = result.handle;
      needleContext = result.context;
    } else {
      const buffer = await packagePromise;
      if (generation !== loadGeneration) return;
      const catalogFiles = activeCatalogAsset?.files?.map(file => new URL(testFixtureUrl(file), location.href).href);
      const hydraConfig = {
        USD,
        scene: window.usdRoot,
        renderScene: window.scene,
        renderer: window.renderer,
        webGpuSupport: window.usdWebGpuSupport,
        url: filesForHydra?.length ? undefined : path,
        buffer,
        files: filesForHydra,
        autoPlay: true,
        requestRender: () => { usdShadowMapsDirty = true; },
        waitForMaterials,
        includedPurposes: initialIncludedPurposes(path, sessionPurpose),
        complexity: complexity ?? activeCatalogAsset?.complexity ?? DEFAULT_DETAIL,
        rasterShadows: !useCameraLight(),
        scenePrimitiveLightIntensityScale: activeCatalogAsset?.scenePrimitiveLightIntensityScale ?? 1,
        ktx2TranscoderPath: "/three/examples/jsm/libs/basis/",
        onAssetFetchProgress: updateUsdAssetFetchProgress,
        resolveTextureUrl: resolveViewerTextureUrl,
        resolveUdimTiles: catalogFiles?.length ? () => catalogFiles : undefined,
        maxTextureSize: simreadyResources && textureResolution!=='original'?512:undefined,
        exrWorkerUrl: '/modules/exr-texture.worker.js',
        createTextureCompressor: viewerTextureCompressor,
        materialXVolumeFactory: useNodeRenderer ? (await import('/usd/hydra/materialxVolume.js')).createMaterialXVolumeMaterial : undefined,
        usdVolumeFactory: useNodeRenderer ? (await import('/usd/hydra/materialxVolume.js')).createVdbVolumeMesh : undefined,
      };
      try {
        handle = await createThreeHydra(hydraConfig);
      } finally {
        // Hydra owns its filesystem copy after opening the stage.
        hydraConfig.buffer = undefined;
      }

      if (generation !== loadGeneration) {
        await handle.dispose();
        return;
      }

      await handle.ready();
      if (!waitForMaterials) {
        void handle.materialsReady?.().catch(err => {
          console.warn("Three.js USD materials finished with errors", err);
        });
      }
    }

    if (generation !== loadGeneration) {
      await handle.dispose();
      return;
    }

    const stage = await waitMaybeAsync(handle.driver.GetStage());
    if (!stage) {
      throw new Error("USD did not create a stage for " + (path || filename));
    }

    currentHydraHandle = handle;
    window.usdHydra = handle;
    window.driver = handle.driver;
    window.usdStage = stage;
    window.needleEngineContext = needleContext || undefined;
    window.renderInterface = undefined;
    // Only request fallback lighting after inspecting this stage's authored
    // lights. Its download can overlap camera, physics and panel preparation.
    const lightingReady = applyStageLighting(handle, needleContext, stage, generation);
    void lightingReady.catch(() => {});
    await showUsdVariants(stage, handle);
    if (generation !== loadGeneration || currentHydraHandle !== handle) return;

    const metadata = handle.stageMetadata?.();
    if (metadata) {
      endTimeCode = metadata.endTimeCode;
      timeout = 1000 / metadata.timeCodesPerSecond;
    }

    let physicsOverview;
    const addedGuides = !sessionPurpose && !isSimreadySource(path)
      && await prepareViewportGuides(handle, !activeCatalogAsset?.includedPurposes, async () => {
        if (handle.driver?.GetPhysicsSceneJson) physicsOverview = await inspectUsdPhysics(handle);
        return generation === loadGeneration && currentHydraHandle === handle && !physicsOverview?.dynamic;
      });
    if (generation !== loadGeneration || currentHydraHandle !== handle) return;
    if (reloadView) restoreOrbit(reloadView, needleContext);
    else if (viewerMode === VIEWER_MODE_THREE) {
      fitCameraToSelection(window.camera, window._controls, [window.usdRoot]);
    } else if (addedGuides) fitNeedleCamera(needleContext);
    if (!diagnosticsMode()) {
      console.log("Loading done. Scene: ", window.usdRoot);
    }
    else {
      console.log(`Loading done: ${currentDisplayFilename || filename || "USD asset"}`);
    }
    const physicsOptions = options.physics === false ? false : {...options.physics, overview: physicsOverview};
    const physics = await setupViewerPhysics(handle, needleContext, window.camera, window._controls, () => generation === loadGeneration, physicsOptions);
    if (generation !== loadGeneration) { physics?.dispose(); return; }
    setViewerPhysics(physics);

    await showViewportHelpers(window.usdWorkbench?.containers.helpers, handle, async () => {
      if (currentHydraHandle === handle) {
        saveSessionPurpose(handle.includedPurposes);
        await suiteControls?.refresh();
      }
    });
    if(generation !== loadGeneration || currentHydraHandle !== handle)return;
    showUsdDetail(stage, handle);
    showTextureResolution();
    showUsdBackground();
    await suiteControls?.dispose();
    const { mountUsdSuite } = await import('./viewer-suite.js');
    let followingSource=false;
    if (remoteProject && rootUrl && !filesForHydra?.length && handle.sourcePaths && stage?.GetUsedLayers) {
      for (const layer of stage.GetUsedLayers(false)) {
        if (!layer.identifier.startsWith('anon:')) {
          const path = handle.sourcePaths.path(layer.identifier);
          if (!/\.usdz\[/i.test(path)) remoteProject.urls.add(new URL(path, rootUrl).href);
        }
      }
    }
    if (remoteProject) window.usdWorkbench?.code.updateLoadingFiles(assetDownloads.snapshot.files);
    const getFiles = createSourceFiles({files: filesForHydra, asset: activeCatalogAsset, handle, usd: USD, project:remoteProject, rootUrl});
    const panel = await mountUsdSuite({ handle, stage,
      seekTime: viewerMode === VIEWER_MODE_THREE ? (time, signal) => seekViewportTime(handle, time, signal) : undefined,
      usd: USD, getFiles, getTransfers:()=>assetDownloads.snapshot.files,resolveTextureUrl:resolveViewerTextureUrl,
      sourceUrl: directory === undefined ? path : undefined,
      containers: window.usdWorkbench?.containers,
      viewport: window.usdWorkbench?.viewport || window.renderer.domElement.parentElement,
      stateKey: 'needle-usd-stage:' + (path || filename),
      onCameraFrame: camera => viewerLighting?.updateCamera(camera),
      initialCamera: wrappedRoot && initialCamera ? initialCamera.replace(/^\/[^/]+/, '/Asset') : initialCamera,
      onPurposeChange: saveSessionPurpose,
      onSelect: (selected, items) => { viewportInteraction?.select(items || selected); if(!followingSource)window.usdWorkbench?.selectPrim(selected); },
      onHover: path => viewportInteraction?.hover(path),
      onPickModeChange: mode => viewportInteraction?.setPickMode(mode),
      onOpen: () => window.usdWorkbench?.openPanel('stage'),
      onStage: info => { if (generation === loadGeneration) window.usdWorkbench?.setStage(info); },
      scene: needleContext?.scene || window.scene, camera: window.camera, controls: window._controls, beforeEdit: () => { viewerPhysics?.dispose(); setViewerPhysics(null); }, afterEdit: async () => {
      if (generation !== loadGeneration || currentHydraHandle !== handle) return;
      await applyStageLighting(handle, needleContext, stage, generation);
      setViewerPhysics(await setupViewerPhysics(handle, needleContext, window.camera, window._controls, () => generation === loadGeneration, options.physics));
      await showUsdVariants(stage, handle);
      syncViewportHelpers(window.usdWorkbench?.containers.helpers);
    }, isCurrent: () => generation === loadGeneration && currentHydraHandle === handle });
    if (generation !== loadGeneration) { panel.dispose(); return; }
    suiteControls = panel;
    window.usdStagePanel = suiteControls;
    window.usdWorkbench?.setPhysics(viewerPhysics,suiteControls.selectedPath);
    window.usdWorkbench?.code.show({ stage, usd: USD, handle, wrappedRoot, openRoot:source=>openCodeRoot(source,filesForHydra), edit:callback=>suiteControls.edit(callback), navigate:target=>{followingSource=true;try{return suiteControls.navigate(target);}finally{followingSource=false;}}, runExample:activeCatalogAsset?.executable?source=>runEditedApiExample(activeCatalogAsset,source):undefined, example: apiExampleSource(activeCatalogAsset), getFiles, projectId:localProject?.id || remoteProject?.id, isCurrent: () => generation === loadGeneration && currentHydraHandle === handle });
    viewportInteraction?.select(suiteControls.selection);
    await lightingReady;
    if (generation !== loadGeneration || currentHydraHandle !== handle) return;
    let drawables = 0;
    if (viewerMode === VIEWER_MODE_THREE && renderModes) {
      handle.scene.traverseVisible(object => { if (object.material) drawables++; });
    }
    if (drawables > 24) {
      await startRenderMode?.();
      if (generation !== loadGeneration) return;
      openingFrame = new AbortController();
      const {signal} = openingFrame;
      await handle.readStage(async () => {
        resizeBeforeRender();
        suiteControls?.updateCamera();
        await renderModes.prepareFrame(window.usdViewportCamera || window.usdRenderCamera || window.camera, signal);
      });
      if (generation !== loadGeneration) return;
      openingFrame = undefined;
    }
    deferRenderGeneration = undefined;
    if (viewerMode === VIEWER_MODE_THREE && metadata?.endTimeCode > metadata?.startTimeCode) {
      // Present the opening pose before starting its clock. Initial GPU uploads
      // and shader compilation can otherwise skip the first seconds of a shot.
      render();
      lastAnimationTimeSeconds = performance.now() / 1000;
    }
    ready = true;
    await startRenderMode?.();
    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    // Automation waits on this to know which requested file finished loading.
    window.__usdViewerLoaded = { generation, file: new URL(location.href).searchParams.get('file') };
    setAssetDownload(handle,generation);
    messageLog.textContent = "";

    if (!diagnosticsMode()) {
      try {
        console.log("Currently Exposed API", {
          "Stage": Object.getPrototypeOf(stage),
          "Layer": Object.getPrototypeOf(stage.GetRootLayer()),
          "Prim": Object.getPrototypeOf(stage.GetPrimAtPath("/")),
        });
      } catch(e) {
        console.warn("Couldn't log state root layer / root prim", e, stage, Object.getPrototypeOf(stage));
      }
    }

    if (!diagnosticsMode()) {
      const root = {};
      addPath(root, "/");
      console.log("File system", root, USD.FS_analyzePath("/"));
    }
  } catch (err) {
    try {
      await handle?.dispose?.();
      if (generation !== loadGeneration) return;
      currentHydraHandle = null;
      window.usdHydra = undefined;
      window.driver = undefined;
      window.usdStage = undefined;
    } catch (disposeError) {
      console.warn("Failed to clean up failed USD load", disposeError);
    }
    if (generation !== loadGeneration) return;
    // A USD parse/render failure here is otherwise un-awaited, so it would only
    // reach the footer log via the global handler — never Rybbit. Report it with
    // the file context so these crashes are actually visible in analytics.
    console.error("Failed to load USD file:", err);
    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    ready = false;
    // Classify (best-effort) so BOTH the UI message and the Rybbit event carry
    // the HTTP status (e.g. 404). Surface the card only for the current load.
    const current = generation === loadGeneration;
    const info = current ? await classifyLoadError(filesForHydra?.length ? undefined : path, filename) : null;
    if (generation === loadGeneration) window.usdWorkbench?.code.show(null);
    trackError('usd_load', err, { type: extOf(filename), name: safeName(filename), status: info?.status });
    // Keep telemetry for the failed request, but never cover its replacement.
    if (info && generation === loadGeneration && window.showLoadError) window.showLoadError(info.message);
  } finally {
    if (deferRenderGeneration === generation) deferRenderGeneration = undefined;
  }
}

async function fetchCatalogFile(path, onProgress) {
  const url = testFixtureUrl(path);
  const startup = takeStartupPackage(url);
  if (startup) {
    const bytes = await startup;
    onProgress?.(bytes.byteLength, bytes.byteLength);
    return new File([bytes], path.split('/').pop() || path);
  }
  const bytes = await fetchAsset(url,progress=>{updateUsdAssetFetchProgress(progress);onProgress?.(progress.loaded,progress.total);});
  const name = path.split('/').pop() || path;
  return new File([bytes], name);
}

async function loadCatalogAssetBundle(asset, displayName) {
  if (asset.executable) return loadApiExample(asset);
  const generation = loadGeneration;
  activeCatalogAsset = asset;
  if (window.scene) window.scene.environment = asset.environment === 'none' ? null : hostEnvironmentTexture;
  const rootPath = asset.root;
  // Let OpenUSD resolve composition arcs. The catalog inventory also contains
  // inactive variants and references that stronger opinions can replace.
  if (isGltfFileName(rootPath) || (viewerMode === VIEWER_MODE_THREE && /\.(?:usd[ac]?|drc)$/i.test(rootPath))) {
    return loadUsdFile(undefined, rootPath.split('/').pop(), testFixtureUrl(rootPath));
  }
  const allPaths = Array.from(new Set([...(asset.files || []), rootPath]));
  const dependencyPaths = allPaths.filter(path => path !== rootPath);
  const rootIndex = allPaths.indexOf(rootPath);
  const totalFiles = dependencyPaths.length + 1;
  if (window.showLoadingOverlay) window.showLoadingOverlay(displayName || asset.label || rootPath);

  try {
    for (let i = 0; i < dependencyPaths.length; i++) {
      const path = dependencyPaths[i];
      if (messageLog) messageLog.textContent = "Downloading " + asset.label + " dependency " + (i + 1) + " / " + totalFiles + "...";
      const file = await fetchCatalogFile(path, (loaded, total) => updateLoadingByteProgress(loaded, total, asset.label || displayName));
      if (generation !== loadGeneration) return;
      await loadFile(file, false, path);
    }

    if (messageLog) messageLog.textContent = "Opening " + asset.label + "...";
    const rootFile = await fetchCatalogFile(rootPath, (loaded, total) => updateLoadingByteProgress(loaded, total, asset.label || displayName));
    if (generation !== loadGeneration) return;
    await loadFile(rootFile, true, rootPath);

    track('load_test_asset_bundle', {
      file: testFixtureUrl(rootPath),
      label: displayName || asset.label,
      files: totalFiles,
      rootIndex,
    });
  } catch (err) {
    if (generation !== loadGeneration) return;
    console.error("Failed to load test asset bundle:", err);
    trackError('load_test_asset_bundle', err, { name: safeName(rootPath), files: totalFiles });
    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    ready = false;
  }
}

const apiExampleDrafts=new Map();
async function runEditedApiExample(asset,source){
  if(!asset?.executable)throw new Error('No API example is selected.');
  const generation=loadGeneration,controller=new AbortController();apiExampleAbort?.abort();apiExampleAbort=controller;
  try {
    const result=await runApiExample(asset.executable,controller.signal,source);
    if(generation!==loadGeneration||controller.signal.aborted)throw new Error('Example changed.');
    window.showLoadingOverlay?.(asset.label);
    await clearStage({replacing:true});apiExampleDrafts.set(asset.executable,source);
    await loadApiExample(asset,result);
  }finally{if(apiExampleAbort===controller)apiExampleAbort=null;}
}

function apiExampleSource(asset) {
  const index = asset?.executable ? apiExampleAssets.findIndex(candidate => candidate.executable === asset.executable) : -1;
  return index < 0 ? null : { title: asset.label, path: "api/examples.js", code: apiExampleDrafts.get(asset.executable)??replExamples[index].code };
}

async function loadApiExample(asset, prepared) {
  const generation = loadGeneration;
  const controller = new AbortController(); apiExampleAbort = controller;
  if (window.showLoadingOverlay) window.showLoadingOverlay(asset.label);
  try {
    const result = prepared??await runApiExample(asset.executable, controller.signal,apiExampleDrafts.get(asset.executable));
    if (generation !== loadGeneration || controller.signal.aborted) return;
    activeCatalogAsset = asset;
    for (const file of result.files.slice(1)) {
      if (generation !== loadGeneration || controller.signal.aborted) return;
      await loadFile(new File([file.bytes], file.path.split('/').pop()), false, file.path);
    }
    if (generation !== loadGeneration || controller.signal.aborted) return;
    if (result.files.length) {
      const root = result.files[0];
      await loadFile(new File([root.bytes], root.path), true, root.path);
    } else {
      // Runtime/inspection examples can legitimately produce output alone.
      ready = true;
      window.usdWorkbench?.code.show({ example: apiExampleSource(asset), getFiles: createSourceFiles({asset}) });
      window.setViewerLoading?.(false); window.hideLoadingOverlay?.();
    }
    if (generation !== loadGeneration || controller.signal.aborted) return;
    setFilenameText(asset.label);
    await ensureViewerRepl?.();
    if (generation !== loadGeneration || controller.signal.aborted) return;
    const output = window.usdWorkbench?.containers.console.querySelector('.usd-repl-output');
    if (output) {
      output.replaceChildren();
      for (const text of [asset.label, ...result.output]) {
        const line = document.createElement('pre'); line.className = 'usd-repl-result'; line.textContent = text;
        output.append(line);
      }
      output.scrollTop = output.scrollHeight;
    }
    if (!result.hasGeometry) window.usdWorkbench?.openPanel('console');
    if (ready) window.__usdViewerLoaded = {generation, file: new URL(location.href).searchParams.get('file'), example: asset.executable};
  } catch (error) {
    if (controller.signal.aborted || generation !== loadGeneration) return;
    ready = false; console.error('API example failed:', error);
    if (!currentHydraHandle) window.usdWorkbench?.code.show({ example: apiExampleSource(asset), getFiles: createSourceFiles({asset}) });
    window.setViewerLoading?.(false); window.hideLoadingOverlay?.();
    window.showLoadError?.(error.message || String(error));
  } finally {
    if (apiExampleAbort === controller) apiExampleAbort = null;
  }
}

// from https://discourse.threejs.org/t/camera-zoom-to-fit-object/936/24
function fitCameraToSelection(camera, controls, selection, fitOffset = DEFAULT_CAMERA_FIT_OFFSET) {
  const size = new Vector3();
  const center = new Vector3();
  const box = new Box3();
  
  box.makeEmpty();
  for(const object of selection) {
    object.updateWorldMatrix?.(true, true);
    object.traverse?.(entry => {
      if (entry.userData?.usdExcludeFromBounds) return;
      if (typeof entry.getBoundingBox === "function") {
        const entryBounds = entry.getBoundingBox();
        if (entryBounds && !entryBounds.isEmpty()) {
          box.union(entryBounds.clone().applyMatrix4(entry.matrixWorld));
        }
        return;
      }
      if (entry.isInstancedMesh) {
        entry.computeBoundingBox?.();
        if (entry.boundingBox && !entry.boundingBox.isEmpty()) {
          box.union(entry.boundingBox.clone().applyMatrix4(entry.matrixWorld));
        }
        return;
      }
      const geometry = entry.geometry;
      if (!geometry) return;
      geometry.computeBoundingBox?.();
      if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
        box.union(geometry.boundingBox.clone().applyMatrix4(entry.matrixWorld));
      }
    });
  }

  box.getSize(size);
  box.getCenter(center );

  if (Number.isNaN(size.x) || Number.isNaN(size.y) || Number.isNaN(size.z) || 
      Number.isNaN(center.x) || Number.isNaN(center.y) || Number.isNaN(center.z)) {
    console.debug("Fit Camera skipped: NaN bounds, some objects may not have any mesh data.", selection, size);
    if (controls) 
      controls.update(0);
    return;
  }

  if (!controls) {
    console.warn("No camera controls object found, something went wrong.");
    return;
  }

  const maxSize = Math.max(size.x, size.y, size.z);
  const fitHeightDistance = maxSize / (2 * Math.atan(Math.PI * camera.fov / 360));
  const fitWidthDistance = fitHeightDistance / camera.aspect;
  const distance = fitOffset * Math.max(fitHeightDistance, fitWidthDistance);

  if (distance == 0) {
    console.debug("Fit Camera skipped: zero bounds, some objects may not have any mesh data.");
    return;
  }

  const direction = cameraFitOffset()
    .multiplyScalar(-1)
    .normalize()
    .multiplyScalar(distance);

  controls.maxDistance = distance * 10;
  controls.target.copy(center);

  camera.near = distance / 100;
  camera.far = distance * 100;

  camera.updateProjectionMatrix();

  camera.position.copy(controls.target).sub(direction);
  controls.update(0);

  if (!diagnosticsMode()) {
    console.log("Fitting camera to selection", {
      size,
      center,
      maxSize,
      distance,
      near: camera.near,
      far: camera.far,
    });
  }
  else {
    console.log("Fitting camera to selection", {
      maxSize,
      distance,
      near: camera.near,
      far: camera.far,
      selectionCount: Array.isArray(selection) ? selection.length : undefined,
    });
  }
}

async function init() {
  document.getElementById('spark-texture-credit')?.toggleAttribute('hidden', !window.__usdViewerBuild?.sparkTextures);
  const camera = window.camera = new PerspectiveCamera( 27, viewportSize().width / viewportSize().height, 1, 3500 );
  camera.position.z = params.get('cameraZ') || 7;
  camera.position.y = params.get('cameraY') || 7;
  camera.position.x = params.get('cameraX') || 0;

  const scene = window.scene = new Scene();
  scene.matrixAutoUpdate = false;
  window.__usdViewerThreeDiagnostics = { Box3, Vector3, AgXToneMapping };
  // scene.background = new Color(0xffffff);
  

  /*
  scene.add( new AmbientLight( 0x111111 ) );
  */
  const usdRoot = window.usdRoot = new Group();
  usdRoot.name = "USD Root";
  scene.add(usdRoot);

  /*
  let pointLight = new PointLight( 0xff8888 );
  pointLight.position.set( -30, 20, 220 );
  pointLight.castShadow = true;
  pointLight.shadow.camera.near = 8;
  pointLight.shadow.camera.far = 1000;
  pointLight.shadow.mapSize.width = 1024;
  pointLight.shadow.mapSize.height = 1024;
  pointLight.shadow.bias = - 0.002;

  pointLight.shadow.radius = 4;
  pointLight.shadow.samples = 8;
  scene.add( pointLight );
  */

  const Renderer = useNodeRenderer ? (await import('three/webgpu')).WebGPURenderer : WebGLRenderer;
  const renderer = window.renderer = new Renderer(useNodeRenderer ? { forceWebGL: params.get('backend') === 'webgl', antialias: false, alpha: true } : { antialias: true, alpha: true });
  if (useNodeRenderer) {
    await renderer.init();
    await (await import('./usd/renderers/index.js')).configureNeedleAgx(renderer);
    window.usdWebGpuSupport = await (await import('./usd/renderers/index.js')).createWebGpuSupport({ lazyAreaLights: true });
  }
  renderer.setPixelRatio( window.devicePixelRatio );
  renderer.setSize( viewportSize().width, viewportSize().height );
  renderer.outputColorSpace = SRGBColorSpace;
  applyAgXToneMapping(renderer);
  renderer.shadowMap.enabled = true;
  applyViewerBackground();
  document.addEventListener('usd-theme-change', () => applyViewerBackground());


  (window.usdWorkbench?.viewport || document.body).appendChild( renderer.domElement );
  renderer.domElement.classList.add("usd-viewer-three-canvas");
  const controls = window._controls = new OrbitControls( camera, renderer.domElement );
  controls.enableDamping = true;
  controls.dampingFactor = 0.2;
  controls.update(0);
  const settings = window.usdWorkbench?.containers.settings;
  if (settings) {
    mountDisplayControl(settings, renderer, () => window.needleEngineContext?.renderer);
    const label = document.createElement('label');
    label.className = 'usd-settings-row';
    label.append('Lighting');
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Lighting');
    for (const [value, title] of [['auto', 'Auto'], ['stage', 'Stage'], ['usdview', 'usdview preview']]) {
      select.add(new Option(title, value));
    }
    select.value = lightingPreference;
    select.onchange = () => {
      lightingPreference = select.value;
      saveRenderSettings({lighting: lightingPreference});
      updateViewportLighting();
    };
    label.append(select);
    settings.append(label);
  }

  if (viewerMode === VIEWER_MODE_THREE) {
    const { mountRenderModes } = await import('./viewer-render-modes.js');
    renderModesUi = await mountRenderModes({ renderer, scene, camera, controls, preference: renderPreference, pathTracingTextureSources });
    ({ modes: renderModes, start: startRenderMode } = renderModesUi);
    window.usdRenderModes = renderModes;
    window.renderUsdFrame = () => renderWithCameraExposure(renderer, window.usdRenderCamera, () => {
      updateBackdrop(renderer);
      renderModes.render(window.usdViewportCamera || window.usdRenderCamera || window.camera);
    });
  } else if (window.usdWorkbench?.containers.settings) {
    const label = document.createElement('label'); label.className = 'usd-settings-row'; label.textContent = 'Exposure';
    const input = document.createElement('input'); input.type = 'number'; input.min = '0'; input.max = '32'; input.step = '0.1';
    input.setAttribute('aria-label', 'Exposure'); input.value = String(renderer.toneMappingExposure);
    input.onchange = () => {
      const exposure = Number(input.value);
      if (!Number.isFinite(exposure) || exposure < 0 || exposure > 32) { input.value = String(renderer.toneMappingExposure); return; }
      renderer.toneMappingExposure = exposure;
      if (window.needleEngineContext?.renderer) window.needleEngineContext.renderer.toneMappingExposure = exposure;
      saveRenderSettings({exposure});
    };
    label.append(input); window.usdWorkbench.containers.settings.append(label);
  }

  window.addEventListener( 'resize', onWindowResize );
  window.addEventListener('usd-viewport-resize', onWindowResize);
  
  const { createViewportInteraction } = await import('./viewer-interaction.js');
  viewportInteraction = window.usdViewportInteraction = createViewportInteraction({
    viewport: window.usdWorkbench?.viewport || renderer.domElement,
    getState: () => currentHydraHandle ? {
      handle: currentHydraHandle, stage: window.usdStage,
      scene: window.needleEngineContext?.scene || window.scene,
      camera: window.needleEngineContext?.mainCamera || window.usdViewportCamera || window.usdRenderCamera || window.camera,
      useFreeCamera: () => suiteControls?.useFreeCamera(),
      getControls: () => engineOrbit(window.needleEngineContext)?.controls || window._controls,
    } : null,
    onSelect: (item, options) => window.usdStagePanel?.selectPrim(item || '', options),
  });
  window.addEventListener('pagehide', () => viewportInteraction?.dispose(), {once:true});
  if (window.usdWorkbench?.containers.console) {
    const workbench = window.usdWorkbench;
    let repl, loading, disposeMounted, disposed = false, unsubscribeVisibility, unsubscribeDispose;
    async function ensureRepl(force = false) {
      if (disposed) throw new Error('REPL is disposed.');
      if (repl) return repl;
      const [{mountRepl}, api, three] = await (loading ||= Promise.all([import('./usd/viewer/repl.js'), import('./usd/scene/index.js'), import('three')]).catch(error => { loading = null; throw error; }));
      if (disposed) throw new Error('REPL is disposed.');
      if (!force && !workbench.isPanelVisible('console')) return;
      if (repl) return repl;
      repl = mountRepl({container:workbench.containers.console, stateKey:'needle-usd-repl-history',
        getContext:()=>currentHydraHandle && suiteControls && window.usdStage ? {
          USD, stage:window.usdStage, handle:currentHydraHandle, generation:loadGeneration,
          scene:window.needleEngineContext?.scene || window.scene, selection:suiteControls.selection, panel:suiteControls, api, three,
          select:value=>Array.isArray(value)?suiteControls.selectMany(value):suiteControls.selectPrim(value),
          follow:target=>suiteControls.navigate(target),
          inspect:(value=suiteControls.selectedPath)=>currentHydraHandle.readStage(stage=>api.inspectPrim(stage,typeof value==='string'?value.split('.')[0]:value.path,currentHydraHandle.getTime())),
        }:null,
        edit:callback=>{
          const panel=suiteControls, handle=currentHydraHandle;
          if(!panel || !handle)return Promise.reject(new Error('No USD stage is open.'));
          return panel.edit(callback);
        },
      });
      disposeMounted = repl.dispose;
      repl.dispose = dispose;
      window.usdRepl = repl;
      return repl;
    }
    function dispose() {
      if (disposed) return;
      disposed = true; unsubscribeVisibility?.(); unsubscribeDispose?.();
      ensureViewerRepl = undefined;
      window.removeEventListener('pagehide', dispose);
      disposeMounted?.();
    }
    const reportLoadError = error => { if (!disposed) console.warn('Console could not load', error); };
    ensureViewerRepl = () => ensureRepl(true);
    // Programmatic users can still run before the panel has ever been opened.
    window.usdRepl = {
      run: async (...args) => (await ensureRepl(true)).run(...args),
      focus() { if (!disposed) void ensureRepl(true).then(value => value?.focus()).catch(reportLoadError); },
      dispose,
    };
    unsubscribeVisibility = workbench.onPanelVisibility('console', visible => { if (visible) void ensureRepl().catch(reportLoadError); });
    unsubscribeDispose = workbench.onDispose(dispose);
    window.addEventListener('pagehide', dispose, {once:true});
  }
  renderer.domElement.addEventListener("drop", dropHandler);
  renderer.domElement.addEventListener("dragover", dragOverHandler);

  const viewerModeToggle = document.getElementById("viewer-mode-toggle");
  if (viewerModeToggle) {
    viewerModeToggle.addEventListener("click", event => {
      const button = event.target.closest?.("[data-viewer-mode]");
      if (!button) return;
      const nextMode = normalizeViewerMode(button.getAttribute("data-viewer-mode"));
      if (nextMode === viewerMode) return;
      // Track the engine switch before navigating — Rybbit sends via beacon,
      // which survives the reload triggered just below.
      track('viewer_mode_change', { mode: nextMode, from: viewerMode });
      viewerMode = nextMode;
      safeLocalStorageSet(VIEWER_MODE_STORAGE_KEY, viewerMode);
      const currentUrl = new URL(window.location.href);
      setViewerModeUrlParam(currentUrl);
      setWaitForMaterialsUrlParam(currentUrl);
      navigateWithView(currentUrl);
    });
  }

  const waitMaterialsToggle = document.getElementById("wait-materials-toggle");
  if (waitMaterialsToggle instanceof HTMLInputElement) {
    waitMaterialsToggle.addEventListener("change", () => {
      waitForMaterials = waitMaterialsToggle.checked;
      // Track before navigating (Rybbit beacons survive the reload below).
      track('wait_for_materials_change', { enabled: waitForMaterials });
      const currentUrl = new URL(window.location.href);
      setViewerModeUrlParam(currentUrl);
      setWaitForMaterialsUrlParam(currentUrl);
      navigateWithView(currentUrl);
    });
  }

  // Highlight the centered drop hint while a file is dragged over the window.
  // Use an enter/leave depth counter so child elements don't cause flicker.
  let dragDepth = 0;
  const setDragActive = (active) => document.body.classList.toggle("drag-active", active);
  window.addEventListener("dragenter", (ev) => {
    if (!ev.dataTransfer || Array.from(ev.dataTransfer.types).indexOf("Files") === -1) return;
    dragDepth++;
    setDragActive(true);
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) setDragActive(false);
  });
  window.addEventListener("dragover", (ev) => ev.preventDefault());
  const endDrag = () => { dragDepth = 0; setDragActive(false); };
  window.addEventListener("drop", (ev) => {
    endDrag();
    // Dock panels prevent the default of every drop, so check whether the
    // viewer itself already handled this one instead.
    if (!handledDrops.has(ev)) dropHandler(ev);
  });
  window.addEventListener("dragend", endDrag);

  // ---- Docked example library ---------------------------------------------
  // The library/folder navigator and card grid remain mounted while assets load. Converter variants are exposed on the loaded-file row.
  const ASSET_EXPLORER_API = 'https://asset-explorer.needle.tools/api/models.json';
  const USD_WG_MANIFEST_URL = './data/usd-wg-assets.json';
  const NEEDLE_CLOUD_GROUP_ID = 'needle:cloud';
  const EXCLUDED_ASSET_EXPLORER_MODEL_KEYS = new Set(['nodeperformancetest']);
  const examplesRoot = document.querySelector('.usd-examples-browser');
  const exampleFolders = document.querySelector('.usd-examples-folders');
  const sampleGroupList = document.getElementById('sample-group-list');
  const usdWgGroupTree = document.getElementById('usd-wg-group-tree');
  const gltfGroupTree = document.getElementById('gltf-group-tree');
  const gltfSamplesGroupTree = document.getElementById('gltf-samples-group-tree');
  const needleGroupTree = document.getElementById('needle-group-tree');
  const simreadyCentralGroupTree = document.getElementById('simready-central-group-tree');
  const simreadyCentralLibrary = createSimreadyCentralLibrary();
  const simreadyFilters = document.getElementById('simready-central-filters');
  const simreadyProfile = document.getElementById('simready-central-profile');
  const simreadyMore = document.getElementById('simready-central-more');
  const exampleSearch=document.getElementById('examples-search');
  const gallerySubtitle = document.getElementById('gallery-subtitle');
  const galleryGrid = document.getElementById('gallery-grid');
  const galleryStatus = document.getElementById('gallery-status');
  const loadedConverterToggleWrap = document.getElementById('loaded-converter-toggle-wrap');
  const loadedConverterToggle = document.getElementById('loaded-converter-toggle');

  const samplePickerStorageKey = 'needle-usd-sample-picker-v1';
  let savedSamplePicker = {};
  try { savedSamplePicker = JSON.parse(localStorage.getItem(samplePickerStorageKey)) || {}; } catch {}
  let savedGroup = typeof savedSamplePicker.group === 'string' ? savedSamplePicker.group : '';
  if (savedGroup === 'usd-assets') savedGroup = 'needle';
  if (savedGroup === 'simready' || savedGroup.startsWith('simready:')) savedGroup = 'simready-central';
  const validSavedGroup = /^(?:gltf|gltf-samples|usd-wg|usd-museum|needle|simready-central|collection)(?::.*)?$/.test(savedGroup);
  const samplePickerPositions = new Map(Object.entries(savedSamplePicker.positions || {}));
  const expandedSampleFolders = new Set(Array.isArray(savedSamplePicker.expandedFolders) ? savedSamplePicker.expandedFolders : []);
  let renderedSampleGroup = '';
  let galleryCardGroup = '';
  let simreadySearch = null;
  let simreadyProfileCounts = null;
  let galleryLoadVersion = 0;
  let pickerSaveTimer = 0;
  let pickerRestoreVersion = 0;
  let restoringPicker = false;

  let galleryFetchStarted = false; // guards against duplicate fetches
  let galleryFetchPromise = null;
  let galleryModels = null;
  let convertedModels = [];
  let originalGltfModels = [];
  let gltfTagIndexPromise = null;
  let gltfTagIndex = null;
  let gltfSampleEntries = [];
  let usdWgManifest = null;
  let usdWgManifestPromise = null;
  let usdWgTreeRendered = false;
  let needleTreeRendered = false;
  let selectedConverter = '';
  let selectedSampleGroup = validSavedGroup ? savedGroup : 'gltf';
  let loadedConversionCard = null;
  let loadedConverter = '';
  let lastPointerActivatedHref = '';
  let lastPointerActivatedAt = 0;
  const conversionCardByUrl = new Map();
  const examplesVisible=()=>examplesRoot?.dataset.visible==='true';

  function saveSamplePicker(captureScroll = true) {
    clearTimeout(pickerSaveTimer);
    if (captureScroll && !restoringPicker && renderedSampleGroup === selectedSampleGroup && examplesVisible()) {
      samplePickerPositions.set(selectedSampleGroup, {
        ...samplePickerPositions.get(selectedSampleGroup),
        grid: galleryGrid?.scrollTop || 0,
        sidebar: exampleFolders?.scrollTop || 0,
      });
    }
    safeLocalStorageSet(samplePickerStorageKey, JSON.stringify({
      group: selectedSampleGroup,
      positions: Object.fromEntries(samplePickerPositions),
      expandedFolders: [...expandedSampleFolders],
      libraryFoldersInitialized: true,
    }));
  }

  function restoreSamplePickerScroll() {
    if (!examplesVisible() || renderedSampleGroup !== selectedSampleGroup) return;
    const version = ++pickerRestoreVersion;
    const position = samplePickerPositions.get(selectedSampleGroup) || {};
    const offset = value => Number.isFinite(value) && value > 0 ? value : 0;
    restoringPicker = true;
    const restore = () => {
      if (version !== pickerRestoreVersion || !examplesVisible()) return;
      if (galleryGrid) galleryGrid.scrollTop = offset(position.grid);
      if (exampleFolders) exampleFolders.scrollTop = offset(position.sidebar);
    };
    restore();
    requestAnimationFrame(restore);
    // Wait for asynchronous folders and lazy image layout before finishing restoration.
    setTimeout(() => { restore(); if (version === pickerRestoreVersion) restoringPicker = false; }, 260);
  }

  function rememberPickerScroll() {
    if (restoringPicker || renderedSampleGroup !== selectedSampleGroup || !examplesVisible()) return;
    samplePickerPositions.set(selectedSampleGroup, {
      ...samplePickerPositions.get(selectedSampleGroup), grid: galleryGrid?.scrollTop || 0, sidebar: exampleFolders?.scrollTop || 0,
    });
    clearTimeout(pickerSaveTimer);
    pickerSaveTimer = setTimeout(() => saveSamplePicker(false), 150);
  }
  galleryGrid?.addEventListener('scroll', rememberPickerScroll, { passive: true });
  exampleFolders?.addEventListener('scroll', rememberPickerScroll, { passive: true });
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    examplesRoot?.addEventListener(event, () => { ++pickerRestoreVersion; restoringPicker = false; }, { passive: true });
  }
  window.addEventListener('pagehide', () => saveSamplePicker());
  const converterMetadataById = new Map();
  const converterIconSvg = {
    three: '<svg class="conv-logo notranslate" translate="no" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M.38 0a.268.268 0 0 0-.256.332l2.894 11.716a.268.268 0 0 0 .01.04l2.89 11.708a.268.268 0 0 0 .447.128L23.802 7.15a.268.268 0 0 0-.112-.45l-5.784-1.667a.268.268 0 0 0-.123-.035L6.38 1.715a.268.268 0 0 0-.144-.04L.456.01A.268.268 0 0 0 .38 0zm.374.654L5.71 2.08 1.99 5.664zM6.61 2.34l4.864 1.4-3.65 3.515zm-.522.12l1.217 4.926-4.877-1.4zm6.28 1.538l4.878 1.404-3.662 3.53zm-.52.13l1.208 4.9-4.853-1.392zm6.3 1.534l4.947 1.424-3.715 3.574zm-.524.12l1.215 4.926-4.876-1.398zm-15.432.696l4.964 1.424-3.726 3.586zM8.047 8.15l4.877 1.4-3.66 3.527zm-.518.137l1.236 5.017-4.963-1.432zm6.274 1.535l4.965 1.425-3.73 3.586zm-.52.127l1.235 5.012-4.958-1.43zm-9.63 2.438l4.873 1.406-3.656 3.523zm5.854 1.687l4.863 1.403-3.648 3.51zm-.54.04l1.214 4.927-4.875-1.4zm-3.896 4.02l5.037 1.442-3.782 3.638z"/></svg>',
    blender: '<svg class="conv-logo conv-logo-blender notranslate" translate="no" viewBox="0 0 24 24" fill="#E87D0D" aria-hidden="true"><path d="M12.51 13.214c.046-.8.438-1.506 1.03-2.006a3.424 3.424 0 0 1 2.212-.79c.85 0 1.631.3 2.211.79.592.5.983 1.206 1.028 2.005.045.823-.285 1.586-.865 2.153a3.389 3.389 0 0 1-2.374.938 3.393 3.393 0 0 1-2.376-.938c-.58-.567-.91-1.33-.865-2.152M7.35 14.831c.006.314.106.922.256 1.398a7.372 7.372 0 0 0 1.593 2.757 8.227 8.227 0 0 0 2.787 2.001 8.947 8.947 0 0 0 3.66.76 8.964 8.964 0 0 0 3.657-.772 8.285 8.285 0 0 0 2.785-2.01 7.428 7.428 0 0 0 1.592-2.762 6.964 6.964 0 0 0 .25-3.074 7.123 7.123 0 0 0-1.016-2.779 7.764 7.764 0 0 0-1.852-2.043h.002L13.566 2.55l-.02-.015c-.492-.378-1.319-.376-1.86.002-.547.382-.609 1.015-.123 1.415l-.001.001 3.126 2.543-9.53.01h-.013c-.788.001-1.545.518-1.695 1.172-.154.665.38 1.217 1.2 1.22V8.9l4.83-.01-8.62 6.617-.034.025c-.813.622-1.075 1.658-.563 2.313.52.667 1.625.668 2.447.004L7.414 14s-.069.52-.063.831zm12.09 1.741c-.97.988-2.326 1.548-3.795 1.55-1.47.004-2.827-.552-3.797-1.538a4.51 4.51 0 0 1-1.036-1.622 4.282 4.282 0 0 1 .282-3.519 4.702 4.702 0 0 1 1.153-1.371c.942-.768 2.141-1.183 3.396-1.185 1.256-.002 2.455.41 3.398 1.175.48.391.87.854 1.152 1.367a4.28 4.28 0 0 1 .522 1.706 4.236 4.236 0 0 1-.239 1.811 4.54 4.54 0 0 1-1.035 1.626"/></svg>',
    omniverse: '<svg class="conv-logo notranslate" translate="no" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z"/></svg>',
    // Adobe corporate mark (brand red) for the Adobe glTF converter.
    adobe: '<svg class="conv-logo conv-logo-adobe notranslate" translate="no" viewBox="0 0 24 24" fill="#FF0000" aria-hidden="true"><path d="M13.966 22.624l-1.69-4.281H8.122l3.892-9.144 5.662 13.425zM8.884 1.376H0v21.248zm15.116 0h-8.86L24 22.624Z"/></svg>',
    // Full-colour Needle crystal mark — keeps its brand colours when the option
    // is unselected; on the selected (dark-blue) pill it's whitened via a CSS
    // filter (see ".converter-toggle button.active .conv-logo-needle"). Gradient
    // IDs are needle-scoped (_ndl*) so they don't collide with the same logo in
    // the export dialog.
    needle: '<svg class="conv-logo conv-logo-needle notranslate" translate="no" viewBox="0 0 813 813" aria-hidden="true" style="fill-rule:evenodd;clip-rule:evenodd;"><g transform="matrix(4.16667,0,0,4.16667,0,0)"><g transform="matrix(0.806379,0,0,0.806379,43.028,21.9214)"><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M79.32,36.98L79.32,187.74L95,174.54L101.59,18.23L79.32,36.98Z" style="fill:url(#_ndl1);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M79.32,36.98L57.05,18.23L63.64,174.54L79.32,187.74L79.32,36.98Z" style="fill:url(#_ndl2);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M25.19,104.83L33.82,153.87L46.32,138.92L43.86,82.5L25.19,104.83Z" style="fill:url(#_ndl3);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M25.19,104.83L0,90.24L16.97,144.1L33.82,153.87L25.19,104.83Z" style="fill:url(#_ndl4);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M43.86,82.5L18.69,67.98L0,90.24L25.18,104.83L43.86,82.5Z" style="fill:rgb(153,204,51);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M134.82,78.69L124.85,135.19L140.43,126.15L160,64.1L134.82,78.69Z" style="fill:url(#_ndl5);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M134.82,78.69L116.14,56.36L113.28,121.36L124.85,135.19L134.82,78.69Z" style="fill:url(#_ndl6);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M160,64.1L141.31,41.84L116.14,56.36L134.81,78.69L160,64.1Z" style="fill:rgb(255,225,19);fill-rule:nonzero;"/></g><g transform="matrix(1,0,0,1,-11.7712,0.101354)"><path d="M101.59,18.23L79.32,0L57.05,18.23L79.32,36.98L101.59,18.23Z" style="fill:rgb(243,230,0);fill-rule:nonzero;"/></g></g></g><defs><linearGradient id="_ndl1" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(0.84,-162.96,162.96,0.84,89.64,184.81)"><stop offset="0" style="stop-color:rgb(98,211,153);stop-opacity:1"/><stop offset="0.51" style="stop-color:rgb(172,216,66);stop-opacity:1"/><stop offset="0.9" style="stop-color:rgb(215,219,10);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(215,219,10);stop-opacity:1"/></linearGradient><linearGradient id="_ndl2" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(-1.6,-162.13,162.13,-1.6,69.68,178.9)"><stop offset="0" style="stop-color:rgb(11,163,152);stop-opacity:1"/><stop offset="0.5" style="stop-color:rgb(76,163,82);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(118,163,10);stop-opacity:1"/></linearGradient><linearGradient id="_ndl3" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(-1.9,-67.98,67.98,-1.9,36.6,152.17)"><stop offset="0" style="stop-color:rgb(54,163,130);stop-opacity:1"/><stop offset="0.19" style="stop-color:rgb(54,163,130);stop-opacity:1"/><stop offset="0.54" style="stop-color:rgb(73,164,89);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(118,163,11);stop-opacity:1"/></linearGradient><linearGradient id="_ndl4" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(2.18,-62.38,62.38,2.18,15.82,153.24)"><stop offset="0" style="stop-color:rgb(38,120,128);stop-opacity:1"/><stop offset="0.51" style="stop-color:rgb(69,122,92);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(113,117,22);stop-opacity:1"/></linearGradient><linearGradient id="_ndl5" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(13.85,-71.96,71.96,13.85,135.08,135.43)"><stop offset="0" style="stop-color:rgb(176,217,57);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(234,219,4);stop-opacity:1"/></linearGradient><linearGradient id="_ndl6" x1="0" y1="0" x2="1" y2="0" gradientUnits="userSpaceOnUse" gradientTransform="matrix(26.159,-64.7372,64.7372,26.159,107.418,128.145)"><stop offset="0" style="stop-color:rgb(116,175,82);stop-opacity:1"/><stop offset="0.17" style="stop-color:rgb(116,175,82);stop-opacity:1"/><stop offset="0.48" style="stop-color:rgb(153,190,50);stop-opacity:1"/><stop offset="1" style="stop-color:rgb(192,196,10);stop-opacity:1"/></linearGradient></defs></svg>',
  };
  function normalizeConverterId(value) {
    return String(value || '').trim();
  }

  function orderedConverterIds(conversions, preferredOrder = []) {
    const available = new Set(Object.keys(conversions || {}).map(normalizeConverterId).filter(Boolean));
    const ordered = [];
    for (const id of preferredOrder.map(normalizeConverterId)) {
      if (available.has(id) && !ordered.includes(id)) ordered.push(id);
    }
    for (const id of available) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    return ordered;
  }

  function pickConverterId(conversions, preferred = selectedConverter, preferredOrder = []) {
    const ids = orderedConverterIds(conversions, preferredOrder);
    if (!ids.length) return '';
    const normalizedPreferred = normalizeConverterId(preferred);
    if (normalizedPreferred && conversions?.[normalizedPreferred]) return normalizedPreferred;
    return ids[0];
  }

  function pickConversionUrl(conversions, preferred = selectedConverter, preferredOrder = []) {
    const id = pickConverterId(conversions, preferred, preferredOrder);
    return id ? conversions?.[id] : '';
  }

  function prettyConverterLabel(id) {
    return String(id || '')
      .replace(/^ov$/, 'omniverse')
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (match) => match.toUpperCase());
  }

  function converterIconKey(meta) {
    const value = `${meta?.icon || ''} ${meta?.converter || ''} ${meta?.id || ''} ${meta?.label || ''}`.toLowerCase();
    if (value.includes('three')) return 'three';
    if (value.includes('blender')) return 'blender';
    if (value.includes('omniverse') || /\bov\b/.test(value)) return 'omniverse';
    if (value.includes('adobe')) return 'adobe';
    if (value.includes('needle')) return 'needle';
    if (value.includes('gltf') || value.includes('glb')) return 'gltf';
    return '';
  }

  function defaultConverterMeta(id) {
    if (id === originalGltfConverter.id) return originalGltfConverter;
    return {
      id,
      label: prettyConverterLabel(id),
      name: prettyConverterLabel(id),
      title: `Converted with ${prettyConverterLabel(id)}`,
    };
  }

  function registerConverterMeta(meta) {
    const id = normalizeConverterId(meta?.id);
    if (!id) return;
    const previous = converterMetadataById.get(id) || {};
    converterMetadataById.set(id, {
      ...previous,
      ...meta,
      id,
      label: meta?.label || meta?.name || previous.label || previous.name || prettyConverterLabel(id),
    });
  }

  function createConverterButton(converterId, activeId) {
    const id = normalizeConverterId(converterId);
    const family = converterMetadataById.get(id) || defaultConverterMeta(id);
    const versionText = family.version || family.versionLabel || '';
    const tooltipText = [
      family.title || family.description || '',
      versionText ? `Version: ${versionText}` : '',
    ].filter(Boolean).join('\n') || family.label || family.name || id;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.converter = id;
    button.dataset.tip = tooltipText;
    const isActive = id === normalizeConverterId(activeId);
    button.classList.toggle('active', isActive);
    button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    const icon = converterIconKey(family);
    if (icon && converterIconSvg[icon]) {
      button.insertAdjacentHTML('beforeend', converterIconSvg[icon]);
    }

    const label = document.createElement('span');
    label.className = 'converter-label';
    const name = document.createElement('span');
    name.className = 'converter-name';
    name.textContent = family.label || family.name || id;
    label.appendChild(name);
    button.appendChild(label);
    return button;
  }

  function pickVisibleConverterId(ids, preferred = selectedConverter) {
    const ordered = ids.map(normalizeConverterId).filter(Boolean);
    const normalizedPreferred = normalizeConverterId(preferred);
    return ordered.includes(normalizedPreferred) ? normalizedPreferred : (ordered[0] || '');
  }

  function renderConverterToggle(toggle, ids, activeId = selectedConverter) {
    if (!toggle) return;
    const ordered = ids.map(normalizeConverterId).filter(Boolean);
    const visibleActiveId = pickVisibleConverterId(ordered, activeId);
    toggle.textContent = '';
    for (const id of ordered) toggle.appendChild(createConverterButton(id, visibleActiveId));
  }

  const sampleGroups = new Map([
    ['gltf', {
      title: 'glTF → USD conversions',
      subtitle: 'Converted from glTF Sample Assets',
      load: () => loadGltfCards(),
    }],
    ['gltf-samples', {
      title: 'glTF Sample Assets',
      subtitle: 'Original Khronos sample assets',
      load: () => loadGltfSourceCards(),
    }],
    ['usd-wg', {
      title: 'USD Working Group Assets',
      subtitle: 'Production USD samples from usd-wg/assets',
      load: () => loadUsdWgCards(''),
    }],
    ['simready-central', {
      title: 'SimReady Central',
      load: () => loadSimreadyCentralCards(),
      source: SIMREADY_CENTRAL_URL,
      sourceLabel: 'SimReady Central',
    }],
    ['usd-museum', {
      title: 'USD Museum',
      cards: usdMuseumCards,
      source: usdMuseumSource,
      sourceLabel: 'USD Museum · CC0',
    }],
    ['needle', {
      title: 'Needle USD Test Assets',
      subtitle: 'Viewer fixtures and hosted assets',
      load: () => loadNeedleCards(''),
    }],
  ]);
  const museumTree = document.getElementById('usd-museum-group-tree');
  for (const {id, title, cards} of usdMuseumWingCards) {
    sampleGroups.set(id, {title, cards});
    museumTree?.appendChild(createSampleTreeControl({groupId: id, name: title, count: cards.length, hasChildren: false}, 1));
  }
  setLibraryCount('usd-museum', usdMuseumCards.length);

  let requestedCollectionId;
  for (const value of new URLSearchParams(location.search).getAll('collection')) {
    try {
      const collection = parseCollection(value);
      const id = 'collection:' + encodeURIComponent(collection.url);
      requestedCollectionId = id;
      if (sampleGroups.has(id)) continue;
      const library = createCollectionLibrary(collection.url);
      const title = collection.repository + (collection.folder ? '/' + collection.folder : '');
      const button = createSampleTreeControl({groupId:id,name:title,count:'',hasChildren:false},0);
      button.classList.add('sample-library-leaf');
      button.dataset.library = id;
      button.querySelector('small').textContent = '';
      button.style.setProperty('--depth','1');
      sampleGroupList.append(button);
      sampleGroups.set(id,{title,load:async()=>{
        try {
          const catalog = await library.load();
          button.querySelector('small').textContent = String(catalog.cards.length);
          return catalog.cards;
        } catch (error) { setGalleryStatus(error.message,true); return []; }
      }});
    } catch (error) { setGalleryStatus(error.message,true); }
  }
  if (requestedCollectionId) selectedSampleGroup = requestedCollectionId;
  else if (selectedSampleGroup.startsWith('collection:') && !sampleGroups.has(selectedSampleGroup)) selectedSampleGroup = 'gltf';

  const needleCloudCards = [
    {
      name: 'Kitchen Set',
      meta: 'Hosted on Needle Cloud',
      url: 'https://cloud-staging.needle.tools/-/assets/Z23hmXBZCdB4p-ZCdB4p/file.usdz',
      thumbnail: needleCloudScreenshotThumbnail('https://cloud-staging.needle.tools/-/assets/Z23hmXBZCdB4p-ZCdB4p/file.usdz'),
    },
  ];

  function setGalleryStatus(text, isError = false) {
    if (!galleryStatus) return;
    galleryStatus.hidden = !text;
    galleryStatus.textContent = text || '';
    galleryStatus.classList.toggle('error', isError);
  }

  function syncConverterControls() {
    for (const toggle of [loadedConverterToggle]) {
      if (!toggle) continue;
      const buttons = Array.from(toggle.querySelectorAll('button[data-converter]'));
      const visibleActiveId = pickVisibleConverterId(buttons.map(button => button.dataset.converter), selectedConverter);
      for (const button of buttons) {
        const active = normalizeConverterId(button.dataset.converter) === visibleActiveId;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.parentElement?.classList.add('segmented-control');
      }
    }
  }

  function setSelectedConverter(converter) {
    selectedConverter = normalizeConverterId(converter);
    syncConverterControls();
    syncGalleryCardConverterUrls();
  }

  function setLoadedConverterControlVisible(visible) {
    if (loadedConverterToggleWrap) loadedConverterToggleWrap.hidden = !visible;
  }

  function syncLoadedConverterControl() {
    if (!loadedConverterToggle) return;
    const ids = orderedConverterIds(loadedConversionCard?.conversions || {}, loadedConversionCard?.converterOrder || []);
    renderConverterToggle(loadedConverterToggle, ids, loadedConverter || selectedConverter);
  }

  function canonicalSampleUrl(url) {
    try {
      const parsed = new URL(url, window.location.href);
      parsed.hash = '';
      return parsed.href;
    } catch {
      return String(url || '').split('#')[0];
    }
  }

  function indexConversionCard(card) {
    for (const [converter, url] of Object.entries(card.conversions || {})) {
      if (url) conversionCardByUrl.set(canonicalSampleUrl(url), { card, converter });
    }
  }

  function looksLikeAssetExplorerConversion(url) {
    return /https:\/\/asset-explorer\.needle\.tools\/downloads\/.+\.usdz(?:[?#].*)?$/i.test(String(url || ''));
  }

  function setLoadedConversionCard(card, converter) {
    loadedConversionCard = card || null;
    loadedConverter = normalizeConverterId(converter) || '';
    setLoadedConverterControlVisible(orderedConverterIds(loadedConversionCard?.conversions || {}, loadedConversionCard?.converterOrder || []).length > 1);
    syncLoadedConverterControl();
  }

  async function refreshLoadedConverterState(url) {
    if (!url) {
      setLoadedConversionCard(null, '');
      return;
    }
    if (!conversionCardByUrl.has(canonicalSampleUrl(url)) && looksLikeAssetExplorerConversion(url)) {
      await loadAssetExplorerCards();
    }
    const match = conversionCardByUrl.get(canonicalSampleUrl(url));
    setLoadedConversionCard(match?.card || null, match?.converter || '');
    if (match?.converter) setSelectedConverter(match.converter);
  }

  function loadConvertedVariant(converter) {
    const normalized = normalizeConverterId(converter);
    const url = loadedConversionCard?.conversions?.[normalized];
    if (!url || canonicalSampleUrl(url) === canonicalSampleUrl(filename)) return;
    const link = document.createElement('a');
    link.className = 'file gallery-card';
    link.href = sampleHref(url);
    link.dataset.name = loadedConversionCard.name || 'Model';
    return loadFromFileLink(link);
  }

  function sampleHref(url) {
    return '?file=' + encodeURIComponent(url);
  }

  function needleCloudScreenshotThumbnail(assetUrl) {
    const url = new URL(assetUrl);
    url.pathname = url.pathname.replace(/\/file(?:\.[^/?#]+)?$/, '/screenshot.needle.webp');
    return url.href;
  }

  // Build a "N textures · M anims · K ext" line from Asset Explorer metadata.
  function assetExplorerMetaLine(model) {
    const info = model.info || {};
    const bits = [];
    if (info.textures) bits.push(info.textures + (info.textures === 1 ? ' texture' : ' textures'));
    if (info.animations) bits.push(info.animations + (info.animations === 1 ? ' anim' : ' anims'));
    if (Array.isArray(model.extensions) && model.extensions.length) bits.push(model.extensions.length + ' ext');
    return bits.join(' · ');
  }

  function addConversion(conversions, order, converter, url, meta = {}) {
    const id = normalizeConverterId(converter);
    if (!id || !url) return;
    if (!Object.prototype.hasOwnProperty.call(conversions, id)) order.push(id);
    conversions[id] = url;
    registerConverterMeta({ ...meta, id });
  }

  function collectAssetExplorerConversions(model) {
    const conversions = {};
    const order = [];
    const metadata = {};

    for (const conversion of assetExplorerConversionEntries(model)) {
      const converter = conversion.id || conversion.converter || conversion.suffix || conversion.label;
      const url = conversion.usdz || conversion.usdzUri || conversion.usdzUrl || conversion.downloadUri || conversion.url || conversion.href;
      addConversion(conversions, order, converter, url, {
        id: converter,
        converter: conversion.converter,
        label: conversion.label || conversion.shortLabel || conversion.name,
        name: conversion.label || conversion.shortLabel || conversion.name,
        version: conversion.version || conversion.versionLabel,
        versionLabel: conversion.versionLabel,
        title: conversion.description,
        description: conversion.description,
        thumbnail: conversion.thumbnail || conversion.screenshotUri,
        icon: conversion.icon || conversion.logo,
      });
    }

    addConversion(conversions, order, originalGltfConverter.id, model.assets?.glb, originalGltfConverter);
    for (const id of order) metadata[id] = converterMetadataById.get(id) || defaultConverterMeta(id);
    return { conversions, order, metadata };
  }

  function assetExplorerModelToCard(model) {
    if (isExcludedAssetExplorerModel(model)) return null;
    const { conversions, order, metadata } = collectAssetExplorerConversions(model);
    const url = pickConversionUrl(conversions, selectedConverter, order);
    if (!url) return null;
    return {
      name: model.name || model.slug || 'Model',
      catalogNames: [model.name, model.slug],
      meta: assetExplorerMetaLine(model),
      thumbnail: model.thumbnail || model.previewUri,
      conversions,
      converterOrder: order,
      converterMetadata: metadata,
      url,
      tags: model.tags || [],
    };
  }

  function isExcludedAssetExplorerModel(model) {
    return [model?.slug, model?.name, model?.label]
      .map(normalizeModelKey)
      .some(key => EXCLUDED_ASSET_EXPLORER_MODEL_KEYS.has(key));
  }

  async function loadGltfTagIndex() {
    if (gltfTagIndex) return gltfTagIndex;
    if (gltfTagIndexPromise) return gltfTagIndexPromise;
    gltfTagIndexPromise = (async () => {
      const index = new Map();
      try {
        const res = await fetch(GLTF_SAMPLE_ASSETS_INDEX);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const entries = await res.json();
        gltfSampleEntries = Array.isArray(entries) ? entries : [];
        for (const entry of gltfSampleEntries) {
          const tags = normalizeGltfTags(entry.tags);
          for (const key of [entry.name, entry.label]) {
            const normalized = normalizeModelKey(key);
            if (normalized) index.set(normalized, tags);
          }
        }
      } catch (err) {
        trackError('gltf_tag_index_fetch', err, { index: GLTF_SAMPLE_ASSETS_INDEX });
      }
      gltfTagIndex = index;
      return gltfTagIndex;
    })();
    return gltfTagIndexPromise;
  }

  function normalizeGltfTags(tags) {
    const values = Array.isArray(tags) ? tags : [];
    return [...new Set(values
      .map((tag) => String(tag || '').trim())
      .filter(Boolean))];
  }

  function assetExplorerConversionEntries(model) {
    return [
      ...(Array.isArray(model?.conversions) ? model.conversions : []),
      ...(Array.isArray(model?.paths?.conversions) ? model.paths.conversions : []),
    ].filter(conversion => {
      if (!conversion || conversion.available === false) return false;
      return Boolean(conversion.usdz || conversion.usdzUri || conversion.usdzUrl || conversion.downloadUri || conversion.url || conversion.href);
    });
  }

  function attachGltfTags(model, tagIndex) {
    const slugTags = tagIndex.get(normalizeModelKey(model.slug));
    const nameTags = tagIndex.get(normalizeModelKey(model.name));
    const sampleAssetTags = Array.isArray(slugTags)
      ? slugTags
      : (Array.isArray(nameTags) ? nameTags : []);
    return { ...model, tags: [...sampleAssetTags] };
  }

  function prettySampleLabel(value) {
    return String(value || '')
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (match) => match.toUpperCase());
  }

  function normalizeUsdWgPath(value) {
    const path = String(value || '').replace(/^\/+/, '');
    return path && !path.endsWith('/') ? `${path}/` : path;
  }

  function usdWgGroupId(path) {
    const normalized = normalizeUsdWgPath(path);
    return normalized ? `usd-wg:${normalized}` : 'usd-wg';
  }

  function usdWgPathFromGroupId(groupId) {
    return String(groupId || '').startsWith('usd-wg:')
      ? normalizeUsdWgPath(String(groupId).slice('usd-wg:'.length))
      : '';
  }

  function needleFixtureGroup(asset) {
    return String(asset?.group || 'Other').trim() || 'Other';
  }

  function needleFixtureGroupId(group) {
    return `needle:${encodeURIComponent(group)}`;
  }

  function needleFixtureGroupFromId(groupId) {
    return String(groupId || '').startsWith('needle:')
      ? decodeURIComponent(String(groupId).slice('needle:'.length))
      : '';
  }

  function topLevelSampleGroup(groupId) {
    const value = String(groupId || '');
    if (value.startsWith('usd-wg:')) return 'usd-wg';
    if (value.startsWith('usd-museum:')) return 'usd-museum';
    if (value.startsWith('gltf:')) return 'gltf';
    if (value.startsWith('gltf-samples:')) return 'gltf-samples';
    if (value.startsWith('needle:')) return 'needle';
    if (value.startsWith('simready-central:')) return 'simready-central';
    return sampleGroups.has(value) ? value : 'gltf';
  }

  function syncSampleTreeVisibility(groupId = selectedSampleGroup) {
    const activeTopLevel = topLevelSampleGroup(groupId);
    for (const folder of sampleGroupList.querySelectorAll('.sample-library')) {
      // Keep the other libraries available in the same tree. Selecting a child
      // reveals its ancestors without collapsing folders the user opened.
      if (groupId !== activeTopLevel && folder.dataset.library === activeTopLevel) folder.open = true;
    }
  }

  function compareGltfTags(a, b) {
    const left = String(a || '');
    const right = String(b || '');
    if (left === 'showcase' && right !== 'showcase') return -1;
    if (right === 'showcase' && left !== 'showcase') return 1;
    return prettySampleLabel(left).localeCompare(prettySampleLabel(right));
  }

  function usdWgEntryBucket(entry) {
    const path = normalizeUsdWgPath(entry?.path);
    if (path.startsWith('full_assets/')) return 0;
    if (path.startsWith('test_assets/')) return 1;
    return 2;
  }

  function sortUsdWgEntries(entries) {
    return [...(entries || [])].sort((a, b) => {
      const bucket = usdWgEntryBucket(a) - usdWgEntryBucket(b);
      if (bucket) return bucket;
      return prettySampleLabel(a?.name).localeCompare(prettySampleLabel(b?.name));
    });
  }

  function findUsdWgEntry(path, entry = usdWgManifest?.root) {
    const normalized = normalizeUsdWgPath(path);
    if (!entry || normalizeUsdWgPath(entry.path) === normalized) return entry || null;
    for (const child of entry.children || []) {
      const result = findUsdWgEntry(normalized, child);
      if (result) return result;
    }
    return null;
  }

  function collectUsdWgCards(entry, cards = []) {
    for (const item of entry?.items || []) {
      const folder = String(item.assetPath || item.path || '').split('/').slice(0, -1).join('/');
      cards.push({
        name: item.name || 'USD Asset',
        meta: [String(item.ext || '').replace('.', '').toUpperCase(), folder].filter(Boolean).join(' · '),
        thumbnail: item.thumbnail,
        url: item.url,
      });
    }
    for (const child of sortUsdWgEntries(entry?.children)) collectUsdWgCards(child, cards);
    return cards;
  }

  function createSampleTreeControl({ groupId, name, count, hasChildren }, depth) {
    const control = document.createElement(hasChildren ? 'summary' : 'button');
    control.className = 'sample-group-button sample-folder-button';
    control.dataset.sampleGroup = groupId;
    control.style.setProperty('--depth', String(depth));
    if (!hasChildren) control.type = 'button';

    const label = document.createElement('span');
    label.textContent = name;
    control.appendChild(label);

    const countEl = document.createElement('small');
    countEl.textContent = String(count || 0);
    control.appendChild(countEl);
    return control;
  }

  function createUsdWgTreeControl(entry, depth) {
    const hasChildren = !!entry.children?.length;
    return createSampleTreeControl({
      groupId: usdWgGroupId(entry.path),
      name: prettySampleLabel(entry.name),
      count: entry.totalChildren || entry.items?.length || 0,
      hasChildren,
    }, depth);
  }

  function createNeedleTreeControl(group, count) {
    return createSampleTreeControl({
      groupId: group === 'cloud' ? NEEDLE_CLOUD_GROUP_ID : needleFixtureGroupId(group),
      name: group === 'cloud' ? 'Needle Cloud' : prettyNeedleFixtureGroupLabel(group),
      count,
      hasChildren: false,
    }, 1);
  }

  function renderUsdWgTreeEntry(entry, depth = 1) {
    if (entry.children?.length) {
      const details = document.createElement('details');
      details.className = 'sample-folder';
      const folderId = usdWgGroupId(entry.path);
      details.open = expandedSampleFolders.has(folderId);
      details.addEventListener('toggle', () => {
        if (details.open) expandedSampleFolders.add(folderId); else expandedSampleFolders.delete(folderId);
        saveSamplePicker(false);
      });
      details.appendChild(createUsdWgTreeControl(entry, depth));
      const children = document.createElement('div');
      children.className = 'sample-folder-children';
      for (const child of sortUsdWgEntries(entry.children)) children.appendChild(renderUsdWgTreeEntry(child, depth + 1));
      details.appendChild(children);
      return details;
    }
    return createUsdWgTreeControl(entry, depth);
  }

  function renderUsdWgTree() {
    if (!usdWgGroupTree || usdWgTreeRendered || !usdWgManifest?.root) return;
    usdWgGroupTree.textContent = '';
    for (const child of sortUsdWgEntries(usdWgManifest.root.children)) {
      usdWgGroupTree.appendChild(renderUsdWgTreeEntry(child));
    }
    usdWgTreeRendered = true;
    syncSampleTreeVisibility();
  }

  function renderGltfTagTree(tree, library, cards) {
    const counts = new Map();
    for (const card of cards) {
      for (const tag of normalizeGltfTags(card.tags)) {
        counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    const tags = [...counts].sort(([a], [b]) => compareGltfTags(a, b));
    tree.replaceChildren(...tags.map(([tag, count]) => createSampleTreeControl({
      groupId: `${library}:${encodeURIComponent(tag)}`,
      name: prettySampleLabel(tag),
      count,
      hasChildren: false,
    }, 1)));
  }

  function fixtureThumbnailPath(asset) {
    if (asset?.thumbnail) return asset.thumbnail;
    if (asset?.executable) return '';
    const root = String(asset?.root || '').trim();
    if (!root) return '';
    const slug = root
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    return slug ? `thumbnails/${slug}.png` : '';
  }

  function needleFixtureGroups() {
    const groups = new Map();
    for (const asset of testAssetLibrary) {
      const group = needleFixtureGroup(asset);
      const cards = groups.get(group) || [];
      cards.push(needleFixtureCard(asset, group));
      groups.set(group, cards);
    }
    for (const cards of groups.values()) {
      cards.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }
    return groups;
  }

  function needleFixtureCard(asset, group = needleFixtureGroup(asset)) {
    const thumbnail = fixtureThumbnailPath(asset);
    const rootFolder = String(asset?.root || asset?.files?.[0] || '').replace(/^\/+/, '').split('/')[0] || '';
    const groupLabel = prettyNeedleFixtureGroupLabel(group);
    const folderLabel = prettyNeedleFixtureFolderLabel(rootFolder);
    const meta = (asset.executable ? [groupLabel, asset.exampleGroup] : [groupLabel, folderLabel]).filter((label, index, labels) => label && labels.indexOf(label) === index);
    return {
      name: asset.label || asset.root || 'Fixture',
      meta: meta.join(' · '),
      url: testFixtureUrl(asset.root),
      thumbnail: thumbnail ? testFixtureUrl(thumbnail) : undefined,
      icon: asset.executable ? 'terminal' : undefined,
    };
  }

  function sortedNeedleFixtureGroups() {
    return [...needleFixtureGroups().keys()].sort((a, b) => prettyNeedleFixtureGroupLabel(a).localeCompare(prettyNeedleFixtureGroupLabel(b)));
  }

  function prettyNeedleFixtureGroupLabel(group) {
    return String(group || 'Other');
  }

  function prettyNeedleFixtureFolderLabel(folder) {
    const labels = new Map([
      ['asset-explorer', 'Asset Explorer'],
      ['materialx', 'MaterialX'],
      ['usd-concepts', 'USD Concepts'],
      ['usdz-nested-material-src', 'USDZ Nested Material Src'],
    ]);
    return labels.get(String(folder || '')) || prettySampleLabel(folder);
  }

  function setLibraryCount(group, count) {
    const control = sampleGroupList.querySelector(`[data-sample-group="${group}"]`);
    if (!control) return;
    let total = control.querySelector(':scope > small');
    if (!total) {
      total = document.createElement('small');
      control.append(total);
    }
    total.textContent = String(count);
  }

  function renderNeedleTree() {
    if (!needleGroupTree || needleTreeRendered) return;
    needleGroupTree.textContent = '';
    needleGroupTree.appendChild(createNeedleTreeControl('cloud', needleCloudCards.length));
    const groups = needleFixtureGroups();
    for (const group of sortedNeedleFixtureGroups()) {
      needleGroupTree.appendChild(createNeedleTreeControl(group, groups.get(group)?.length || 0));
    }
    setLibraryCount('needle', needleCloudCards.length + testAssetLibrary.length);
    needleTreeRendered = true;
    syncSampleTreeVisibility();
  }

  function simreadyPublisherFromGroup(groupId) {
    const prefix = 'simready-central:';
    return groupId.startsWith(prefix) ? decodeURIComponent(groupId.slice(prefix.length)) : '';
  }

  async function loadSimreadyCentralCards(publisher, {silent = false} = {}) {
    try {
      const {cards, publishers} = await simreadyCentralLibrary.load();
      if (!simreadyCentralGroupTree.hasChildNodes()) {
        for (const [name, assets] of publishers) {
          simreadyCentralGroupTree.append(createSampleTreeControl({
            groupId: `simready-central:${encodeURIComponent(name)}`, name, count: assets.length, hasChildren: false,
          }, 1));
        }
        setLibraryCount('simready-central', cards.length);
      }
      return publisher ? publishers.get(publisher) || [] : cards;
    } catch (error) {
      if (!silent && topLevelSampleGroup(selectedSampleGroup) === 'simready-central') {
        setGalleryStatus('Couldn’t load SimReady Central.', true);
      }
      trackError('simready_central_catalog', error);
      return [];
    }
  }

  function updateSimreadyProfileCounts(scope) {
    const key = scope && JSON.stringify(scope);
    if (key === (simreadyProfileCounts?.key ?? null)) return;
    simreadyProfileCounts?.controller.abort();
    simreadyProfileCounts = null;
    if (!scope) return;
    const controller = new AbortController();
    simreadyProfileCounts = {key, controller};
    const options = [...simreadyProfile.options].filter(option => option.value);
    for (const option of options) {
      option.textContent = option.value;
      option.disabled = false;
    }
    setTimeout(() => {
      if (controller.signal.aborted) return;
      for (const option of options) {
        simreadyCentralLibrary.profileCount({...scope, profile: option.value, signal: controller.signal}).then(count => {
          if (controller.signal.aborted || count === null) return;
          option.textContent = `${option.value} (${count.toLocaleString()})`;
          option.disabled = count === 0;
        }).catch(() => { /* Keep options selectable when their count is unavailable. */ });
      }
    }, scope.description ? 400 : 0);
  }

  async function fetchSimreadySearchPage(search) {
    const {cards, cursor} = await simreadyCentralLibrary.search({
      ...search.options, cursor: search.cursor, signal: search.controller.signal,
    });
    search.controller.signal.throwIfAborted();
    for (const card of cards) if (!search.cards.has(card.url)) search.cards.set(card.url, card);
    if (cursor && !search.cursors.has(cursor)) {
      search.cursors.add(cursor);
      search.cursor = cursor;
    } else search.cursor = null;
    return [...search.cards.values()];
  }

  simreadyMore.addEventListener('click', async () => {
    const search = simreadySearch;
    if (!search?.cursor || simreadyMore.disabled) return;
    simreadyMore.disabled = true;
    setGalleryStatus('Loading more results…');
    try {
      const cards = await fetchSimreadySearchPage(search);
      if (simreadySearch !== search) return;
      const scroll = galleryGrid.scrollTop;
      buildGalleryCards(cards);
      galleryGrid.scrollTop = scroll;
      simreadyMore.hidden = !search.cursor;
      setGalleryStatus('');
    } catch (error) {
      if (search.controller.signal.aborted) return;
      setGalleryStatus('Couldn’t load more results.', true);
      trackError('simready_central_search', error);
    } finally {
      if (simreadySearch === search) simreadyMore.disabled = false;
    }
  });

  async function loadNeedleCards(group) {
    renderNeedleTree();
    if (group === 'cloud') return needleCloudCards;
    const groups = needleFixtureGroups();
    if (group) return groups.get(group) || [];
    const fixtureCards = sortedNeedleFixtureGroups().flatMap((name) => groups.get(name) || []);
    return [...needleCloudCards, ...fixtureCards];
  }

  async function loadUsdWgManifest() {
    if (usdWgManifest) return usdWgManifest;
    if (usdWgManifestPromise) return usdWgManifestPromise;
    usdWgManifestPromise = (async () => {
      const res = await fetch(USD_WG_MANIFEST_URL);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      usdWgManifest = await res.json();
      setLibraryCount('usd-wg', collectUsdWgCards(usdWgManifest.root).length);
      renderUsdWgTree();
      return usdWgManifest;
    })();
    return usdWgManifestPromise;
  }

  async function loadUsdWgCards(path) {
    try {
      setGalleryStatus('Loading USD-WG catalog…');
      await loadUsdWgManifest();
      const entry = findUsdWgEntry(path) || usdWgManifest.root;
      return collectUsdWgCards(entry);
    } catch (err) {
      usdWgManifestPromise = null;
      setGalleryStatus('Couldn’t load the USD-WG catalog.', true);
      trackError('usd_wg_manifest_fetch', err, { manifest: USD_WG_MANIFEST_URL });
      return [];
    }
  }

  async function loadGltfCards(tag) {
    await loadAssetExplorerCards();
    if (!tag) return convertedModels;
    return convertedModels.filter(card => (card.tags || []).includes(tag));
  }

  async function loadGltfSourceCards(tag) {
    await loadAssetExplorerCards();
    const cards = tag ? originalGltfModels.filter(card => normalizeGltfTags(card.tags).includes(tag)) : originalGltfModels;
    return cards.map(card => ({
      ...card,
      url: card.conversions[originalGltfConverter.id],
      conversions: {[originalGltfConverter.id]: card.conversions[originalGltfConverter.id]},
      converterOrder: [originalGltfConverter.id],
    }));
  }

  async function loadAssetExplorerCards({silent = false} = {}) {
    if (galleryModels) return galleryModels;
    if (galleryFetchPromise) return galleryFetchPromise;
    galleryFetchStarted = true;
    galleryFetchPromise = (async () => {
    if (!silent) setGalleryStatus('Loading sample models…');
    try {
      const [data, tagIndex] = await Promise.all([
        fetch(ASSET_EXPLORER_API).then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        }).catch(error => {
          console.warn('USD conversions unavailable:', error);
          return {models: []};
        }),
        loadGltfTagIndex(),
      ]);
      const models = Array.isArray(data.models) ? data.models : [];
      convertedModels = models.map(model => assetExplorerModelToCard(attachGltfTags(model, tagIndex))).filter(Boolean);
      galleryModels = mergeGltfSampleCards(gltfSampleEntries, convertedModels);
      originalGltfModels = galleryModels.filter(card => card.conversions?.[originalGltfConverter.id]);
      setLibraryCount('gltf', convertedModels.length);
      setLibraryCount('gltf-samples', originalGltfModels.length);
      for (const card of galleryModels) indexConversionCard(card);
      registerConverterMetadataForCards(galleryModels);
      renderGltfTagTree(gltfGroupTree, 'gltf', convertedModels);
      renderGltfTagTree(gltfSamplesGroupTree, 'gltf-samples', originalGltfModels);
      syncSampleTreeVisibility();
      if (!silent && !galleryModels.length) setGalleryStatus('No sample models available right now.', true);
      return galleryModels;
    } catch (err) {
      galleryFetchStarted = false; // allow a retry on next open
      galleryFetchPromise = null;
      if (!silent) setGalleryStatus('Couldn’t load sample models. Try the external library link instead.', true);
      trackError('gallery_fetch', err, { api: ASSET_EXPLORER_API });
      return [];
    }
    })();
    return galleryFetchPromise;
  }

  let lastGalleryCardsSignature = null;

  function registerConverterMetadataForCards(cards) {
    for (const card of cards || []) {
      for (const meta of Object.values(card.converterMetadata || {})) registerConverterMeta(meta);
    }
  }

  function galleryCardUrlForItem(item) {
    const conversions = item?.conversions || {};
    const converterOrder = item?.converterOrder || [];
    return pickConversionUrl(conversions, selectedConverter, converterOrder) || item?.url || '';
  }

  function syncGalleryCardConverterUrls() {
    if (!galleryGrid) return;
    for (const card of galleryGrid.querySelectorAll('.gallery-card')) {
      let conversions = {};
      let converterOrder = [];
      try {
        conversions = JSON.parse(card.dataset.conversions || '{}');
        converterOrder = JSON.parse(card.dataset.converterOrder || '[]');
      } catch {
        continue;
      }
      const url = pickConversionUrl(conversions, selectedConverter, converterOrder);
      if (url) card.href = sampleHref(url);
    }
  }

  function normalizedTestUrl(value) {
    try {
      const url = new URL(value, window.location.href);
      url.hash = '';
      return url.href;
    } catch {
      return String(value || '');
    }
  }

  function addDebugLoadTarget(targets, seen, target) {
    const url = target?.url;
    if (!url) return;
    const key = [
      target.source || '',
      target.root || '',
      target.converter || '',
      normalizedTestUrl(url),
    ].join('|');
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({
      source: target.source || 'unknown',
      name: target.name || target.label || url.split('/').pop() || 'asset',
      url,
      root: target.root || '',
      converter: target.converter || '',
      files: Array.isArray(target.files) ? [...target.files] : [],
      ...(target.executable && {executable: target.executable}),
    });
  }

  function addCardDebugLoadTargets(targets, seen, source, card) {
    const conversions = card?.conversions || {};
    const converter = pickConverterId(conversions, selectedConverter, card?.converterOrder || []);
    if (converter) {
      addDebugLoadTarget(targets, seen, {
        source,
        name: card.name,
        url: conversions[converter],
        converter,
      });
    } else {
      addDebugLoadTarget(targets, seen, {
        source,
        name: card?.name,
        url: card?.url,
      });
    }
  }

  async function collectDebugLoadTargets(sources) {
    const targets = [];
    const seen = new Set();
    const includes = source => !sources || sources.includes(source);
    const [assetExplorerCards, usdWgManifestValue] = await Promise.all([
      includes('gltf-conversions') ? loadAssetExplorerCards() : [],
      includes('usd-wg') ? loadUsdWgManifest().catch(err => {
        if (sources) throw err;
        console.warn("Debug test could not load USD-WG manifest", err);
        return null;
      }) : null,
    ]);

    for (const card of assetExplorerCards || []) {
      addCardDebugLoadTargets(targets, seen, 'gltf-conversions', card);
    }

    if (usdWgManifestValue?.root) {
      for (const card of collectUsdWgCards(usdWgManifestValue.root)) {
        addCardDebugLoadTargets(targets, seen, 'usd-wg', card);
      }
    }

    for (const card of includes('needle-cloud') ? needleCloudCards : []) {
      addCardDebugLoadTargets(targets, seen, 'needle-cloud', card);
    }

    for (const asset of includes('needle-fixture') ? testAssetLibrary : []) {
      addDebugLoadTarget(targets, seen, {
        source: 'needle-fixture',
        name: asset.label || asset.root,
        url: testFixtureUrl(asset.root),
        root: asset.root,
        files: asset.files || [],
        executable: asset.executable,
      });
    }

    return targets;
  }

  async function fetchContentLength(url) {
    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (!response.ok) return null;
      const length = Number(response.headers.get('content-length'));
      return Number.isFinite(length) ? length : null;
    } catch {
      return null;
    }
  }

  async function preflightDebugTarget(target) {
    if (catalogAssetForUrlPath(target.url)?.executable) return null;
    if (target.files?.length) return null;
    try {
      const response = await fetch(target.url, { method: 'HEAD', cache: 'no-store' });
      if (response.ok) return null;
      return {
        status: response.status,
        reason: `Skipped unavailable asset: HTTP ${response.status}`,
      };
    } catch {
      return null;
    }
  }

  async function totalDebugTargetSize(target) {
    const urls = target.files?.length
      ? Array.from(new Set([...(target.files || []), target.root].filter(Boolean))).map(path => testFixtureUrl(path))
      : [target.url];
    let total = 0;
    let known = true;
    const files = [];
    for (const url of urls) {
      const size = await fetchContentLength(url);
      files.push({ url, size });
      if (typeof size === 'number') total += size;
      else known = false;
    }
    return {
      totalFileSize: known ? total : null,
      totalFileSizeKnown: known,
      files,
    };
  }

  function countUsdFileSystemFiles(path = '/') {
    if (!USD?.FS_readdir || !USD?.FS_analyzePath) return 0;
    let count = 0;
    const ignoredDirectories = new Set(['/dev/', '/proc/', '/home/', '/tmp/', '/usd/']);
    const walk = (directory) => {
      let entries = [];
      try {
        entries = USD.FS_readdir(directory);
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry === '.' || entry === '..') continue;
        const directoryPath = `${directory}${entry}/`;
        let data = null;
        try {
          data = USD.FS_analyzePath(directoryPath);
        } catch {
          data = null;
        }
        if (data?.object?.node_ops?.readdir) {
          if (!ignoredDirectories.has(directoryPath)) walk(directoryPath);
          continue;
        }
        count++;
      }
    };
    walk(path);
    return count;
  }

  function createDebugTestConsoleCapture() {
    const warnings = [];
    const errors = [];
    const onWarning = (...args) => warnings.push(args.map(String).join(' '));
    const onError = (...args) => errors.push(args.map(String).join(' '));
    const warnListener = event => onWarning(...(event.detail || []));
    const errorListener = event => onError(...(event.detail || []));
    return {
      warnings,
      errors,
      mark() {
        return { warnings: warnings.length, errors: errors.length };
      },
      since(mark) {
        return {
          warnings: warnings.slice(mark.warnings),
          errors: errors.slice(mark.errors),
        };
      },
      attach() {
        window.addEventListener('usd-viewer-console-warn', warnListener);
        window.addEventListener('usd-viewer-console-error', errorListener);
      },
      detach() {
        window.removeEventListener('usd-viewer-console-warn', warnListener);
        window.removeEventListener('usd-viewer-console-error', errorListener);
      },
    };
  }

  async function loadDebugTarget(target) {
    const link = {
      href: sampleHref(target.url),
      dataset: { name: target.name || '' },
      textContent: target.name || target.url,
    };
    const previousWaitForMaterials = waitForMaterials;
    waitForMaterials = true;
    try {
      await loadFromFileLink(link);
      await currentHydraHandle?.materialsReady?.();
      if (!ready) {
        throw new Error(`Viewer did not reach ready state for ${target.url}`);
      }
    } finally {
      waitForMaterials = previousWaitForMaterials;
    }
  }

  async function runDebugAssetTest(options = {}) {
    const button = document.getElementById('debug-test-button');
    const originalButtonText = button?.textContent || 'Test';
    let progressTimer = 0;
    let currentProgress = { current: 0, completed: 0, total: 0, started: 0 };
    const formatEta = (remainingMs) => {
      const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
      const minutes = Math.floor(seconds / 60);
      const rest = seconds % 60;
      return `-${minutes}:${String(rest).padStart(2, '0')}`;
    };
    const updateProgressButton = () => {
      if (!button || !currentProgress.total) return;
      const elapsed = performance.now() - currentProgress.started;
      const done = Math.max(0, currentProgress.completed);
      const average = done > 0 ? elapsed / done : 0;
      const remaining = done > 0 ? average * (currentProgress.total - done) : 0;
      button.textContent = `${currentProgress.current}/${currentProgress.total}, ${formatEta(remaining)}`;
    };
    if (button) {
      button.disabled = true;
      button.textContent = '0/0, -0:00';
    }
    const capture = createDebugTestConsoleCapture();
    capture.attach();
    try {
      await usdModuleReadyPromise;
      await waitForAssetCacheReady();
      const startedAt = new Date().toISOString();
      const targets = Array.isArray(options.targets) ? options.targets : await collectDebugLoadTargets();
      const results = [];
      currentProgress = { current: 0, completed: 0, total: targets.length, started: performance.now() };
      updateProgressButton();
      progressTimer = window.setInterval(updateProgressButton, 1000);
      console.log(`[usd-viewer debug test] loading ${targets.length} assets`);

      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        currentProgress.current = i + 1;
        updateProgressButton();
        const mark = capture.mark();
        const entry = {
          index: i,
          source: target.source,
          name: target.name,
          url: target.url,
          root: target.root || undefined,
          converter: target.converter || undefined,
          totalFileSize: null,
          totalFileSizeKnown: false,
          fileSizes: [],
          loadTimeMs: null,
          fileSystemFileCount: 0,
          warnings: [],
          errors: [],
          ok: false,
          skipped: false,
        };
        try {
          const size = await totalDebugTargetSize(target);
          entry.totalFileSize = size.totalFileSize;
          entry.totalFileSizeKnown = size.totalFileSizeKnown;
          entry.fileSizes = size.files;
          const unavailable = await preflightDebugTarget(target);
          if (unavailable) {
            entry.skipped = true;
            entry.ok = true;
            entry.skipReason = unavailable.reason;
            entry.status = unavailable.status;
            results.push(entry);
            currentProgress.completed = i + 1;
            updateProgressButton();
            console.log(`[usd-viewer debug test] ${i + 1}/${targets.length}`, entry);
            continue;
          }
          const started = performance.now();
          await loadDebugTarget(target);
          entry.loadTimeMs = Math.round(performance.now() - started);
          entry.fileSystemFileCount = countUsdFileSystemFiles();
          entry.ok = true;
        } catch (error) {
          entry.errors.push(error?.stack || error?.message || String(error));
        }
        const captured = capture.since(mark);
        entry.warnings.push(...captured.warnings);
        entry.errors.push(...captured.errors);
        results.push(entry);
        currentProgress.completed = i + 1;
        updateProgressButton();
        console.log(`[usd-viewer debug test] ${i + 1}/${targets.length}`, entry);
      }

      const report = {
        startedAt,
        finishedAt: new Date().toISOString(),
        viewerMode,
        count: results.length,
        passed: results.filter(result => !result.skipped && result.ok && result.errors.length === 0).length,
        skipped: results.filter(result => result.skipped).length,
        failed: results.filter(result => !result.skipped && (!result.ok || result.errors.length > 0)).length,
        results,
      };
      console.log("usd-viewer asset test report", report);
      console.log(JSON.stringify(report, null, 2));
      return report;
    } finally {
      capture.detach();
      if (progressTimer) window.clearInterval(progressTimer);
      if (button) {
        button.disabled = false;
        button.textContent = currentProgress.total ? button.textContent : originalButtonText;
      }
    }
  }

  function setupDebugTestButton() {
    const button = document.getElementById('debug-test-button');
    if (!button || !hasDebugUrlParam()) return;
    button.hidden = false;
    button.addEventListener('click', () => {
      runDebugAssetTest().catch(error => {
        console.error("USD Viewer debug asset test failed", error);
        button.disabled = false;
      });
    });
    window.runUsdViewerAssetTest = runDebugAssetTest;
    window.collectUsdViewerDebugTargets = collectDebugLoadTargets;
  }

  function buildGalleryCards(cards) {
    if (!galleryGrid) return;
    // Identity of the rendered set. Re-rendering the SAME set (e.g. re-clicking
    // the current menu item) keeps the existing DOM and active-card highlight.
    // Converter-only changes don't come through here, so a card-identity
    // signature is enough.
    const signature = cards.map(c =>
      (c.name || '') + '#' +
      Object.keys(c.conversions || {}).sort().join(',') + '#' +
      (c.url || '')
    ).join('~');
    if (signature === lastGalleryCardsSignature && galleryGrid.children.length) return;
    lastGalleryCardsSignature = signature;
    galleryGrid.textContent = '';
    registerConverterMetadataForCards(cards);
    const currentFile = new URL(location.href).searchParams.get('file');
    const matchesCurrentFile = item => [item.url, ...Object.values(item.conversions || {})].some(value =>
      value && currentFile && new URL(value, location.href).href === new URL(currentFile, location.href).href);
    const hasCurrentCard = cards.some(matchesCurrentFile);
    for (const item of cards) {
      const conversions = item.conversions || {};
      const converterOrder = item.converterOrder || [];
      const url = galleryCardUrlForItem(item);
      if (!url) continue;

      const card = document.createElement('a');
      card.className = 'file gallery-card';
      card.href = sampleHref(url);
      card.draggable = false;
      card.dataset.name = item.name || 'Model';
      if (item.search) card.dataset.search=item.search;
      if (item.source) card.dataset.source=item.source;
      card.dataset.sampleKey = item.url || Object.values(conversions)[0] || item.name || '';
      const rememberedKey = samplePickerPositions.get(selectedSampleGroup)?.selected;
      card.classList.toggle('active', hasCurrentCard ? matchesCurrentFile(item) : card.dataset.sampleKey === rememberedKey);
      card.dataset.conversions = JSON.stringify(conversions);
      card.dataset.converterOrder = JSON.stringify(converterOrder);

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'gallery-thumb-wrap';
      if (item.thumbnail) {
        const img = document.createElement('img');
        img.className = 'gallery-thumb';
        img.loading = 'lazy';
        img.draggable = false;
        // COEP: require-corp blocks no-cors cross-origin images; load via CORS
        // (the API host sends Access-Control-Allow-Origin: *).
        img.crossOrigin = 'anonymous';
        img.alt = card.dataset.name;
        img.dataset.previewKey=item.url||url;
        if (item.thumbnailLight) {img.dataset.previewDark=item.thumbnail;img.dataset.previewLight=item.thumbnailLight;}
        if(item.thumbnail.includes('test-fixtures/thumbnails/'))img.dataset.storm=item.thumbnail;
        img.src = item.thumbnailLight && document.documentElement.dataset.theme==='light'?item.thumbnailLight:item.thumbnail;
        thumbWrap.appendChild(img);
      } else if (item.icon) {
        const icon = viewerIcon(item.icon); icon.classList.add('gallery-placeholder-icon'); thumbWrap.append(icon);
      }
      card.appendChild(thumbWrap);

      const body = document.createElement('div');
      body.className = 'gallery-card-body';
      const name = document.createElement('span');
      name.className = 'gallery-name';
      name.textContent = card.dataset.name;
      body.appendChild(name);
      if (item.meta) {
        const metaEl = document.createElement('span');
        metaEl.className = 'gallery-meta';
        metaEl.textContent = item.meta;
        body.appendChild(metaEl);
      }
      card.appendChild(body);

      galleryGrid.appendChild(card);
    }
  }

  async function selectSampleGroup(groupId) {
    // Corrupt or obsolete stored folder IDs should fall back to a usable library.
    try { decodeURIComponent(groupId); } catch { groupId = 'gltf'; }
    const libraryId = topLevelSampleGroup(groupId);
    const changingLibrary = libraryId !== topLevelSampleGroup(selectedSampleGroup);
    if (changingLibrary) window.usdWorkbench.clearExampleSearch();
    const central = libraryId === 'simready-central';
    const description = exampleSearch.value.trim();
    const cardGroup = description && !central ? libraryId : groupId;
    const publisher = central ? simreadyPublisherFromGroup(groupId) : '';
    const profile = simreadyProfile.value;
    const searchOptions = central && (description || profile) ? {description, publisher, profile} : null;
    const searchKey = searchOptions ? JSON.stringify(searchOptions) : '';
    if (selectedSampleGroup === groupId && galleryCardGroup === cardGroup
      && searchKey === (simreadySearch?.key ?? '') && !simreadySearch?.failed
      && (!renderedSampleGroup || galleryGrid.childElementCount)) return;
    galleryCardGroup = cardGroup;
    simreadySearch?.controller.abort();
    const search = searchOptions ? {
      key: searchKey, options: searchOptions, controller: new AbortController(), cards: new Map(), cursors: new Set(), cursor: null,
    } : null;
    simreadySearch = search;
    simreadyFilters.hidden = !central;
    updateSimreadyProfileCounts(central ? {description, publisher} : null);
    simreadyMore.hidden = true;
    simreadyMore.disabled = false;
    const searchMode = search ? 'remote' : 'local';
    if (galleryGrid.dataset.searchMode !== searchMode) galleryGrid.dataset.searchMode = searchMode;
    if (search && !simreadyCentralGroupTree.hasChildNodes()) void loadSimreadyCentralCards(undefined, {silent: true});
    let group = sampleGroups.get(groupId);
    if (!group && String(groupId || '').startsWith('simready-central:')) {
      group = {title: publisher, load: () => loadSimreadyCentralCards(publisher)};
    }
    if (!group && String(groupId || '').startsWith('usd-wg:')) {
      const path = usdWgPathFromGroupId(groupId);
      const titleSegment = path.split('/').filter(Boolean).at(-1) || 'USD Working Group Assets';
      group = {
        title: prettySampleLabel(titleSegment),
        subtitle: `USD-WG folder: ${path}`,
        load: () => loadUsdWgCards(path),
      };
    }
    if (!group && (libraryId === 'gltf' || libraryId === 'gltf-samples') && groupId.startsWith(libraryId + ':')) {
      const tag = decodeURIComponent(groupId.slice(libraryId.length + 1));
      const loadCards = libraryId === 'gltf' ? loadGltfCards : loadGltfSourceCards;
      group = {
        title: prettySampleLabel(tag),
        subtitle: `glTF Sample Assets tagged ${tag}`,
        load: () => loadCards(tag),
      };
    }
    if (!group && String(groupId || '').startsWith('needle:')) {
      const fixtureGroup = needleFixtureGroupFromId(groupId);
      group = {
        title: fixtureGroup === 'cloud' ? 'Needle Cloud' : prettyNeedleFixtureGroupLabel(fixtureGroup),
        subtitle: fixtureGroup === 'cloud'
          ? 'Hosted USDZ assets with automatic optimization'
          : `Needle fixture group: ${fixtureGroup}`,
        load: () => loadNeedleCards(fixtureGroup),
      };
    }
    group = group || sampleGroups.get('usd-wg');
    if (!group) return;
    saveSamplePicker();
    if (!samplePickerPositions.has(groupId) && !changingLibrary) {
      samplePickerPositions.set(groupId,{grid:0,sidebar:exampleFolders?.scrollTop||0});
    }
    selectedSampleGroup = groupId;
    renderedSampleGroup = '';
    galleryGrid.setAttribute('aria-busy','true');
    const loadVersion = ++galleryLoadVersion;
    saveSamplePicker(false);
    const sourceGroup = sampleGroups.get(cardGroup) || group;
    galleryGrid.setAttribute('aria-label', search ? 'SimReady Central search results' : `${sourceGroup.title} examples`);
    const sourceLink=document.getElementById('examples-source');
    const library = sampleGroups.get(libraryId);
    sourceLink.hidden = !library?.source;
    if (!sourceLink.hidden) {
      sourceLink.href = library.source;
      sourceLink.textContent = library.sourceLabel;
    }
    if (gallerySubtitle) gallerySubtitle.textContent = group.subtitle;
    if (sampleGroupList) {
      for (const button of sampleGroupList.querySelectorAll('[data-sample-group]')) {
        const buttonGroup = button.dataset.sampleGroup || '';
        const active = buttonGroup === groupId;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', active ? 'true' : 'false');
      }
    }
    syncSampleTreeVisibility(groupId);

    setGalleryStatus(search ? 'Searching SimReady Central…' : group.load ? 'Loading sample models…' : '');
    let cards;
    if (search) {
      try {
        if (description) await new Promise(resolve => setTimeout(resolve, 300));
        search.controller.signal.throwIfAborted();
        cards = await fetchSimreadySearchPage(search);
      } catch (error) {
        if (search.controller.signal.aborted) return;
        search.failed = true;
        trackError('simready_central_search', error);
        cards = profile ? [] : await loadSimreadyCentralCards(publisher, {silent: true});
      }
    } else cards = sourceGroup.load ? await sourceGroup.load() : sourceGroup.cards || [];
    if (selectedSampleGroup !== groupId || galleryLoadVersion !== loadVersion) return;
    if (search?.failed) galleryGrid.dataset.searchMode = 'local';
    buildGalleryCards(cards);
    if (!sourceLink.hidden) sourceLink.href = galleryGrid.querySelector('.gallery-card.active')?.dataset.source || library.source;
    renderedSampleGroup = groupId;
    galleryGrid.dataset.exampleGroup=groupId;
    galleryGrid.setAttribute('aria-busy','false');
    // Async library loading may have created its folder buttons after selection.
    for (const button of sampleGroupList?.querySelectorAll('[data-sample-group]') || []) {
      const buttonGroup = button.dataset.sampleGroup;
      const active = buttonGroup === groupId;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    }
    restoreSamplePickerScroll();
    if (search) {
      simreadyMore.hidden = !search.cursor;
      if (search.failed) setGalleryStatus(cards.length ? 'USD Search unavailable. Showing name matches.' : 'USD Search unavailable.', true);
      else setGalleryStatus(cards.length ? '' : 'No matching examples');
    } else if (cards.length) setGalleryStatus('');
    else if (!galleryStatus?.classList.contains('error')) setGalleryStatus('No samples available yet.', true);
  }

  function addOpenUsdTestAssets() {
    if (!exampleFolders) return;
    const grouped = new Map();
    for (const asset of testAssetLibrary) {
      const assets = grouped.get(asset.group) || [];
      assets.push(asset);
      grouped.set(asset.group, assets);
    }

    for (const [group, assets] of grouped) {
      const section = document.createElement('div');
      section.className = 'dropdown-section openusd-test-assets';
      const heading = document.createElement('h4');
      heading.textContent = group;
      section.appendChild(heading);

      for (const asset of assets) {
        const link = document.createElement('a');
        link.className = 'file';
        link.href = sampleHref(testFixtureUrl(asset.root));
        link.dataset.name = asset.label;
        link.dataset.testAssetRoot = asset.root;
        if (asset.files) link.dataset.testAssetFiles = JSON.stringify(asset.files);
        link.textContent = asset.label;
        section.appendChild(link);
      }
      exampleFolders.appendChild(section);
    }
  }

  if (SHOW_OPENUSD_TEST_ASSETS) addOpenUsdTestAssets();

  examplesRoot?.addEventListener('usd-examples-visibility',event=>{
    if(event.detail){restoreSamplePickerScroll();if(!restoreSamplePickerScroll.tracked){restoreSamplePickerScroll.tracked=true;track('open_gallery');}}
    else {saveSamplePicker(false);++pickerRestoreVersion;restoringPicker=false;}
  });
  for (const leaf of sampleGroupList.querySelectorAll('.sample-library-leaf')) leaf.prepend(viewerIcon('folder_open'));
  for (const folder of sampleGroupList.querySelectorAll('.sample-library')) {
    const id=folder.dataset.library;
    folder.open=expandedSampleFolders.has(id) || !savedSamplePicker.libraryFoldersInitialized && id===topLevelSampleGroup(selectedSampleGroup);
    folder.querySelector('summary').prepend(viewerIcon('folder_open'));
    folder.addEventListener('toggle', () => {
      if (folder.open) expandedSampleFolders.add(id); else expandedSampleFolders.delete(id);
      saveSamplePicker(false);
    });
  }
  exampleSearch.disabled=false;
  exampleSearch.addEventListener('input', () => void selectSampleGroup(selectedSampleGroup));
  simreadyProfile.addEventListener('change', () => void selectSampleGroup(selectedSampleGroup));
  const converterToggleActivation = new WeakMap();

  function converterButtonFromEvent(event) {
    return event.target.closest?.('button[data-converter]');
  }

  function wasConverterRecentlyActivated(toggle, converter) {
    const last = converterToggleActivation.get(toggle);
    return last?.converter === converter && performance.now() - last.time < 350;
  }

  function rememberConverterActivation(toggle, converter) {
    converterToggleActivation.set(toggle, { converter, time: performance.now() });
  }

  function activateLoadedConverter(converter) {
    loadedConverter = converter;
    setSelectedConverter(converter);
    loadConvertedVariant(converter)?.catch(error => console.error("Failed to load converted sample", error));
    track('loaded_select_converter', { converter });
  }

  function bindConverterToggle(toggle, activate) {
    if (!toggle) return;
    const activateFromEvent = function(event) {
      const btn = converterButtonFromEvent(event);
      if (!btn || !toggle.contains(btn)) return;
      event.preventDefault();
      event.stopPropagation();
      const converter = normalizeConverterId(btn.dataset.converter);
      if (wasConverterRecentlyActivated(toggle, converter)) return;
      rememberConverterActivation(toggle, converter);
      activate(converter);
    };
    toggle.addEventListener('pointerdown', activateFromEvent, true);
    toggle.addEventListener('mousedown', activateFromEvent, true);
    toggle.addEventListener('click', function(event) {
      const btn = converterButtonFromEvent(event);
      if (!btn || !toggle.contains(btn)) return;
      event.preventDefault();
      event.stopPropagation();
      const converter = normalizeConverterId(btn.dataset.converter);
      if (wasConverterRecentlyActivated(toggle, converter)) return;
      rememberConverterActivation(toggle, converter);
      activate(converter);
    });
  }

  bindConverterToggle(loadedConverterToggle, activateLoadedConverter);
  if (sampleGroupList) {
    sampleGroupList.addEventListener('click', function(event) {
      const button = event.target.closest('[data-sample-group]');
      if (!button) return;
      const groupId = button.dataset.sampleGroup;
      selectSampleGroup(groupId);
      const action='select';
      track('gallery_select_group', { group: groupId, action });
    });
  }
  let countsRequested = false;
  function loadLibraryCounts() {
    if (countsRequested) return;
    countsRequested = true;
    void Promise.allSettled([
      loadUsdWgManifest(),
      loadAssetExplorerCards({silent: true}),
    ]);
  }
  renderNeedleTree();
  examplesRoot.addEventListener('usd-examples-visibility', event => {
    if (event.detail) loadLibraryCounts();
  });
  if (examplesVisible()) loadLibraryCounts();
  syncConverterControls();
  selectSampleGroup(selectedSampleGroup);
  refreshLoadedConverterState(filename);

  function activateFileLink(link) {
    // Keep the library open while replacing the viewport scene.
    if (link.classList.contains('gallery-card')) {
      if (galleryGrid.getAttribute('aria-busy')==='true') return;
      const sourceLink=document.getElementById('examples-source');
      if (!sourceLink.hidden && link.dataset.source) sourceLink.href=link.dataset.source;
      if (galleryGrid) {
        for (const c of galleryGrid.querySelectorAll('.gallery-card.active')) c.classList.remove('active');
        link.classList.add('active');
      }
      samplePickerPositions.set(selectedSampleGroup, {
        ...samplePickerPositions.get(selectedSampleGroup), selected: link.dataset.sampleKey,
      });
      saveSamplePicker();
      window.usdWorkbench?.exampleChosen();
    }
    const target = new URL(link.href, location.href);
    const asset = catalogAssetForUrlPath((target.searchParams.get('file') || '').split('?')[0]);
    const navigation = fixtureNavigation(target.href, asset, viewerMode === VIEWER_MODE_THREE ? 'three' : 'needle', useNodeRenderer);
    if (navigation) { location.href = navigation; return; }
    queueFileLinkLoad(link);
  }

  function fileLinkRequestFrom(link) {
    return {
      href: link.href,
      local: link.local, traverse: link.traverse,
      dataset: { name: link.dataset?.name || "", force:link.dataset?.force },
      textContent: link.textContent || "",
    };
  }

  requestFileLinkLoad=queueFileLinkLoad;
  window.addEventListener('popstate', event => {
    const local = event.state?.usdLocalProject && event.state;
    queueFileLinkLoad({href:location.href, local, traverse:true});
  });

  async function queueFileLinkLoad(link) {
    apiExampleAbort?.abort();
    pendingFileLinkRequest = fileLinkRequestFrom(link);
    if (fileLinkLoadRunning) return;

    fileLinkLoadRunning = true;
    try {
      while (pendingFileLinkRequest) {
        const request = pendingFileLinkRequest;
        pendingFileLinkRequest = null;
        try {
          await loadFromFileLink(request);
        } catch (error) {
          console.error("Failed to load linked USD file", error);
          window.setViewerLoading?.(false); window.hideLoadingOverlay?.();
        }
      }
    } finally {
      fileLinkLoadRunning = false;
      if (pendingFileLinkRequest) {
        queueFileLinkLoad(pendingFileLinkRequest);
      }
    }
  }

  if (galleryGrid) {
    galleryGrid.addEventListener('pointerdown', function(event) {
      if (event.defaultPrevented || event.button !== 0 || event.pointerType === 'touch' || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest && event.target.closest('a.file.gallery-card');
      if (!link || !galleryGrid.contains(link)) return;
      event.preventDefault();
      event.stopPropagation();
      lastPointerActivatedHref = link.href;
      lastPointerActivatedAt = performance.now();
      activateFileLink(link);
    }, true);

    galleryGrid.addEventListener('click', function(event) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest && event.target.closest('a.file.gallery-card');
      if (!link || !galleryGrid.contains(link)) return;
      event.preventDefault();
      event.stopPropagation();
      if (link.href === lastPointerActivatedHref && performance.now() - lastPointerActivatedAt < 750) return;
      activateFileLink(link);
    }, true);
  }

  // Load handler for our curated "a.file" links: the example browser, the Clear
  // button, and the runtime-populated gallery cards. Delegated from the body so
  // dynamically-added cards are covered without re-binding.
  async function loadFromFileLink(link) {
    let params = new Map();
    try {
      params = (new URL(link.href, window.location.href)).searchParams;
    }
    catch {}
    const requestedFilename = params.get("file");
    if (link.local) {
      if (!link.traverse) history.pushState(link.local, '', link.href);
      if (museumProject) { location.reload(); return; }
      await restoreLocalRoot(link.local);
      return;
    }
    if (isUsdMuseumFile(requestedFilename) !== museumProject) {
      if (link.traverse) location.reload();
      else location.assign(projectNavigationUrl(params));
      return;
    }
    const requestedTextures=params.get('textures');
    const textureChanged=['preview','original'].includes(requestedTextures) && requestedTextures!==textureResolution;
    if(textureChanged)textureResolution=requestedTextures;

    if (!textureChanged && link.dataset.force !== 'true' && requestedFilename && requestedFilename === filename && ready && currentHydraHandle && !catalogAssetForUrlPath(requestedFilename)?.executable) {
      return;
    }
    if (requestedFilename) window.showLoadingOverlay?.(link.dataset.name || requestedFilename);

    const sameAsset = !!requestedFilename && requestedFilename === filename;
    filename = requestedFilename || '';
    if (!link.traverse) updateUrl(sameAsset,sameAsset ? undefined : params);
    activeCatalogAsset = catalogAssetForUrlPath((filename || '').split('?')[0]);
    if (window.scene) window.scene.environment = activeCatalogAsset?.environment === 'none' ? null : hostEnvironmentTexture;

    // Distinguish loading a sample from clicking "Clear" (empty file).
    if (filename) {
      // Samples are our own curated links (not user content), so the full
      // name/URL is safe and useful here — unlike user drops.
      const label = (link.dataset.name || link.textContent || '').trim();
      if (!diagnosticsMode()) {
        track('load_sample', { file: filename, label });
      }
      await refreshLoadedConverterState(filename);
    } else {
      if (!diagnosticsMode()) {
        track('clear_model');
      }
      setLoadedConversionCard(null, '');
    }

    for (const axis of ['x','y','z']) {
      const value=params.get('camera'+axis.toUpperCase());
      if (!sameAsset && value != null && Number.isFinite(Number(value))) camera.position[axis]=Number(value);
    }
    window._controls.update(0);

    // Keep the current filename with its retained frame until the replacement
    // has been fetched. Only an explicit Close returns the header to Untitled.
    if (!filename) setFilenameText("");

    const el = document.querySelector("#container");
    el.classList.toggle("have-custom-file", !!filename);

    await clearStage({ clearNeedleEngine: !filename || sameAsset, preserveView:sameAsset, replacing:!!filename });

    if (filename) {
      el.classList.add("have-custom-file");
      messageLog.textContent = "Downloading File " + filename + "...";
      if (window.setViewerLoading) window.setViewerLoading(true);
      const urlPath = filename.split('?')[0];
      const catalogAsset = catalogAssetForUrlPath(urlPath);
      if (catalogAsset?.executable || catalogAsset?.files?.length) {
        await loadCatalogAssetBundle(catalogAsset, filename);
        return;
      }
      // get just the filename, no paths
      const parts = filename.split('/');
      const displayFilename = parts[parts.length - 1];
      await loadUsdFile(undefined, displayFilename, isGltfFileName(urlPath) ? filename : urlPath, true);
    } else {
      window.setViewerLoading?.(false);
      window.hideLoadingOverlay?.();
    }
  }

  // Single delegated listener so that we don't have to reload the entire page,
  // and so gallery cards added after init are handled too.
  document.body.addEventListener('click', function(event) {
    if (event.defaultPrevented) return;
    const link = event.target.closest && event.target.closest('a.file');
    if (!link) return;
    event.preventDefault();
    activateFileLink(link);
  });

  setupDebugTestButton();
  window.__usdViewerUiReady = true;
  
  render();
  
  return Promise.resolve();
}

// Space toggles stage playback; rendering and camera interaction keep running.
document.body.onkeyup = function(e){
  if (e.target.closest?.('input,textarea,select,button,summary,a,[contenteditable]')) return;
  if(e.keyCode == 32){
    if (currentHydraHandle) currentHydraHandle.setPlaying(!currentHydraHandle.isPlaying());
  }
}

async function animate() {
  
  const now = performance.now() / 1000;
  const elapsed = Math.max(0, now - lastAnimationTimeSeconds);
  const dt = Math.min(0.1, elapsed);
  lastAnimationTimeSeconds = now;
  // The presentation controller owns OrbitControls in the Three viewer.
  if (!window.usdRenderModes) window._controls.update(dt);
  if (nativeGltfMixers.length && ready) {
    for (const mixer of nativeGltfMixers) mixer.update(dt);
  }
  if (viewerMode === VIEWER_MODE_THREE && currentHydraHandle && ready) currentHydraHandle.update(elapsed);
  viewerPhysics?.update(dt);
  // A seek presents its completed sample immediately. Leave the next display
  // slot free instead of submitting a second Beauty frame for that same sample.
  if (!presentedSeek || presentedSeek !== currentHydraHandle || currentHydraHandle.isPlaying()) render();
  presentedSeek = undefined;
  requestAnimationFrame( animate.bind(null, timeout, endTimeCode) );
}

function viewportSize() {
  const viewport = window.usdWorkbench?.viewport;
  return { width: Math.max(1, viewport?.clientWidth || window.innerWidth), height: Math.max(1, viewport?.clientHeight || window.innerHeight) };
}
function onWindowResize() { resizeRequested = true; }
function resizeBeforeRender() {
  if (!resizeRequested) return;
  resizeRequested = false;
  const size = viewportSize();
  const pixelRatio = renderer.getPixelRatio();
  const aspect = size.width / size.height;
  if (camera.aspect !== aspect) { camera.aspect = aspect; camera.updateProjectionMatrix(); }
  if (renderer.domElement.width === Math.floor(size.width * pixelRatio) && renderer.domElement.height === Math.floor(size.height * pixelRatio)) return;
  renderer.setSize(size.width, size.height, false);
  window.usdRenderModes?.resize();
}

async function seekViewportTime(handle, time, signal) {
  if (!renderModes) return handle.setTime(time);

  preparingTimelineFrame = signal;
  try {
    await handle.setTime(time);
    signal.throwIfAborted();
    // Keep the composed scene alive and stable while Three prepares its visible
    // pipelines and texture bindings. Present the previous frame until it finishes.
    await handle.readStage(async () => {
      signal.throwIfAborted();
      resizeBeforeRender();
      suiteControls?.updateCamera();
      const camera = window.usdViewportCamera || window.usdRenderCamera || window.camera;
      await renderModes.prepareFrame(camera, signal);
    });
  } finally {
    if (preparingTimelineFrame === signal) preparingTimelineFrame = undefined;
  }
  if (!signal.aborted && currentHydraHandle === handle) { render(); presentedSeek = handle; }
}

function render() {
  if (preparingTimelineFrame || deferRenderGeneration === loadGeneration || currentHydraHandle?.isUpdating) return;
  resizeBeforeRender();
  if (window.usdViewportVisible === false) return;
  if (window.renderer.render && window.scene){
    if (viewerMode === VIEWER_MODE_THREE) suiteControls?.updateCamera();
    const activeCamera = window.usdViewportCamera || window.usdRenderCamera || window.camera;
    if (viewerMode === VIEWER_MODE_THREE && currentHydraHandle && activeCamera && !useCameraLight()) {
      // Hydra invalidates each authored map after a sync. Reuse it between
      // syncs unless simulation or another animation can move its casters.
      const dynamicCasters = Boolean(viewerPhysics) || nativeGltfMixers.length > 0;
      const layers = activeCamera.layers.mask;
      const invalidate = usdShadowMapsDirty || layers !== usdShadowCameraLayers;
      const primitives = currentHydraHandle.scene.children.find(child => child.userData.usdScenePrimitiveRoot);
      for (const object of primitives?.children || []) {
        if (!object.shadow || object.userData.usdShadowEnabled === undefined) continue;
        if (invalidate || object.shadow.autoUpdate !== dynamicCasters) object.shadow.needsUpdate = true;
        object.shadow.autoUpdate = dynamicCasters;
      }
      usdShadowCameraLayers = layers;
      usdShadowMapsDirty = false;
    }
    if (window.renderUsdFrame) window.renderUsdFrame();
    else window.renderer.render(window.scene, activeCamera);
  }
}

async function loadFile(fileOrHandle, isRootFile = true, fullPath = undefined, localNavigation) {
  const generation = loadGeneration;
  try {
    const file = fileOrHandle.getFile ? await fileOrHandle.getFile() : fileOrHandle;
    if (generation !== loadGeneration) return;
    const path = fullPath ?? file.name;
    const relPath = path.replace(/^\/+/, '');
    capturedFiles.push({relativePath:relPath, file});

    const hydraFile = toHydraFile(file, relPath);
    if (!isRootFile) {
      pendingHydraFiles.push(hydraFile);
      return;
    }
    capturedRootFilename = relPath;
    const filesForHydra = [hydraFile, ...pendingHydraFiles.filter(entry => entry.path !== hydraFile.path)];
    pendingHydraFiles = [];
    if (localNavigation) {
      filename = '';
      const restore = localNavigation.restore;
      const project = await rememberLocalProject(filesForHydra, restore?.usdLocalProject);
      if (generation !== loadGeneration) return;
      localProject = project;
      const state = {usdLocalProject:project.id, usdLocalRoot:relPath};
      if (!restore) history.pushState(state, '', projectNavigationUrl([]));
      else if (!restore.usdLocalRoot) history.replaceState(state, '', projectNavigationUrl([]));
    }
    const slash = path.lastIndexOf('/');
    const directory = fullPath === undefined ? '/' : path.slice(0, slash + 1);
    await loadUsdFile(directory, path.slice(slash + 1), fullPath, true, filesForHydra);
  }
  catch(ex) {
    if (generation !== loadGeneration) return;
    if (window.setViewerLoading) window.setViewerLoading(false);
    if (window.hideLoadingOverlay) window.hideLoadingOverlay();
    console.error("Error loading file " + (fileOrHandle && fileOrHandle.name ? fileOrHandle.name : "") + ": " + ex);
    // Include the (truncated, path-stripped) name to debug per-file load crashes.
    trackError('load_file', ex, {
      type: extOf(fileOrHandle && fileOrHandle.name),
      name: safeName(fileOrHandle && fileOrHandle.name),
    });
  }
}

function projectNavigationUrl(targetParams) {
  const url = new URL(location.href);
  for (const key of ['file', 'stageVariant', 'download', 'cameraX', 'cameraY', 'cameraZ']) url.searchParams.delete(key);
  for (const [key, value] of targetParams) url.searchParams.set(key, value);
  return url;
}

async function reopenLocalFiles(files, usdLocalRoot) {
  const usdLocalProject = await saveLocalProject(files);
  history.pushState({usdLocalProject, usdLocalRoot}, '', projectNavigationUrl([]));
  location.reload();
}

async function loadMaterialXFileAsUsd(file, fullPath, localNavigation) {
  const content = await file.text();
  const materialName = inferMaterialXMaterialName(content);
  if (!materialName) {
    const error = new Error(`Could not find a MaterialX material in ${file.name}`);
    console.error(error.message);
    trackError('materialx_preview', error, { type: extOf(file.name), name: safeName(file.name) });
    return;
  }

  await loadFile(file, false, fullPath);
  const wrapper = makeMaterialXReferenceUsda(fullPath, materialName);
  await loadFile(wrapper.file, true, wrapper.path, localNavigation);
}

/**
 * @param {FileSystemDirectoryEntry} directory
 */
async function readDirectory(directory) {
  let entries = [];

  let getAllDirectoryEntries = async (dirReader) => {
    let entries = [];
    let readEntries = async () => {
      let result = await new Promise((resolve, reject) => dirReader.readEntries(resolve, reject));
      if (result.length === 0)
        return entries;
      else
        return entries.concat(result, await readEntries());
    }
    return await readEntries();
  }

  /**
   * @param {FileSystemDirectoryReader} dirReader
   * @param {FileSystemDirectoryEntry} directory
   * @returns {Promise<number>}
   */
  let getEntries = async (directory) => {
    let dirReader = directory.createReader();
    await new Promise(async (resolve, reject) => {
      // Call the reader.readEntries() until no more results are returned.

        const results = await getAllDirectoryEntries(dirReader);

        if (results.length) {
          // entries = entries.concat(results);
          for (let entry of results) {
            if (entry.isDirectory) {
              const foundFiles = await getEntries(entry);
              if (foundFiles === 100)
                console.warn("Found more than 100 files in directory", entry);
            }
            else {
              entries.push(entry);
            }
          }
        }
        resolve(results.length);
    });
  };

  await getEntries(directory);
  return entries;
}

/**
 * @param {FileSystemEntry[]} entries
 */
async function handleFilesystemEntries(entries, restore) {
  openingArchive?.abort();
  const isArchive = entry => entry?.isFile && /\.zip$/i.test(entry.name);
  const archives = entries.filter(isArchive);
  if (archives.length) {
    const opening = new AbortController();
    openingArchive = opening;
    window.showLoadingOverlay?.(archives[0].name);
    try {
      const expanded = [];
      for (const entry of entries) {
        if (!isArchive(entry)) {
          expanded.push(entry);
          continue;
        }
        const archive = await getFile(entry);
        opening.signal.throwIfAborted();
        const files = await unpackDroppedZip(archive, opening.signal);
        const prefix = entries.length === 1 ? '' : (entry.fullPath || '/' + entry.name).slice(0, -4);
        for (const {file, path} of files) expanded.push(droppedFileToEntry(file, prefix + '/' + path));
      }
      entries = expanded;
    } catch (error) {
      if (!opening.signal.aborted) {
        window.hideLoadingOverlay?.();
        window.showLoadError?.(error.message || 'Could not open the ZIP archive.');
      }
      return;
    } finally {
      if (openingArchive === opening) openingArchive = undefined;
    }
  }

  /** @type {FileSystemEntry[]} */
  const allFiles = [];
  const fileIgnoreList = [
    '.gitignore',
    'README.md',
    '.DS_Store',
  ]
  const dirIgnoreList = [
    '.git',
    'node_modules',
  ]

  for (let entry of entries) {
    if (!entry) continue;
    if (debugFileHandling) console.log("file entry", entry)
    if (entry.isFile) {
      if (debugFileHandling) console.log("single file", entry);
      if (fileIgnoreList.includes(entry.name)) {
        continue;
      }
      allFiles.push(entry);
    }
    else if (entry.isDirectory) {
      if (dirIgnoreList.includes(entry.name)) {
        continue;
      }
      const files = await readDirectory(entry);
      if (debugFileHandling) console.log("all files", files);
      for (const file of files) {
        if (fileIgnoreList.includes(file.name)) {
          continue;
        }
        allFiles.push(file);
      }
    }
  }

  // determine which of these is likely the root file
  let rootFileCandidates = [];
  let usdaCandidates = [];
  let materialXCandidates = [];
  let gltfCandidates = [];
  
  // sort so shorter paths come first
  allFiles.sort((a, b) => {
    const diff = a.fullPath.split('/').length - b.fullPath.split('/').length;
    if (diff !== 0) return diff;
    return a.fullPath.localeCompare(b.fullPath);
  });

  // console.log("path candidates", allFiles);

  for (const file of allFiles) {
    if (debugFileHandling) console.log(file);
    // fullPath should only contain one slash, and should contain a valid USD extension
    if(isUsdFileName(file.name)) {
      rootFileCandidates.push(file);
    }
    if(isMaterialXFileName(file.name)) {
      materialXCandidates.push(file);
    }
    if(isGltfFileName(file.name)) {
      gltfCandidates.push(file);
    }
    if(extOf(file.name) == 'usda') {
      usdaCandidates.push(file);
    }
  }

  // Archive roots commonly use .usd with deeper .usda payloads and materials.
  let rootFile = (archives.length ? rootFileCandidates[0] : usdaCandidates[0] || rootFileCandidates[0])
    || materialXCandidates[0] || gltfCandidates[0] || allFiles.find(file => extOf(file.name) === 'drc');
  if (archives.length && !rootFile) {
    window.hideLoadingOverlay?.();
    window.showLoadError?.('The ZIP contains no supported scene files.');
    return;
  }
  if (museumProject && allFiles.length) {
    const files = await Promise.all(allFiles.map(async entry => ({path: entry.fullPath, file: await getFile(entry)})));
    return reopenLocalFiles(files, rootFile?.fullPath.replace(/^\/+/, ''));
  }
  rootFile ||= allFiles[0];

  // TODO if there are still multiple candidates we should ask the user which one to use
  console.log("Assuming this is the root file: " + rootFile?.name); // + ". Total: " + allFiles.length, allFiles.map(f => f.fullPath).join('\n'));

  if (restore?.usdLocalRoot) rootFile = allFiles.find(entry=>entry.fullPath === '/'+restore.usdLocalRoot) || rootFile;
  const replacing = rootFile && (canOpenStageSource(rootFile.name) || isMaterialXFileName(rootFile.name));
  if (replacing) window.showLoadingOverlay?.(rootFile.name);
  const clearing = clearStage({replacing});
  const generation = loadGeneration;
  await clearing;
  if (generation !== loadGeneration) return;

  // remove the root file from the list of all files, we load it last
  if (rootFile) {
    allFiles.splice(allFiles.indexOf(rootFile), 1);
    if (replacing) {
      const paths = [rootFile, ...allFiles].map(entry => ({path:entry.fullPath}));
      window.usdWorkbench?.code.beginLoadingFiles(createLoadingFileInventory(null, null, paths));
    }
  }

  async function getFile(fileEntry) {
    try {
      return new Promise((resolve, reject) => fileEntry.file(resolve, reject));
    } catch (err) {
      console.log(err);
    }
  }

  // Sort so that USD files come last and all references are already there.
  // As long as the root file is the last one this actually shouldn't matter
  allFiles.sort((a, b) => {
    if (isUsdFileName(a.name)) return 1;
    if (isUsdFileName(b.name)) return -1;
    if (isMaterialXFileName(a.name)) return 1;
    if (isMaterialXFileName(b.name)) return -1;
    if (isGltfFileName(a.name)) return 1;
    if (isGltfFileName(b.name)) return -1;
    return 0;
  });

  console.log("All files", allFiles);

  // Privacy-safe aggregate for analytics — total size, file count and the set
  // of extensions only. Never names, paths or URLs (those are user content).
  let droppedBytes = 0;
  const droppedExts = new Set();
  const tallyDropped = (resolved, name) => {
    if (resolved && typeof resolved.size === "number") droppedBytes += resolved.size;
    const e = extOf(name || (resolved && resolved.name));
    if (e) droppedExts.add(e);
  };

  // load all files into memory
  for (const file of allFiles) {
    if (debugFileHandling) console.log("loading file ", file)
    const resolved = await getFile(file);
    if (generation !== loadGeneration) return;
    tallyDropped(resolved, file.name);
    await loadFile(resolved, false, file.fullPath);
  }

  // THEN load the root file if it's a supported format

  if (rootFile) {
    const isSupportedFormat = canOpenStageSource(rootFile.name);
    const isMaterialXRoot = isMaterialXFileName(rootFile.name);
    if (!isSupportedFormat) {
      if (!isMaterialXRoot) {
        console.error("Not a supported file format: ", rootFile.name);
        track('load_unsupported', { method: 'drop', type: extOf(rootFile.name), name: safeName(rootFile.name) });
      }
      else {
        const resolvedRoot = await getFile(rootFile);
        if (generation !== loadGeneration) return;
        tallyDropped(resolvedRoot, rootFile.name);
        track('load_file', {
          method: 'drop',
          files: allFiles.length + 2, // sidecars + MaterialX root + generated USDA wrapper
          size: bucketBytes(droppedBytes),
          types: [...droppedExts, 'usda'].sort().join(','),
          name: safeName(rootFile.name),
        });
        await loadMaterialXFileAsUsd(resolvedRoot, rootFile.fullPath, {restore});
      }
    }
    else {
      const resolvedRoot = await getFile(rootFile);
      if (generation !== loadGeneration) return;
      tallyDropped(resolvedRoot, rootFile.name);
      // One event per drop (not per nested file): aggregate size/count/types,
      // plus the (truncated, path-stripped) root model name.
      track('load_file', {
        method: 'drop',
        files: allFiles.length + 1, // non-root files + the root file
        size: bucketBytes(droppedBytes),
        types: [...droppedExts].sort().join(','),
        name: safeName(rootFile.name),
      });
      await loadFile(resolvedRoot, true, rootFile.fullPath, {restore});
    }
  }
}

function unpackDroppedZip(archive, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./viewer-zip.worker.js', import.meta.url), {type: 'module'});
    const finish = (error, files) => {
      worker.terminate();
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(files);
    };
    const abort = () => finish(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
    worker.onmessage = ({data}) => finish(data.error ? new Error(data.error) : null, data.files);
    worker.onerror = () => finish(new Error('Could not read the ZIP archive.'));
    try { worker.postMessage(archive); }
    catch (error) { finish(error); }
  });
}

/**
 * @param {DragEvent} ev
 */
/** Drop events the viewer has loaded files from, so bubbling does not load them twice. */
const handledDrops = new WeakSet();

function dropHandler(ev) {
  handledDrops.add(ev);
  if (debugFileHandling) console.log('File(s) dropped', ev.dataTransfer?.items, ev.dataTransfer?.files);

  // Prevent default behavior (Prevent file from being opened)
  ev.preventDefault();

  const transfer = ev.dataTransfer;
  if (!transfer) return;
  const entries = [];
  for (const item of transfer.items || []) {
    if (item.kind === 'directory' && item.createReader) {
      entries.push({isDirectory: true, name: item.name, createReader: () => item.createReader()});
      continue;
    }
    if (item.kind !== 'file') continue;
    const entry = item.getAsEntry?.() || item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else {
      const file = item.getAsFile();
      if (file) entries.push(droppedFileToEntry(file));
    }
  }
  if (!entries.length) {
    for (const file of transfer.files) entries.push(droppedFileToEntry(file));
  }
  if (entries.length) {
    handleFilesystemEntries(entries).catch(error => console.error("Failed to load dropped files", error));
  }
}

function droppedFileToEntry(file, fullPath = `/${file.name}`) {
  return {
    isFile: true,
    isDirectory: false,
    name: file.name,
    fullPath,
    file: resolve => resolve(file),
  };
}

function dragOverHandler(ev) {
  ev.preventDefault();
}
});
};
