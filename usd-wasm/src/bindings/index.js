/** Default URL modifier for callers that configure a loading manager before starting USD. */
export class USDLoadingManager {
    static urlModifier = null;
    static setURLModifier(urlModifier) {
        USDLoadingManager.urlModifier = urlModifier;
    }
}

/**
 * @type {Promise<import("..").USD> | null}
 */
let usd_module_promise = null;

/**
 * @type {Promise<import("..").getUsdModule> | null}
 */
let node_get_usd_module_promise = null;

function isNodeRuntime() {
    return !!globalThis.process?.versions?.node && globalThis.process?.type !== "renderer";
}

/** @param {undefined | import("..").GetUsdModuleOptions} opts */
function selectAsyncRuntime(opts) {
    const requested = opts?.asyncRuntime ?? "auto";
    if (!["auto", "jspi", "asyncify"].includes(requested)) {
        throw new Error(`Unknown USD async runtime: ${requested}. Expected auto, jspi, or asyncify.`);
    }
    const supportsJspi = typeof globalThis.WebAssembly?.Suspending === "function"
        && typeof globalThis.WebAssembly?.promising === "function";
    if (requested === "jspi" && !supportsJspi) {
        throw new Error("The USD JSPI runtime requires WebAssembly.Suspending and WebAssembly.promising. Use asyncRuntime: 'asyncify' in this environment.");
    }
    if (requested !== "auto") return requested;
    // Applications can supply a legacy factory before importing the loader.
    // Keep using that factory instead of silently replacing its runtime.
    if (!isNodeRuntime() && typeof globalThis["NEEDLE:USD:GET"] === "function") return "asyncify";
    return supportsJspi ? "jspi" : "asyncify";
}

/** @param {"jspi" | "asyncify"} runtime */
async function getNodeUsdModuleFn(runtime) {
    if (node_get_usd_module_promise) {
        return node_get_usd_module_promise;
    }

    node_get_usd_module_promise = (async () => {
        const [
            { createRequire },
            { readFile, writeFile, mkdtemp },
            { dirname, join },
            { tmpdir },
            { fileURLToPath },
        ] = await Promise.all([
            import(/* @vite-ignore */ "node:module"),
            import(/* @vite-ignore */ "node:fs/promises"),
            import(/* @vite-ignore */ "node:path"),
            import(/* @vite-ignore */ "node:os"),
            import(/* @vite-ignore */ "node:url"),
        ]);

        const sourcePath = fileURLToPath(runtime === "jspi"
            ? new URL("./emHdBindings.jspi.js", import.meta.url)
            : new URL("./emHdBindings.js", import.meta.url));
        const tempDir = await mkdtemp(join(tmpdir(), "needle-usd-bindings-"));
        const cjsPath = join(tempDir, "emHdBindings.cjs");
        await writeFile(cjsPath, await readFile(sourcePath));

        const require = createRequire(import.meta.url);
        const getUsdModuleFn = require(cjsPath);
        getUsdModuleFn.__needleUsdBindingsDir = dirname(sourcePath);
        return getUsdModuleFn;
    })();

    return node_get_usd_module_promise;
}

/** @param {"jspi" | "asyncify"} runtime */
async function ensureBrowserBindingsImported(runtime) {
    const key = runtime === "jspi" ? "NEEDLE:USD:GET:JSPI" : "NEEDLE:USD:GET";
    if (typeof globalThis[key] === "function") {
        return;
    }
    if (runtime === "jspi") await import("./emHdBindings.jspi.js");
    else await import("./emHdBindings.js");
}


/**
 * @param {undefined | import("..").GetUsdModuleOptions} opts
 */
export async function getUsdModule(opts) {
    // Memoize before the initializer's first await so concurrent callers share
    // one native module, shared memory and pthread pool. The first call supplies
    // options; a failed initialization remains cached, as before.
    if (!usd_module_promise) usd_module_promise = createUsdModule(opts);
    return usd_module_promise;
}

