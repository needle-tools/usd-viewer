import { createRenderModes } from '../renderers/index.js';
import { installViewerStyle } from './style.js';

export async function mountRenderModePicker({ container = document.body, style = true, layout = 'compact', onModeChange = () => {}, onSettingsChange = () => {}, ...options }) {
  if (style) installViewerStyle();
  const panel = document.createElement('div'); panel.id = 'render-mode-controls'; panel.className = 'viewer-render-modes'; panel.dataset.layout = layout;
  const label = document.createElement('label'); label.className = 'usd-settings-row'; label.textContent = layout === 'settings' ? 'Mode' : 'Render ';
  const select = document.createElement('select'); select.setAttribute('aria-label', 'Render mode');
  for (const [value, title] of [['basic', 'Basic'], ['beauty', 'Beauty'], ['pathtraced', 'Path traced (MuTracer)']]) {
    const option = document.createElement('option'); option.value = value; option.textContent = title;
    option.disabled = value === 'beauty' && !options.renderer.isWebGPURenderer; select.append(option);
  }
  const status = document.createElement('span'); status.setAttribute('role', 'status');
  label.append(select); panel.append(label, status); container.append(panel);
  let denoiserInput, pathFields, bloomFields;
  const modes = await createRenderModes({ ...options, onStatus(info) {
    panel.dataset.status = info.status;
    if (info.error) { status.textContent = info.error; panel.dataset.error = 'true'; }
    else { delete panel.dataset.error; status.textContent = info.status === 'loading' ? 'Loading…' : info.mode.startsWith('pathtraced') ? info.status === 'previewing' ? 'Preview' : `${info.samples} / ${info.maxSamples}${info.status === 'denoising' ? ' · Denoising…' : ''}` : ''; }
    if (pathFields) {
      pathFields.hidden = !info.mode.startsWith('pathtraced');
      denoiserInput.value = modes.settings.denoiser || 'none';
    }
    if (bloomFields) bloomFields.hidden = info.mode.startsWith('pathtraced');
    select.value = info.mode; options.onStatus?.(info);
  } });
  function field(title, input) {const label=document.createElement('label');label.className='usd-settings-row';label.append(document.createTextNode(title),input);return label;}
  function showError(error) {
    status.textContent = error.message;
    panel.dataset.error = 'true';
  }
  function number(title, value, min, max, change, step = 1) {
    const input = document.createElement('input');
    input.type = 'number'; input.min = min; input.max = max; input.step = step; input.value = value;
    input.setAttribute('aria-label', title);
    input.onchange = () => void change(input.valueAsNumber).catch(showError);
    return input;
  }
  function sliderField(label, title, value, min, max, step, change, typicalMax = max) {
    const slider = document.createElement('input');
    slider.type = 'range'; slider.min = min; slider.step = step;
    // Give dragging useful precision around ordinary HDR values. A typed or
    // restored value above that range extends the track to include it.
    function setSlider(next) {
      slider.max = Math.max(typicalMax, next);
      slider.value = next;
      updateFill();
    }
    function updateFill() {
      const fraction = (slider.valueAsNumber - min) / (Number(slider.max) - min);
      slider.style.setProperty('--usd-range-fill', fraction * 100 + '%');
    }
    setSlider(value);
    slider.setAttribute('aria-label', title);
    const exact = number(title, value, min, max, async next => {
      await change(next);
      setSlider(next);
    }, step);
    slider.oninput = () => {
      updateFill();
      exact.value = slider.value;
      void change(slider.valueAsNumber).catch(showError);
    };
    const controls = document.createElement('span');
    controls.className = 'usd-render-values'; controls.append(slider, exact);
    const row = document.createElement('div');
    row.className = 'usd-settings-row'; row.append(document.createTextNode(label), controls);
    return row;
  }
  if (layout === 'settings') {
    const exposure = sliderField('Exposure', 'Exposure', options.renderer.toneMappingExposure, 0, 32, 0.01, async value => {
      if (!Number.isFinite(value) || value < 0 || value > 32) throw new Error('Exposure must be between 0 and 32.');
      options.renderer.toneMappingExposure = value;
      onSettingsChange({...modes.settings, exposure:value});
    }, 4);
    panel.insertBefore(exposure, status);
    pathFields=document.createElement('div');pathFields.className='usd-path-settings';pathFields.hidden=true;
    const change=async next=>{await modes.setSettings(next);onSettingsChange({...modes.settings,exposure:options.renderer.toneMappingExposure});};
    if (options.renderer.isWebGPURenderer) {
      bloomFields = document.createElement('div');
      const enabled = document.createElement('input');
      enabled.type = 'checkbox'; enabled.setAttribute('role', 'switch'); enabled.setAttribute('aria-label', 'Bloom');
      enabled.checked = modes.settings.bloom;
      const parameters = document.createElement('div'); parameters.hidden = !enabled.checked;
      enabled.onchange = async () => {
        enabled.disabled = true;
        try { await change({bloom:enabled.checked}); }
        catch (error) { showError(error); }
        finally {
          enabled.checked = modes.settings.bloom;
          parameters.hidden = !enabled.checked;
          enabled.disabled = false;
        }
      };
      for (const [key, label, max, step, typicalMax] of [['bloomStrength', 'Strength', 10, 0.01, 2], ['bloomRadius', 'Radius', 1, 0.01, 1], ['bloomThreshold', 'Threshold', 100, 0.1, 4]]) {
        parameters.append(sliderField(label, 'Bloom ' + label.toLowerCase(), modes.settings[key], 0, max, step, value => change({[key]:value}), typicalMax));
      }
      bloomFields.append(field('Bloom', enabled), parameters); panel.insertBefore(bloomFields, status);
    }
    const sampleInput=number('Samples',modes.settings.maxSamples,1,65536,value=>change({maxSamples:value}));
    const bounces = sliderField('Bounces', 'Bounces', modes.settings.bounces, 1, 20, 1, value => change({bounces:value}));
    denoiserInput=document.createElement('select');denoiserInput.setAttribute('aria-label','Denoiser');
    for(const [value,title] of [['jnlm','JNLM'],['oidn-fast','OIDN · Fast'],['oidn','OIDN · Quality'],['none','Off']]){const option=document.createElement('option');option.value=value;option.textContent=title;denoiserInput.append(option);}denoiserInput.value=modes.settings.denoiser||'none';
    denoiserInput.onchange=()=>void change({denoiser:denoiserInput.value==='none'?null:denoiserInput.value}).catch(error=>{status.textContent=error.message;panel.dataset.error='true';});
    pathFields.append(field('Samples',sampleInput),bounces,field('Denoiser',denoiserInput));panel.insertBefore(pathFields,status);
  }
  async function choose(mode) {
    select.disabled = true;
    try { await modes.setMode(mode); onModeChange(modes.mode); }
    catch (error) { select.value = modes.mode; status.textContent = error.message; panel.dataset.error = 'true'; }
    finally { select.disabled = false; }
  }
  select.addEventListener('change', () => { void choose(select.value); });
  return { modes, select, status, panel, dispose() { modes.dispose(); panel.remove(); } };
}
