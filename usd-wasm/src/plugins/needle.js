import { Loader, Object3D } from "three";
import { createThreeHydra } from "../create.three.js";
import { getUsdModule } from "../bindings/index.js";

const hydraHandlesByRoot = new WeakMap();

/**
 * Return the Hydra handle created by the Needle Engine USD plugin for a loaded asset.
 * The argument can be the value returned by `NEEDLE.loadAsset(...)` or any Object3D
 * within that loaded hierarchy.
 *
 * @param {unknown} asset
 * @returns {import("..").NeedleThreeHydraHandle | null}
 */
export function getHydraHandleFromNeedleEngineAsset(asset) {
    const root = findObject3D(asset);
    if (!root) return null;

    let handle = null;
    for (let current = root; current; current = current.parent) {
        handle = hydraHandlesByRoot.get(current) || null;
        if (handle) return handle;
    }

    root.traverse?.((object) => {
        handle ??= hydraHandlesByRoot.get(object) || null;
    });
    return handle;
}

/**
 * @param {unknown} value
 * @returns {Object3D | null}
 */
function findObject3D(value) {
    if (!value) return null;
    if (value instanceof Object3D || value.isObject3D === true) return value;
    return findObject3D(value.scene) || findObject3D(value.root);
}


/** @type {import("../types/plugins.js").addPluginForNeedleEngine} */
export async function addPluginForNeedleEngine(options) {
    if (options.debug) console.debug("🐉 Adding USDZ plugin to Needle Engine");
    return import("@needle-tools/engine").then(module => {
        return onAddNeedlePlugin(module, options);
    })
}


/**
 * @param {typeof import("@needle-tools/engine")} NEEDLE
 * @param {import("../types").PluginContext} opts
 */
function onAddNeedlePlugin(NEEDLE, opts) {

    class NeedleUSDZHHandler extends NEEDLE.Behaviour {
        constructor() {
            super();
            /**
             * @type {import("..").NeedleThreeHydraHandle | null}
             */
            this.handle = null;
            this.root = new Object3D();
        }

        update() {
            if (this.handle) {
                this.handle.update(this.context.time.deltaTime);
            }
        }
        onDestroy() {
            if (this.handle) {
                void this.handle.dispose();
                this.handle = null;
            }
            hydraHandlesByRoot.delete(this.root);
        }
    }


    /**
     * Needle USDZ Loader
     * @extends {Loader<Object3D>}
     */
    class NeedleUSDZLoader extends Loader {

        /**
         * the usd module promise - initialized when the first loader is created
         * @type {Promise<import("../types").USD> | null}
         * @private
         * @static
         */
        static usdModule = null;

        // LOADER IMPL:

        /**
         * @param {NeedleUSDZHHandler} comp
         */
        constructor(comp) {
            super();
            this.comp = comp;
        }

        /**
         * @type {Loader<Object3D>["loadAsync"]}
         */
        async loadAsync(url, onProgress) {

            const debug = opts.debug || false;;

            onProgress?.(new ProgressEvent("load", { lengthComputable: false, loaded: 0, total: 0 }));

            // Get the files immediately (don't wait for the USD module to be loaded)
            const files = opts.getFiles();

            NeedleUSDZLoader.usdModule ??= getUsdModule({
                debug
            }).then(res => {
                if (debug) console.debug("🐉 USD HYDRA IS READY");
                return res;
            })
            const usd = await NeedleUSDZLoader.usdModule;

            onProgress?.(new ProgressEvent("load", { lengthComputable: true, loaded: .5, total: 1 }));

            // Load hydra
            const handle = await createThreeHydra({
                debug,
                USD: usd,
                scene: this.comp.root,
                renderScene: this.comp.context.scene,
                renderer: this.comp.context.renderer,
                url: url,
                files: files,
                autoPlay: opts.autoPlay === true,
                waitForMaterials: opts.waitForMaterials,
                complexity: opts.getComplexity?.(url) ?? opts.complexity,
                includedPurposes: opts.getIncludedPurposes?.(url),
                rasterShadows: opts.getRasterShadows?.(url),
                scenePrimitiveLightIntensityScale: opts.getScenePrimitiveLightIntensityScale?.(url) ?? opts.scenePrimitiveLightIntensityScale,
                ktx2TranscoderPath: opts.ktx2TranscoderPath,
                onAssetFetchProgress: opts.onAssetFetchProgress,
                resolveTextureUrl: opts.resolveTextureUrl,
                maxTextureSize: opts.getMaxTextureSize?.(url) ?? opts.maxTextureSize,
                createTextureCompressor: opts.createTextureCompressor,
            });
            this.comp.handle = handle;
            hydraHandlesByRoot.set(this.comp.root, handle);

            await handle.ready();
            // Needle scenes use metres; the Hydra handle retains stage-local
            // coordinates beneath this root. USD defaults to centimetres.
            const metersPerUnit = await handle.readStage(stage => {
                const root = stage.GetPseudoRoot();
                try { return root.GetMetadata('metersPerUnit'); }
                finally { root.delete(); }
            });
            this.comp.root.scale.setScalar(typeof metersPerUnit === 'number' && metersPerUnit > 0 && Number.isFinite(metersPerUnit) ? metersPerUnit : .01);
            this.comp.root.updateMatrixWorld(true);
            if (opts.waitForMaterials) await handle.materialsReady();
            else void handle.materialsReady().catch(error => console.warn("USD materials failed", error));

            if (debug) console.debug("Loaded", this.comp);

            onProgress?.(new ProgressEvent("load", { lengthComputable: true, loaded: 1, total: 1 }));

            return this.comp.root;
        }

        parse() {
            console.error("🐉 USDZ LOADER PARSE CALLED: Not implemented");
            return this.comp.root;
        }
    }





    const removeFiletype = NEEDLE.NeedleEngineModelLoader.onDetermineModelMimetype(cb => {

        if (cb.contentType === "application/vnd.usd") {
            return "model/vnd.usd";
        }
        const ext = cb.url.split('.').pop()?.toLowerCase();
        switch (ext) {
            case "usdz":
                return "model/vnd.usdz+zip"
            case "usda":
                return "model/vnd.usda"
            case "usdc":
                return "model/vnd.usdc"
            case "usd":
                return "model/vnd.usd"
        }
        return null;
    });

    const handlers = new Array();
    const removeCustomLoader = NEEDLE.NeedleEngineModelLoader.onCreateCustomModelLoader(cb => {
        if (cb.mimetype.startsWith("model/vnd.usd")) {
            const handler = new NeedleUSDZHHandler();
            handlers.push(handler);
            NEEDLE.addComponent(cb.context.scene, handler);
            return new NeedleUSDZLoader(handler);
        }
        return null;
    });


    return () => {
        removeFiletype();
        removeCustomLoader();
        for (const handler of handlers) {
            handler.destroy();
        }
        handlers.length = 0;
    }

}
