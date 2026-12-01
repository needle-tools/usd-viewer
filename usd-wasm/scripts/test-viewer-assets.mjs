#!/usr/bin/env node
import {execFileSync, spawn} from 'node:child_process';
import {appendFile, mkdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {chromium} from 'playwright';
import {writeJsonAtomic} from './corpus/files.mjs';
import {createPhaseTiming} from './corpus/phase-timing.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const {values} = parseArgs({options: {
  catalog: {type: 'string', default: 'all'}, only: {type: 'string'}, limit: {type: 'string'},
  render: {type: 'string', default: 'beauty'}, output: {type: 'string'}, url: {type: 'string'},
  chrome: {type: 'string'}, headed: {type: 'boolean'}, list: {type: 'boolean'}, help: {type: 'boolean'},
  'timeout-ms': {type: 'string', default: '90000'}, frames: {type: 'string', default: '45'},
  'slow-load-ms': {type: 'string', default: '5000'}, 'slow-frame-ms': {type: 'string', default: '33'},
  'stall-ms': {type: 'string', default: '250'}, 'fail-on-slow': {type: 'boolean'},
  screenshots: {type: 'string', default: 'findings'},
}});
if (values.help) {
  console.log(`Usage: npm run test:viewer-assets -- [options]
  --catalog all|needle|usd-wg    Collections to sweep (default all)
  --only TEXT[,TEXT]            Match asset names or paths
  --limit N                     Open at most N matches
  --list                        Print the selected targets
  --render basic|beauty         Rendering mode (default beauty)
  --output DIR                  Write reports and screenshots here
  --url URL                     Use an existing viewer server
  --chrome PATH                 Use a specific Chrome/Chromium executable
  --headed                      Show Chrome during the sweep
  --timeout-ms N                Per-asset deadline (default 90000)
  --frames N                    Frame intervals to sample (default 45)
  --slow-load-ms N               Settled-frame budget (default 5000)
  --slow-frame-ms N              p95 frame interval budget (default 33)
  --stall-ms N                   Maximum frame interval budget (default 250)
  --fail-on-slow                 Treat performance findings as failures
  --screenshots findings|all|none`);
  process.exit(0);
}

const catalogs = {
  all: ['needle-fixture', 'needle-cloud', 'usd-wg'],
  needle: ['needle-fixture', 'needle-cloud'],
  'usd-wg': ['usd-wg'],
};
if (!Object.hasOwn(catalogs, values.catalog)) throw new Error('Use --catalog all, needle, or usd-wg.');
if (!['basic', 'beauty'].includes(values.render)) throw new Error('Use --render basic or beauty.');
if (!['all', 'findings', 'none'].includes(values.screenshots)) throw new Error('Use --screenshots findings, all, or none.');
function positiveInt(key) {
  const value = Number(values[key]);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`--${key} requires a positive integer.`);
  return value;
}
const timeout = positiveInt('timeout-ms'), frames = positiveInt('frames');
const budgets = {loadMs: positiveInt('slow-load-ms'), p95FrameMs: positiveInt('slow-frame-ms'), maxFrameMs: positiveInt('stall-ms')};
const limit = values.limit === undefined ? Infinity : positiveInt('limit');
const matches = values.only?.toLowerCase().split(',').map(term => term.trim()).filter(Boolean) || [];
const viewport = {width: 1280, height: 900};
const output = resolve(values.output || join(root, '.cache/viewer-sweep', new Date().toISOString().replaceAll(':', '-')));
let browser, context, server, origin, interrupted = false;

function deadline(operation, ms, description) {
  let timer;
  return Promise.race([operation, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms ${description}`)), ms);
  })]).finally(() => clearTimeout(timer));
}

async function startViewer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: root, env: {...process.env, USD_VIEWER_HOST: '127.0.0.1', PORT: '0'}, stdio: ['ignore', 'pipe', 'inherit'],
  });
  let startup = '';
  return deadline(new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', code => reject(new Error(`Viewer server exited with code ${code}.`)));
    server.stdout.on('data', chunk => {
      if (startup === null) return;
      startup = (startup + chunk).slice(-4096);
      const port = startup.match(/Your app is listening on http:\/\/localhost:(\d+)/)?.[1];
      if (port) {
        startup = null;
        resolve(`http://127.0.0.1:${port}/`);
      }
    });
  }), 30000, 'starting the viewer server');
}

