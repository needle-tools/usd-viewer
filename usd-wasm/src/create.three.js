import { UsdSceneShadows } from "./hydra/sceneShadows.js";
import { threeJsRenderDelegate } from "./hydra/index.js";
import { tryDetermineFileFormat } from "./utils.js";
import { Object3D } from "three";
import { createStageSourcePaths } from "./scene/source-paths.js";
export { USDLoadingManager } from "./bindings/index.js";

/**
 * @param {string} url
 */
function toBrowserFetchableUrl(url) {
    if (url.startsWith("https://github.com/") || url.startsWith("http://github.com/")) {
        url = url.replace("github.com", "raw.githubusercontent.com");
        url = url.replace("/blob/", "/");
    }

    if (url.startsWith("http") || url.startsWith("blob")) {
        return url;
    }

    if (globalThis.location?.href) {
        return new URL(url, globalThis.location.href).href;
    }

    return url;
}

/**
 * @param {unknown} value
 * @returns {value is Promise<unknown>}
 */
function isPromiseLike(value) {
    return !!value && typeof value === "object" && "then" in value;
}

/**
 * @param {unknown} value
 * @returns {number | undefined}
 */
function normalizeComplexity(value) {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value !== "string") return undefined;

    switch (value.toLowerCase()) {
        case "low": return 1.0;
        case "medium": return 1.1;
        case "high": return 1.2;
        case "veryhigh":
        case "very-high":
        case "very_high":
            return 1.3;
        default: {
            const numeric = Number(value);
            return Number.isFinite(numeric) ? numeric : undefined;
        }
    }
}

/** Uniform refine level 3 bounds adaptive cost (edge rate <= 16, triangles <= Very high). */
const ADAPTIVE_COMPLEXITY = 1.3;

/**
 * @param {unknown} value
 */
function isAdaptiveDetail(value) {
    return typeof value === "string" && value.toLowerCase() === "adaptive";
}

/**
 * Apply a detail selection. "adaptive" enables native Bfr limit-surface
 * tessellation; every other value selects uniform refinement.
 * @param {import(".").HydraDriver} driver
 * @param {unknown} value
 * @returns {boolean} whether a detail value was applied
 */
function applyDetail(driver, value) {
    const adaptive = isAdaptiveDetail(value);
    const complexity = adaptive ? ADAPTIVE_COMPLEXITY : normalizeComplexity(value);
    if (complexity === undefined || typeof driver.SetComplexity !== "function") return false;
    const supportsAdaptive = typeof driver.SetAdaptiveSubdivision === "function";
    if (adaptive && !supportsAdaptive) {
        console.warn("Adaptive subdivision is unavailable in this USD runtime; using uniform very-high refinement.");
    }
    if (supportsAdaptive) driver.SetAdaptiveSubdivision(adaptive);
    driver.SetComplexity(complexity);
    return true;
}

/** @param {Awaited<ReturnType<import(".").HydraDriver['GetStage']>>} stage */
function authoredSubdivisionDetail(stage) {
    const root = stage?.GetPseudoRoot?.();
    try {
        const data = /** @type {{needle?: {subdivisionDetail?: string}} | undefined} */ (root?.GetMetadata('customLayerData'));
        if (data?.needle?.subdivisionDetail === 'adaptive') return 'adaptive';
    } finally { root?.delete?.(); }
}

/**
 * @param {string} url
 */
function isUsdPackageUrl(url) {
    const path = url.split(/[?#]/, 1)[0].toLowerCase();
    return path.endsWith(".usdz");
}

/**
 * @template T
 * @param {T | Promise<T>} value
 * @returns {Promise<T>}
 */
async function waitMaybeAsync(value) {
    return await value;
}

/**
 * @param {Promise<unknown>} promise
 * @param {string} label
 * @param {number} timeoutMs
 */
function withTimeout(promise, label, timeoutMs = 15000) {
    let timeout = 0;
    const timeoutPromise = new Promise((resolve) => {
        timeout = setTimeout(() => {
            console.warn(`${label} is still pending after ${timeoutMs}ms.`);
            resolve(undefined);
        }, timeoutMs);
    });
    return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeout));
}

function runHydraDrawAsync(driver, hydraTiming = false) {
    return new Promise((resolve, reject) => {
        const started = driver.DrawAsync(
            () => resolve(),
            (error) => reject(new Error(String(error || "Hydra draw failed"))),
        );
        if (hydraTiming) console.log("Hydra DrawAsync returned", started);
        if (!started) {
            resolve();
        }
    });
}