/** @param {undefined | import("..").GetUsdModuleOptions} opts */
async function createUsdModule(opts) {
    const urlModifier = opts?.urlModifier ?? USDLoadingManager.urlModifier;
    if (urlModifier) opts = { ...opts, urlModifier };
    const runtime = selectAsyncRuntime(opts);
    if (isNodeRuntime()) {
        const [
            { join },
            getUsdModuleFn,
        ] = await Promise.all([
            import(/* @vite-ignore */ "node:path"),
            getNodeUsdModuleFn(runtime),
        ]);

        return getUsdModuleFn({
            ...opts,
            locateFile: (file) => {
                const userResult = opts?.locateFile?.(file);
                if (userResult) {
                    return userResult;
                }
                return join(getUsdModuleFn.__needleUsdBindingsDir, file);
            },
        });
    }

    await ensureBrowserBindingsImported(runtime);

    const factoryKey = runtime === "jspi" ? "NEEDLE:USD:GET:JSPI" : "NEEDLE:USD:GET";
    /**
     * @type {import("..").getUsdModule}
     */
    const getUsdModuleFn = globalThis[factoryKey];
    if (!getUsdModuleFn) {
        throw new Error(`USD ${runtime} bindings did not register the ${factoryKey} factory.`);
    }

    // Keep literal URLs in both branches so bundlers emit both selectable
    // runtimes; only the selected JS module and wasm file are downloaded.
    const bindingsUrl = runtime === "jspi"
        ? new URL("./emHdBindings.jspi.js", import.meta.url).href
        : new URL("./emHdBindings.js", import.meta.url).href;
    const wasmUrl = runtime === "jspi"
        ? new URL("./emHdBindings.jspi.wasm", import.meta.url).href
        : new URL("./emHdBindings.wasm", import.meta.url).href;
    const assetFetches = new Map();

    /**
     * @param {{ url?: string, state?: string, loaded?: number, total?: number, error?: string }} detail
     */
    function handleAssetFetchProgress(detail) {
        const url = detail.url ?? "";
        if (url) {
            if (detail.state === "done" || detail.state === "error") {
                assetFetches.delete(url);
            }
            else {
                assetFetches.set(url, detail);
            }
        }

        let loaded = 0;
        let total = 0;
        for (const entry of assetFetches.values()) {
            const entryLoaded = entry.loaded ?? 0;
            loaded += entryLoaded;
            total += Math.max(entry.total ?? 0, entryLoaded);
        }

        const payload = {
            url,
            state: detail.state ?? "progress",
            loaded: detail.loaded ?? 0,
            total: detail.total ?? 0,
            error: detail.error,
            active: assetFetches.size,
            loadedTotal: loaded,
            totalBytes: total,
        };

        opts?.onAssetFetchProgress?.(payload);
    }

    return getUsdModuleFn({
        mainScriptUrlOrBlob: bindingsUrl,
        ...opts,
        onAssetFetchProgress: handleAssetFetchProgress,
        setStatus: (status) => {
            // TODO: would be nice to have a progress event
            // for now we parse the log 'Downloading data... (219516/849069)'
            if (opts?.onDownloadProgress && status.includes("Downloading data...")) {
                const start = status.indexOf("(");
                const end = status.indexOf("/");
                const start2 = status.indexOf("/", end);
                const end2 = status.indexOf(")", start2);
                const startNum = parseInt(status.substring(start + 1, end));
                const endNum = parseInt(status.substring(end + 1, end2));
                opts.onDownloadProgress(startNum, endNum);
            }
            if (opts?.setStatus) opts.setStatus(status);
            else console.debug("🧊 USD STATUS", status);
        },
        locateFile: (file) => {
            // if (opts?.debug === true) console.warn("LOCATE FILE:", file)

            const userResult = opts?.locateFile?.(file);
            if (userResult) {
                return userResult;
            }

            /** resolved filepath */
            let res = null;

            if (file.includes(runtime === "jspi" ? "emHdBindings.jspi.wasm" : "emHdBindings.wasm")) {
                res = wasmUrl;
            }
            // if (url?.startsWith("data:text/javascript;base64")) {
            //     // we're client side and Buffer and atob are not available
            //     // so we need to convert the base64 to a blob
            //     const base64 = url.split(",")[1];
            //     const binary = atob(base64);
            //     const bytes = new Uint8Array(binary.length);
            //     for (let i = 0; i < binary.length; i++) {
            //         bytes[i] = binary.charCodeAt(i);
            //     }

            // }

            return res ?? file;
        },
        getPreloadedPackage(name, size) {
            const userResult = opts?.getPreloadedPackage?.(name, size);
            if (userResult) return userResult;
            return null;
        },
    });
}

/**
 * @param {import("..").USD} USD
 * @returns {import("..").OpenUsdBuildInfo}
 */
export function getOpenUsdBuildInfo(USD) {
    return JSON.parse(USD.GetBuildInfoJson());
}

/**
 * @param {undefined | import("..").GetUsdModuleOptions} opts
 * @returns {Promise<import("..").OpenUsdBuildInfo>}
 */
export async function loadOpenUsdBuildInfo(opts) {
    return getOpenUsdBuildInfo(await getUsdModule(opts));
}