async function ensureBrowser() {
  if (browser?.isConnected()) return;
  browser = await chromium.launch({
    ...(values.chrome ? {executablePath: resolve(values.chrome)} : {channel: 'chrome'}),
    headless: !values.headed,
    handleSIGINT: false, handleSIGTERM: false,
  });
  context = await browser.newContext({viewport, deviceScaleFactor: 1});
  await context.addInitScript(() => {
    window.__usdViewerDiagnosticsMode = true;
    localStorage.setItem('needle-usd-sample-picker-v1', JSON.stringify({group: 'needle'}));
  });
}

async function openViewer(page) {
  const url = new URL(origin);
  for (const [key, value] of Object.entries({workspace: 'viewer', viewer: 'three', render: values.render, assetCache: '0'})) {
    url.searchParams.set(key, value);
  }
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => window.__usdViewerRuntimeReady && window.collectUsdViewerDebugTargets);
}

function watchPage(page) {
  const issues = new Map();
  function record(kind, message, url = '') {
    const text = message?.trim().slice(0, 4000) || kind;
    const key = JSON.stringify([kind, text, url]);
    const existing = issues.get(key);
    if (existing) existing.count++;
    // Keep repeated pipeline errors from flooding a long run.
    else if (issues.size < (kind === 'warning' ? 25 : 100)) {
      issues.set(key, {kind, message: text, ...(url && {url}), count: 1});
    }
  }
  page.on('console', message => {
    if (['error', 'warning'].includes(message.type())) record(message.type(), message.text(), message.location().url);
  });
  page.on('pageerror', error => record('exception', error.stack || error.message));
  page.on('crash', () => record('crash', 'Chromium closed the asset page.'));
  page.on('requestfailed', request => {
    const error = request.failure()?.errorText;
    if (error !== 'net::ERR_ABORTED') record('request', error, request.url());
  });
  page.on('response', response => {
    if (response.status() >= 400) record('http', `HTTP ${response.status()}`, response.url());
  });
  return {record, issues};
}

async function inspectFrame(page) {
  return page.evaluate(async () => {
    const handle = window.usdHydra;
    if (!handle) return null;
    await handle.materialsReady();
    const {device} = window.renderer.backend ?? {};
    const canvas = window.renderer.domElement;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await device?.queue.onSubmittedWorkDone();
    let drawables = 0;
    handle.scene.traverseVisible(object => { if (object.material) drawables++; });
    const adapter = device?.adapterInfo;
    return {
      drawables, backend: window.usdRenderModes?.backend,
      ...(adapter && {gpu: {vendor: adapter.vendor, architecture: adapter.architecture, description: adapter.description}}),
      actualRenderMode: window.usdRenderModes?.mode,
      canvas: {width: canvas.width, height: canvas.height},
      diagnostics: handle.diagnostics(),
      compositionErrors: window.usdStage?.GetCompositionErrors() ?? [],
    };
  });
}

async function lumaRange(page, capture) {
  return page.evaluate(async data => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const sample = document.createElement('canvas');
    sample.width = sample.height = 32;
    const context = sample.getContext('2d');
    // Sample the central region so viewport buttons and progress toasts do not
    // count as rendered geometry.
    context.drawImage(bitmap, bitmap.width * .15, bitmap.height * .15,
      bitmap.width * .7, bitmap.height * .65, 0, 0, 32, 32);
    bitmap.close();
    const pixels = context.getImageData(0, 0, 32, 32).data;
    let min = 255, max = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const luma = (pixels[i] * 2 + pixels[i + 1] * 7 + pixels[i + 2]) / 10;
      min = Math.min(min, luma);
      max = Math.max(max, luma);
    }
    return Math.round(max - min);
  }, capture.toString('base64'));
}