function hydraTimingEnabled() {
    if (typeof location === "undefined") return false;
    const params = new URLSearchParams(location.search);
    return params.get("hydraTiming") === "1" || params.get("hydraProfile") === "1";
}

function hydraAsyncDrawEnabled() {
    if (typeof location !== "undefined") {
        const params = new URLSearchParams(location.search);
        if (params.get("hydraAsyncDraw") === "0") return false;
        if (params.get("hydraAsyncDraw") === "1") return true;
    }
    if (globalThis.HDEMSCRIPTEN_ASYNC_DRAW === false) return false;
    return true;
}

function disposeObjectTree(root) {
    if (!root) return;
    root.traverse?.((object) => {
        object.geometry?.dispose?.();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
            material?.dispose?.();
        }
    });
    root.parent?.remove(root);
}

/**
 * @param {{USD:import("./types").USD, filepath:string, buffer?:ArrayBuffer, parent?:string,}} opts
 */
async function createFile(opts) {
    if (typeof opts.filepath !== "string") throw new Error("Filepath must be a string");

    let filepath = /** @type {string} */ (opts.filepath);
    let parent = opts.parent || "";

    let arrayBuffer = opts.buffer;
    if (!arrayBuffer) {
        const source = await opts.USD.resolveAssetRequest?.(filepath, {operation:'load', stageUrl:filepath, method:'GET'});
        if (source instanceof ArrayBuffer) arrayBuffer = source;
        else {
            const response = await fetch(source || filepath);
            if (!response.ok) {
                throw new Error(`Failed to fetch USD file ${filepath}: ${response.status} ${response.statusText}`);
            }
            arrayBuffer = await response.arrayBuffer();
        }
    }

    // ensure that file paths are not using slashes
    /** @ts-ignore */
    filepath = filepath.replaceAll(/\\/g, "/").replaceAll("/", "_");

    const format = tryDetermineFileFormat(arrayBuffer);
    const ext = filepath.split(".").pop();
    if (ext !== "usdz" && ext !== "usd" && ext !== "usda" && ext !== "usdc") {
        if (format === "usdz" || format === "usd" || format === "usda" || format === "usdc") {
            filepath += "." + format;
        } else {
            console.warn("Unknown file format - assuming .usdz");
            filepath += ".usdz";
        }
    }
    else if (format !== ext) {
        console.warn("File extension does not match file format", { ext, format });
    }

    if (parent) {
        parent = parent.replaceAll(/\\/g, "/");
        if (parent.startsWith("/")) parent = parent.slice(1);
        if (!parent.endsWith("/")) parent += "/";
        opts.USD.FS_createPath("", parent, true, true);
    }

    // Put a simple USDZ file into the virtual file system so USD can access it
    // Create a file in the virtual file system
    opts.USD.FS_createDataFile(parent, filepath, new Uint8Array(arrayBuffer), true, true, true);
    return "/" + parent + filepath;
}

const driverFactories = new WeakMap();
let nextImportedFileScope = 0;

/**
 * Set up a Three.js Hydra render delegate.
 * @param {import(".").createThreeHydraConfig} config
 * @returns {Promise<import(".").NeedleThreeHydraHandle>}
 */
export async function createThreeHydra(config) {
    if (config.textureMode === 'export' && (config.renderer || config.resolveTextureUrl || config.maxTextureSize)) {
        throw new Error('Export texture mode requires an unrendered stage with original texture sources.');
    }
    const debug = config.debug || false;

    config.USD.debug = debug;

    if (debug) console.log("USD", config.USD);

    await config.USD.ready.catch(console.error);

    const { USD } = config;

    const lifetime = {
        USD,
        directory: `needle/${++nextImportedFileScope}/`,
        driver: null, renderInterface: null, scenePrimitiveRoot: null,
        waitForDrawCompletion: null, cleanupPromise: null,
    };
    try {
        return await createScopedThreeHydra(config, lifetime);
    } catch (error) {
        await disposeHydraLifetime(lifetime).catch(() => {});
        throw error;
    }
}