async function frameIntervals(page) {
  return page.evaluate(count => new Promise(resolve => {
    const intervals = [];
    let previous;
    function tick(time) {
      if (previous !== undefined) intervals.push(time - previous);
      previous = time;
      if (intervals.length < count) requestAnimationFrame(tick);
      else resolve(intervals);
    }
    requestAnimationFrame(tick);
  }), frames);
}

async function checkAsset(target, index) {
  await ensureBrowser();
  const page = await context.newPage();
  const {record, issues} = watchPage(page);
  const timing = createPhaseTiming();
  const result = {target, timings: {}, findings: []};
  let viewportCapture;
  try {
    await deadline((async () => {
      await openViewer(page);
      await page.evaluate(() => {
        const device = window.renderer.backend?.device;
        device?.lost.then(info => console.error(`WebGPU device lost (${info.reason}): ${info.message}`));
        if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
          let longestTask = 0;
          const record = entries => {
            for (const {duration} of entries) longestTask = Math.max(longestTask, duration);
          };
          const observer = new PerformanceObserver(list => record(list.getEntries()));
          observer.observe({type: 'longtask'});
          window.__finishUsdAssetOpening = () => {
            record(observer.takeRecords());
            observer.disconnect();
            return longestTask;
          };
        }
      });
      result.timings.startupMs = Math.round(timing.enter('open') * 1000);
      const started = performance.now();
      await page.evaluate(file => {
        const link = document.createElement('a');
        link.className = 'file';
        link.href = '/?file=' + encodeURIComponent(file);
        document.body.append(link);
        link.click();
        link.remove();
      }, target.url);
      await page.waitForFunction(({url, executable}) => {
        const error = document.querySelector('#load-error.visible');
        if (error) throw new Error(error.textContent.trim());
        const loaded = window.__usdViewerLoaded;
        return loaded?.file === url && (!executable || loaded.example === executable);
      }, target, {timeout});
      result.timings.loadMs = Math.round(performance.now() - started);
      timing.enter('initial-frame');
      result.scene = await inspectFrame(page);
      result.timings.settledFrameMs = Math.round(performance.now() - started);
      if (result.timings.settledFrameMs > budgets.loadMs) result.findings.push('slow-load');
      const longestTask = await page.evaluate(() => window.__finishUsdAssetOpening?.());
      if (longestTask !== undefined) {
        result.timings.maxOpeningTaskMs = longestTask;
        if (longestTask > budgets.maxFrameMs) result.findings.push('opening-main-thread-stall');
      }
      if (result.scene) {
        if (result.scene.actualRenderMode !== values.render) result.findings.push('render-mode-changed');
        if (result.scene.diagnostics.materialFallbacks) result.findings.push('material-fallbacks');
        if (result.scene.diagnostics.materialXCreateFailures) record('material', 'MaterialX creation failed.');
        for (const error of result.scene.compositionErrors) record('composition', String(error));
        timing.enter('steady-frames');
        const intervals = (await frameIntervals(page)).sort((a, b) => a - b);
        result.timings.p95FrameMs = Number(intervals[Math.ceil(intervals.length * .95) - 1].toFixed(2));
        result.timings.maxFrameMs = Number(intervals.at(-1).toFixed(2));
        if (result.timings.p95FrameMs > budgets.p95FrameMs) result.findings.push('slow-frames');
        if (result.timings.maxFrameMs > budgets.maxFrameMs) result.findings.push('frame-stall');
        if (result.scene.drawables) {
          timing.enter('check-preview');
          viewportCapture = await page.locator('canvas.usd-viewer-three-canvas').screenshot({timeout: 5000});
          result.scene.lumaRange = await lumaRange(page, viewportCapture);
          if (result.scene.lumaRange < 4) result.findings.push('flat-frame');
        }
      } else if (!target.executable) record('scene', 'The asset opened without a USD scene.');
    })(), timeout, `checking ${target.name}`);
  } catch (error) {
    record('test', error.message);
  }
  result.elapsed = timing.snapshot();
  result.issues = [...issues.values()];
  result.failed = result.issues.some(entry => entry.kind !== 'warning');
  result.slow = result.findings.some(finding => ['slow-load', 'slow-frames', 'frame-stall', 'opening-main-thread-stall'].includes(finding));
  const capture = values.screenshots === 'all' || values.screenshots === 'findings' && (result.failed || result.findings.length);
  if (!interrupted && !page.isClosed() && capture) {
    const screenshot = `captures/${String(index + 1).padStart(4, '0')}.png`;
    try {
      const file = join(output, screenshot);
      if (!result.failed && viewportCapture) await writeFile(file, viewportCapture);
      else await page.screenshot({path: file, timeout: 5000});
      result.screenshot = screenshot;
    } catch (error) { result.screenshotError = error.message; }
  }
  await page.close().catch(() => {});
  return result;
}