function removeVirtualDirectory(USD, path) {
    const node = USD.FS_analyzePath(path).object;
    if (!node) return;
    for (const [name, child] of Object.entries(node.contents || {})) {
        const childPath = `${path}/${name}`;
        if (child.isFolder) removeVirtualDirectory(USD, childPath);
        else { try { USD.FS_unlink(childPath); } catch (_) {} }
    }
    try { USD.FS_rmdir(path); } catch (_) {}
}

async function disposeHydraLifetime(lifetime) {
    if (lifetime.cleanupPromise) return lifetime.cleanupPromise;
    lifetime.cleanupPromise = (async () => {
        lifetime.renderInterface?.cancelPendingTextureLoads();
        try {
            await lifetime.waitForStageOperations?.().catch(() => {});
            await lifetime.waitForDrawCompletion?.().catch(() => {});
            // Async rprim factories can still read scoped files through the driver
            // after the native draw has finished (e.g. VDB fields or Spark meshes).
            await lifetime.renderInterface?.waitForRprimsReady().catch(() => {});
            await lifetime.renderInterface?.waitForMaterialsReady().catch(() => {});
            lifetime.shadows?.dispose();
            lifetime.renderInterface?.dispose();
            if (lifetime.scenePrimitiveRoot) disposeObjectTree(lifetime.scenePrimitiveRoot);
        } finally {
            try {
                // Native driver destruction closes only its own HTTP scope.
                if (lifetime.driver && !lifetime.driver.isDeleted()) lifetime.driver.delete();
            } finally {
                try {
                    removeVirtualDirectory(lifetime.USD, "/" + lifetime.directory.replace(/\/$/, ""));
                } finally {
                    lifetime.releaseFactory?.();
                }
            }
        }
    })();
    return lifetime.cleanupPromise;
}