function interrupt() {
  interrupted = true;
  void browser?.close().catch(() => {});
}
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
try {
  origin = values.url ? new URL(values.url).href : await startViewer();
  await ensureBrowser();
  const inventory = await context.newPage();
  const targets = await deadline((async () => {
    await openViewer(inventory);
    return inventory.evaluate(sources => window.collectUsdViewerDebugTargets(sources), catalogs[values.catalog]);
  })(), timeout, 'reading the asset catalogs');
  await inventory.close();
  for (const source of catalogs[values.catalog]) {
    if (!targets.some(target => target.source === source)) throw new Error(`Catalog returned no ${source} assets.`);
  }
  const selected = targets.filter(target => {
    const text = `${target.name} ${target.root} ${target.url}`.toLowerCase();
    return !matches.length || matches.some(term => text.includes(term));
  }).slice(0, limit);
  if (!selected.length) throw new Error('No matching assets.');

  if (values.list) console.log(JSON.stringify(selected, null, 2));
  else {
    await mkdir(output, {recursive: true});
    const journal = join(output, 'results.jsonl');
    await writeFile(journal, '', {flag: 'wx'});
    if (values.screenshots !== 'none') await mkdir(join(output, 'captures'), {recursive: true});
    const startedAt = new Date().toISOString();
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
    const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], {cwd: root, encoding: 'utf8'}).trim());
    await writeJsonAtomic(join(output, 'run.json'), {
      startedAt, checkout: {commit, dirty}, server: origin, chrome: browser.version(), platform: process.platform, arch: process.arch,
      viewport, render: values.render, budgets, frames, timeout, targets: selected,
    });
    console.log(`Checking ${selected.length} assets in ${values.render}. Results in ${output}`);
    const results = [];
    for (const [index, target] of selected.entries()) {
      if (interrupted) break;
      const result = await checkAsset(target, index);
      results.push(result);
      await appendFile(journal, JSON.stringify(result) + '\n');
      const tags = [result.failed && 'FAIL', result.slow && 'SLOW', !result.failed && !result.slow && result.findings.length && 'REVIEW'].filter(Boolean).join(' ');
      console.log(`[${index + 1}/${selected.length}] ${tags || 'OK'} ${target.name} (${result.timings.settledFrameMs ?? '—'} ms)`);
    }
    const failed = results.filter(result => result.failed).length;
    const slow = results.filter(result => result.slow).length;
    const highestTimings = metric => results.filter(result => Number.isFinite(result.timings[metric]))
      .sort((a, b) => b.timings[metric] - a.timings[metric]).slice(0, 10)
      .map(({target, timings}) => ({name: target.name, url: target.url, ms: timings[metric]}));
    await writeJsonAtomic(join(output, 'report.json'), {
      startedAt, finishedAt: new Date().toISOString(), selected: selected.length,
      completed: results.length, failed, slow, interrupted,
      slowestLoads: highestTimings('settledFrameMs'), slowestFrames: highestTimings('p95FrameMs'), results,
    });
    console.log(`${results.length}/${selected.length} checked, ${failed} failed, ${slow} slow. ${join(output, 'report.json')}`);
    if (failed || slow && values['fail-on-slow']) process.exitCode = 1;
  }
} catch (error) {
  if (!interrupted) {
    console.error(error);
    process.exitCode = 1;
  }
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
  if (interrupted) process.exitCode = 130;
}