async function createScopedThreeHydra(config, lifetime) {
    const debug = config.debug || false;
    const { buffer, USD } = config;
    // Uploaded files and downloaded packages also belong to one handle.
    const directoryForFiles = lifetime.directory;
    const loadedFilePaths = [];

    // We're loading all provided files into the virtual file system.
    // Potentially, we could also resolve dropped files on the fly and load them only when needed,
    // but this requires HTTPAssetResolver changes
    if (Array.isArray(config.files)) {
        for (const file of config.files) {
            let fileName = file.name;
            let directory = "";
            if (file.path) {
                const parts = file.path.split('/');
                if (parts.length > 1) {
                    fileName = parts.pop() || fileName;
                    directory = file.path.substring(0, file.path.length - fileName.length);
                }
            }

            USD.FS_createPath("", directoryForFiles + directory, true, true);
            const fileBuffer = await file.arrayBuffer();
            const bytes = new Uint8Array(fileBuffer);
            USD.FS_createDataFile(directoryForFiles + directory, fileName, bytes, true, true, true);
            if (file.path) {
                loadedFilePaths.push(directoryForFiles + file.path);
                loadedFilePaths.push(file.path);
            }
        }
    }

    // Capabilities of the loader.
    // This depends on the HttpAssetResolver implementation and the virtual file system.
    const allowFetchWebUrls = true;
    const allowFetchLocalFiles = true;

    // Which file we actually load as root file depends:
    // - when an array of files is provided, we use the first one;
    // - when a URL is provided, we use that;
    // - when a blob is provided, we create a file from that blob and sanitize the filename.
    let file = "";
    if (config.files?.length) {
        file = "/" + directoryForFiles + config.files[0].path;
    }
    else if (config.url) {
        if (buffer) {
            file = await createFile({ USD, filepath: config.url, buffer, parent: directoryForFiles });
            if (!file.startsWith("/")) file = "/" + file;
        }
        else {
            const resolvedUrl = toBrowserFetchableUrl(config.url);
            const isBlob = resolvedUrl.startsWith("blob");
            const isWebUrl = resolvedUrl.startsWith("http");
            if (isBlob || isUsdPackageUrl(resolvedUrl)) {
                file = await createFile({ USD, filepath: resolvedUrl, parent: directoryForFiles });
            }
            else if ((allowFetchWebUrls && isWebUrl) || allowFetchLocalFiles) {
                file = resolvedUrl;
            }
            else {
                file = await createFile({ USD, filepath: resolvedUrl, parent: directoryForFiles });
            }
        }
    }

    // Log the virtual file system, composed of a hierarchy of FSNode objects
    if (debug) {
        console.log("VIRTUAL FILESYSTEM", USD.FS_analyzePath("/"));
        console.log("MAIN FILE", file);
    }

    /**
     * @type {null | import(".").HydraDriver | Promise<import(".").HydraDriver>}
     */
    let driverOrPromise = null;

    const scenePrimitiveRoot = new Object3D();
    lifetime.scenePrimitiveRoot = scenePrimitiveRoot;
    scenePrimitiveRoot.name = "__usd_scene_primitives";
    scenePrimitiveRoot.userData.usdScenePrimitiveRoot = true;
    config.scene.add(scenePrimitiveRoot);

    /**
     * @type {import(".").threeJsRenderDelegateConfig}
     */
    config.webGpuSupport?.prepareRenderer?.(config.renderer);
    const delegateConfig = {
        usdRoot: config.scene,
        includedPurposes: config.includedPurposes,
        renderScene: config.renderScene,
        scenePrimitiveRoot,
        renderer: config.renderer,
        webGpuSupport: config.webGpuSupport,
        materialXVolumeFactory: config.materialXVolumeFactory,
        usdVolumeFactory: config.usdVolumeFactory,
        requestRender: config.requestRender,
        onAssetFetchProgress: config.onAssetFetchProgress,
        resolveTextureUrl: config.resolveTextureUrl,
        resolveUdimTiles: config.resolveUdimTiles,
        maxTextureSize: config.maxTextureSize,
        exrWorkerUrl: config.exrWorkerUrl,
        textureMode: config.textureMode,
        textureCompressor: config.textureMode === 'export' ? undefined : config.createTextureCompressor?.(config.renderer),
        scenePrimitiveLightIntensityScale: config.scenePrimitiveLightIntensityScale,
        ktx2TranscoderPath: config.ktx2TranscoderPath,
        helpers: config.helpers,
        showScenePrimitiveHelpers: config.showScenePrimitiveHelpers,
        showCameraHelpers: config.showCameraHelpers,
        showLightHelpers: config.showLightHelpers,
        paths: loadedFilePaths,
        USD,
        rootFile: file,
        stageUrl: config.url ? toBrowserFetchableUrl(config.url) : file,
        driver: () => /** @type {import(".").HydraDriver} */(driverOrPromise),
    };

    const renderInterface = new threeJsRenderDelegate(delegateConfig);
    lifetime.renderInterface = renderInterface;

    if (debug) console.log("RENDER INTERFACE", renderInterface);

    const hydraTiming = hydraTimingEnabled();
    const useAsyncDraw = hydraAsyncDrawEnabled();
    if (hydraTiming) console.time("Hydra driver constructor");
    const openDriver = () => USD.CreateHydraDriver(renderInterface, file);
    // Keep construction and the first native sync together across handles in
    // one module. Their JS renderer callbacks must not bind to another open's
    // temporary values. Asyncify also permits only one suspended native stack.
    const previous = driverFactories.get(USD) || Promise.resolve();
    driverOrPromise = previous.then(openDriver);
    let release;
    const synchronized = new Promise(resolve => { release = resolve; });
    lifetime.releaseFactory = release;
    driverFactories.set(USD, driverOrPromise.then(() => synchronized, () => {}));
    if (hydraTiming) console.timeEnd("Hydra driver constructor");
    if (driverOrPromise instanceof Promise) {
        if (hydraTiming) console.time("Hydra driver constructor promise");
        driverOrPromise = await driverOrPromise;
        if (hydraTiming) console.timeEnd("Hydra driver constructor promise");
    }

    const driver = /** @type {import(".").HydraDriver} */ (driverOrPromise);
    lifetime.driver = driver;
    if (typeof driver.HasStage === "function" && !driver.HasStage()) {
        driver.delete();
        throw new Error(`Failed to open USD stage: ${file}`);
    }

    if (typeof driver.SetIncludedPurposes === "function") {
        driver.SetIncludedPurposes(config.includedPurposes ?? ["default", "render"]);
    }
    const stage = await waitMaybeAsync(driver.GetStage());
    applyDetail(driver, config.complexity ?? authoredSubdivisionDetail(stage));

    if (debug) console.log("DRIVER", driver);

    let disposed = false;
    let drawInFlight = false;
    let editInFlight = false;
    let sceneUpdates = 0;
    const updateScene = async action => {
        sceneUpdates++;
        try { return await action(); }
        finally { sceneUpdates--; }
    };
    let drawPromise = Promise.resolve();
    let activeDrawPromise = Promise.resolve();
    let playbackDraw = false;
    let pendingPlayback = false;
    const waitForDrawCompletion = async () => {
        // An explicit seek, edit or read takes priority over a queued animation sample.
        playbackDraw = pendingPlayback = false;
        await drawPromise;
        // A timeout warning or a completed native draw does not finish the
        // asynchronous shadow reads that still own stage/attribute wrappers.
        await activeDrawPromise;
    };
    let shadows;
    let time = 0;
    let currentTimeCode = 0;
    let sceneRevision = 0, completedTimeCode = 0, stageEditQueue = Promise.resolve();
    let exportSequence = 0;
    let playing = config.autoPlay === true;
    const draw = (force = false, waitForGeometry = false) => {
        if (disposed || drawInFlight || driver.isDeleted() || (editInFlight && !force)) {
            return drawPromise;
        }
        const finishDraw = async () => {
            completedTimeCode = currentTimeCode;
            renderInterface.endHydraDraw?.();
            if (waitForGeometry) await renderInterface.waitForRprimsReady();
            return shadows?.update(currentTimeCode);
        };

        try {
            renderInterface.beginHydraDraw?.();
            if (useAsyncDraw && typeof driver.DrawAsync === "function") {
                drawInFlight = true;
                if (hydraTiming) console.time("Hydra DrawAsync");
                activeDrawPromise = runHydraDrawAsync(driver, hydraTiming)
                    .finally(() => {
                        if (hydraTiming) console.timeEnd("Hydra DrawAsync");
                    })
                    .catch((error) => console.error("Hydra draw failed", error))
                    .finally(async () => {
                        try { await finishDraw(); }
                        finally { drawInFlight = false; }
                    });
                drawPromise = withTimeout(activeDrawPromise, "Hydra draw", 30000);
                // Animation callers do not consume the returned promise. Observe
                // failures without replacing the rejection seen by ready/edits.
                void activeDrawPromise.catch(error => console.error("Hydra draw failed", error));
                void drawPromise.catch(() => {});
                return drawPromise;
            }

            const result = driver.Draw();
            if (isPromiseLike(result)) {
                drawInFlight = true;
                activeDrawPromise = result
                    .catch((error) => console.error("Hydra draw failed", error))
                    .finally(async () => {
                        try { await finishDraw(); }
                        finally { drawInFlight = false; }
                    });
                drawPromise = withTimeout(activeDrawPromise, "Hydra draw");
            }
            else {
                drawInFlight = true;
                activeDrawPromise = Promise.resolve().then(finishDraw).finally(() => { drawInFlight = false; });
                drawPromise = activeDrawPromise;
            }
        }
        catch (error) {
            drawInFlight = true;
            activeDrawPromise = Promise.resolve().then(finishDraw).finally(() => { drawInFlight = false; });
            console.error("Hydra draw failed", error);
            drawPromise = activeDrawPromise;
        }

        void activeDrawPromise.catch(error => console.error("Hydra draw failed", error));
        void drawPromise.catch(() => {});
        return drawPromise;
    };

    shadows = lifetime.shadows = new UsdSceneShadows(stage, renderInterface, config.rasterShadows);
    const requireStageMethod = (name) => {
        if (!stage || typeof stage[name] !== "function") {
            throw new Error(`OpenUSD stage API is missing ${name}; cannot read stage metadata`);
        }
        return stage[name].bind(stage);
    };
    const getStageUpAxis = requireStageMethod("GetUpAxis");
    const getStageStartTimeCode = requireStageMethod("GetStartTimeCode");
    const getStageEndTimeCode = requireStageMethod("GetEndTimeCode");
    const getStageTimeCodesPerSecond = requireStageMethod("GetTimeCodesPerSecond");
    /** Support for Y and Z up-axis in the root USD file */
    let stageUpAxis = 0;
    let stageStartTimeCode = 0;
    let stageEndTimeCode = 0;
    let stageTimeCodesPerSecond = 24;
    const normalizeUpAxisToken = (axis) => {
        if (typeof axis === "number" && Number.isFinite(axis)) {
            return String.fromCharCode(axis).toLowerCase();
        }
        if (typeof axis === "string" && axis.length > 0) {
            return axis[0].toLowerCase();
        }
        return "y";
    };
    const applyStageMetadata = (metadata) => {
        const stageUpAxisToken = normalizeUpAxisToken(metadata.upAxis);
        stageUpAxis = stageUpAxisToken.charCodeAt(0);
        stageStartTimeCode = Number.isFinite(metadata.startTimeCode) ? metadata.startTimeCode : 0;
        stageEndTimeCode = Number.isFinite(metadata.endTimeCode) ? metadata.endTimeCode : stageStartTimeCode;
        stageTimeCodesPerSecond = metadata.timeCodesPerSecond > 0 ? metadata.timeCodesPerSecond : 24;
        delegateConfig.usdRoot.rotation.x = stageUpAxisToken === 'z' ? -Math.PI / 2 : 0;
        delegateConfig.usdRoot.updateMatrixWorld(true);
    };
    let composedPlaybackRange;
    const readStageMetadata = () => {
        if (disposed || driver.isDeleted()) {
            return {
                upAxis: stageUpAxis,
                startTimeCode: stageStartTimeCode,
                endTimeCode: stageEndTimeCode,
                timeCodesPerSecond: stageTimeCodesPerSecond,
            };
        }
        const start = getStageStartTimeCode();
        const end = getStageEndTimeCode();
        const range = end > start ? null : composedPlaybackRange;
        return {
            upAxis: getStageUpAxis(),
            startTimeCode: range?.start ?? start,
            endTimeCode: range?.end ?? end,
            timeCodesPerSecond: getStageTimeCodesPerSecond(),
        };
    };
    // Reference arcs compose time samples without promoting stage metadata.
    if (getStageEndTimeCode() <= getStageStartTimeCode()) {
        composedPlaybackRange = await stage.GetAnimationTimeRange?.();
    }
    applyStageMetadata(readStageMetadata());

    /** Draw once, after stage metadata has been applied to the root scene. */
    currentTimeCode = stageStartTimeCode;
    driver.SetTime(stageStartTimeCode);
    draw();
    // Cleanup must wait the actual operation even if the public draw wait has
    // already warned, timed out, or rejected.
    lifetime.waitForDrawCompletion = () => activeDrawPromise;
    lifetime.waitForStageOperations = () => stageEditQueue;
    const readyPromise = waitForDrawCompletion()
        .then(() => renderInterface.waitForRprimsReady())
        .then(() => config.waitForMaterials
            ? renderInterface.waitForMaterialsReady()
            : undefined)
        .then(() => shadows.refreshBounds());
    readyPromise.then(() => lifetime.releaseFactory?.(), () => lifetime.releaseFactory?.());
    // draw() reports failures; preserve this rejection for ready() while also
    // allowing hosts to dispose a failed load without first awaiting ready().
    void readyPromise.catch(() => {});

    const stageDuration = () => stageEndTimeCode - stageStartTimeCode;

    function drawPlaybackSample() {
        const elapsedTimeCodes = (time * stageTimeCodesPerSecond) % stageDuration();
        currentTimeCode = stageStartTimeCode + elapsedTimeCodes;
        time = elapsedTimeCodes / stageTimeCodesPerSecond;
        driver.SetTime(currentTimeCode);
        playbackDraw = true;
        draw();
        activeDrawPromise.then(() => {
            playbackDraw = false;
            if (pendingPlayback) {
                pendingPlayback = false;
                if (playing && !disposed && !editInFlight) drawPlaybackSample();
            }
        }, () => { playbackDraw = pendingPlayback = false; });
    }

    const clampStageTimeCode = (timeCode) => {
        if (!Number.isFinite(timeCode)) return stageStartTimeCode;
        const duration = stageDuration();
        if (duration <= 0) return stageStartTimeCode;
        return Math.min(stageEndTimeCode, Math.max(stageStartTimeCode, timeCode));
    };

    const setHydraTime = (timeCode) => {
        currentTimeCode = clampStageTimeCode(timeCode);
        time = stageTimeCodesPerSecond > 0
            ? (currentTimeCode - stageStartTimeCode) / stageTimeCodesPerSecond
            : 0;
        driver.SetTime(currentTimeCode);
    };

    const readStage = (callback) => {
        const assertOpen = () => {
            if (disposed || driver.isDeleted()) throw new Error("Cannot inspect a closed stage");
        };
        const result = stageEditQueue.then(async () => {
            assertOpen();
            await waitForDrawCompletion();
            assertOpen();
            editInFlight = true;
            try {
                const value = await callback(stage, driver);
                assertOpen();
                return value;
            } finally { editInFlight = false; }
        });
        stageEditQueue = result.catch(() => {});
        return result;
    };
    const readSelection = async (callback) => {
        if (disposed || driver.isDeleted()) return null;
        try { return await readStage(callback); }
        catch (error) { if (disposed || driver.isDeleted()) return null; throw error; }
    };

    if (debug) {
        console.log("STAGE", {
            upAxis: String.fromCharCode(stageUpAxis),
            startTimeCode: stageStartTimeCode,
            endTimeCode: stageEndTimeCode,
            timeCodesPerSecond: stageTimeCodesPerSecond,
        });
        console.log("VIRTUAL FILESYSTEM", USD.FS_analyzePath("/"));
    }

    const sourceUrl = config.url ? toBrowserFetchableUrl(config.url) : '';
    return {
        sourcePaths: createStageSourcePaths(stage.GetRootLayer().GetIdentifier(), {resolveUrl: path =>
            /^https?:\/\//i.test(sourceUrl) && (path === file || path === '/' + file)
                ? sourceUrl : driver.resolveAssetUrl(path)}),
        scene: delegateConfig.usdRoot,
        driver: /** @type {import(".").HydraDriver} */ (driverOrPromise),
        ready: () => readyPromise,
        update: (dt) => {
            // ensure we're not dead
            if (driver.isDeleted()) {
                if (debug) {
                    if (config["debug:delete"] === undefined)
                        console.error("Called update for three hydra after it was deleted!");
                    config["debug:delete"] = true;
                }
                return;
            }
            const duration = stageDuration();
            if (!playing || duration <= 0 || !Number.isFinite(dt) || dt <= 0) {
                return;
            }
            // Skip stale samples while a draw is busy, but keep playback on the host clock.
            time += dt;
            if (drawInFlight || editInFlight) {
                // Submit only the latest requested time when the worker becomes
                // free. Waiting for another display tick halves playback near 60 Hz.
                if (playbackDraw) pendingPlayback = true;
                return;
            }
            drawPlaybackSample();
        },
        setTime: async (timeCode) => {
            await stageEditQueue;
            if (disposed || driver.isDeleted()) {
                return Promise.resolve();
            }
            await waitForDrawCompletion();
            setHydraTime(timeCode);
            await draw(true, true);
        },
        getTime: () => currentTimeCode,
        setPlaying: (value) => {
            if (!value) pendingPlayback = false;
            if (playing && !value) {
                time = (currentTimeCode - stageStartTimeCode) / stageTimeCodesPerSecond;
            }
            playing = Boolean(value);
        },
        isPlaying: () => playing,
        get revision() { return sceneRevision; },
        get isUpdating() { return sceneUpdates > 0; },
        get helpers() { return renderInterface.helpers; },
        get includedPurposes() { return [...renderInterface.includedRenderTags].map(tag => tag === 'geometry' ? 'default' : tag); },
        setRasterShadows: enabled => shadows.setEnabled(enabled),
        setHelpers: settings => renderInterface.setHelpers(settings),
        setHelperSelection: paths => renderInterface.setHelperSelection(paths),
        isHelperSelected: path => renderInterface.isHelperSelected(path),
        get renderedTime() { return completedTimeCode; },
        refresh: () => { sceneRevision++; return draw(); },
        /** Query authored identity only after Hydra finishes its current sync. */
        resolvePick: (renderPath, instanceIndex = 0) => readSelection(() => {
            const stride = renderInterface.getInstanceStride?.(renderPath) || 1;
            return driver.ResolvePick?.(renderPath, Math.floor(instanceIndex / stride)) || null;
        }),
        resolveSelection: (renderPath, count, selections) => readSelection(async () => {
            const stride = renderInterface.getInstanceStride?.(renderPath) || 1;
            const indices = await driver.ResolveSelection?.(renderPath, Math.ceil(count / stride), selections);
            if (!indices || stride === 1) return indices ?? null;
            return indices.flatMap(index => Array.from({length: stride}, (_, point) => index * stride + point)).filter(index => index < count);
        }),
        setIncludedPurposes: async (includedPurposes) => {
            await stageEditQueue;
            if (disposed || driver.isDeleted() || typeof driver.SetIncludedPurposes !== "function") {
                return Promise.resolve();
            }
            await waitForDrawCompletion();
            return updateScene(async () => {
                driver.SetIncludedPurposes(includedPurposes);
                renderInterface.setIncludedPurposes(includedPurposes);
                sceneRevision++;
                await draw(true);
            });
        },
        setComplexity: async (complexity) => {
            await stageEditQueue;
            const valid = isAdaptiveDetail(complexity) || normalizeComplexity(complexity) !== undefined;
            if (!valid || disposed || driver.isDeleted() || typeof driver.SetComplexity !== "function") {
                return Promise.resolve();
            }
            await waitForDrawCompletion();
            return updateScene(async () => {
                applyDetail(driver, complexity);
                sceneRevision++;
                await draw(true);
            });
        },
        /** Serialize inspection with native draws and edits without authoring or refreshing. */
        readStage,
        editStage: (callback) => {
            const result = stageEditQueue.then(async () => {
                if (disposed || driver.isDeleted()) return undefined;
                await waitForDrawCompletion();
                if (disposed || driver.isDeleted()) return undefined;
                const stage = await waitMaybeAsync(driver.GetStage());
                editInFlight = true;
                sceneUpdates++;
                let value, failure, failed = false;
                try {
                    try { value = await callback(stage, driver); }
                    catch (error) { failure = error; failed = true; }
                    // Arbitrary JS is not an atomic command: a thrown callback
                    // may already have authored valid opinions. Show that state.
                    sceneRevision++;
                    if (!disposed && !driver.isDeleted()) {
                        editInFlight = false;
                        try { await draw(true, true); }
                        catch (error) { if (!failed) {failure = error; failed = true;} }
                    }
                    if (failed) throw failure;
                    return value;
                } finally { editInFlight = false; sceneUpdates--; }
            });
            stageEditQueue = result.catch(() => {});
            return result;
        },
        /** Package the authored stage, including dependencies and pending edits. */
        exportUsdz: (options = {}) => {
            const result = stageEditQueue.then(async () => {
                if (disposed || driver.isDeleted()) throw new Error("Cannot download a closed stage");
                await waitForDrawCompletion();
                editInFlight = true;
                try {
                    const { packageStage } = await import("./scene/archive.js");
                    let directory;
                    do { directory = "/" + directoryForFiles + `.needle-export-${++exportSequence}`; }
                    while (USD.FS_analyzePath(directory).exists);
                    if(options.textureResolution!==undefined&&!['original','preview'].includes(options.textureResolution))throw new RangeError('Invalid export texture resolution.');
                    if(options.signal?.aborted)throw new DOMException('Export cancelled','AbortError');
                    const bytes=await packageStage(USD, stage, directory, driver, options);
                    if(options.signal?.aborted)throw new DOMException('Export cancelled','AbortError');
                    if(options.textureResolution!=='preview')return bytes;
                    const {previewArchive}=await import('./scene/previewArchive.js');
                    return await previewArchive(bytes,{...options,maxTextureSize:config.maxTextureSize||512});
                } finally { editInFlight = false; }
            });
            stageEditQueue = result.catch(() => {});
            return result;
        },
        repopulate: async () => {
            await stageEditQueue;
            if (disposed || driver.isDeleted()) {
                return Promise.resolve();
            }
            await waitForDrawCompletion();
            await withTimeout(waitMaybeAsync(driver.Repopulate()), "Hydra repopulate");
            sceneRevision++;
            return draw();
        },
        materialsReady: async () => {
            await renderInterface.waitForMaterialsReady();
            shadows.refreshBounds();
        },
        /** Temporary original-resolution textures for export, preserving preview materials. */
        createTextureExport: options => renderInterface.registry.createExportScope(options),
        diagnostics: () => renderInterface.getDiagnostics(),
        stageMetadata: () => {
            applyStageMetadata(readStageMetadata());
            return {
                upAxis: String.fromCharCode(stageUpAxis),
                startTimeCode: stageStartTimeCode,
                endTimeCode: stageEndTimeCode,
                timeCodesPerSecond: stageTimeCodesPerSecond,
            };
        },
        /**
         * Dispose the Three Hydra delegate.
         * This does *not* clear the threejs scene but only dispose the USD delegate and loaded files
         */
        dispose: async () => {
            if (disposed) return;
            disposed = true;
            if (debug) console.warn("Disposing Three Hydra");

            await disposeHydraLifetime(lifetime);
            driverOrPromise = null;

            if (debug) console.warn("Disposed Three Hydra");
        },
    }
}
