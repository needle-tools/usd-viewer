import {LARGE_SOURCE, SOURCE_PAGE} from './viewer-code-data.js';
import {fullscreenButton} from './viewer-fullscreen.js';
import {createSourceReader} from './viewer-code-reader.js';
import {viewerIcon} from './usd/viewer/icons.js';
import {stageLayers,readStageLayers} from './usd/scene/inspection.js';
import {readStageLayerBytes} from './usd/scene/sources.js';
import {findDataBlocks, arrayLayout, serializeArray} from './usd/viewer/arrayData.js';
import {mountArrayEditor, mountTimeSampleEditor, attachArrayInput} from './usd/viewer/arrayEditor.js';
import {createArrayEdits} from './usd/editing/index.js';
import {sourceLocations, referencedSource, referencePaths} from './viewer-source-links.js';
import {canOpenStageSource} from './viewer-source-files.js';

// Inspect sources and edit typed array data without rewriting USD layers.
// File identities stay separate from the presentation and stage ownership,
// allowing an editor or an explicit root-open action to build on these sources.

const ICON_PATHS = {
  code: 'M320-240 80-480l240-240 57 57-184 184 183 183-56 56Zm320 0-57-57 184-184-183-183 56-56 240 240-240 240Z',
  check: 'M382-240 154-468l57-57 171 171 367-367 57 57-424 424Z',
};
/** Same geometry and attributes as the viewer icon set (Material Symbols, 960 grid on 16px). */
export function codeIcon(name) {
  if(name==='content_copy')return viewerIcon(name);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16');
  svg.setAttribute('class', 'usd-icon'); svg.dataset.icon = name; svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
  svg.innerHTML = `<path fill="currentColor" stroke="none" transform="translate(0 16) scale(0.016666666667)" d="${ICON_PATHS[name]}"/>`;
  return svg;
}

const JS_KEYWORDS = new Set('async await break case catch class const continue default delete do else export extends false finally for from function if import in instanceof let new null of return static switch this throw true try typeof undefined var void while yield'.split(' '));
const USDA_KEYWORDS = new Set('def over class variantSet variants prepend append add delete reorder uniform custom rel references payload inherits specializes subLayers subLayerOffsets kind instanceable active apiSchemas timeSamples connect None true false'.split(' '));
const USDA_TYPE = /^(?:bool|uchar|u?int(?:64)?|half|float|double|timecode|string|token|asset|opaque|dictionary|frame4d|matrix[234]d|quat[dfh]|(?:color|point|normal|vector|texCoord)[23][dfh]|(?:double|float|half|int)[234])$/;
const GRAMMARS = {
  javascript: {
    pattern: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^\\`])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|()([A-Za-z_$][\w$]*)|(\[[\d\s+\-.,eE()]+\]|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?|\.\d+)/g,
    word: word => JS_KEYWORDS.has(word) ? 'keyword' : '',
  },
  usda: {
    pattern: /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(@@@[\s\S]*?@@@|@[^@\n]*@|<[^<>\n]*>)|([A-Za-z_]\w*)|(\[[\d\s+\-.,eE()]+\]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/g,
    word: word => USDA_KEYWORDS.has(word) ? 'keyword' : USDA_TYPE.test(word) ? 'type' : '',
  },
};
// Dense numeric arrays share a span, so large geometry layers remain highlighted
// without creating a DOM node for each coordinate or normal component.
function highlight(text, language, decorate, offset = 0) {
  const grammar = GRAMMARS[language], fragment = document.createDocumentFragment();
  if (!grammar) { fragment.append(text); return fragment; }
  let last = 0, plain = '';
  const flush = () => { if (plain) { fragment.append(plain); plain = ''; } };
  for (const match of text.matchAll(grammar.pattern)) {
    plain += text.slice(last, match.index); last = match.index + match[0].length;
    const [, comment, string, path, word] = match;
    const kind = comment ? 'comment' : string ? 'string' : path ? 'path' : word ? grammar.word(word) : 'number';
    const decorated=decorate?.(match.index + offset,kind);
    if (!kind&&!decorated) { plain += match[0]; continue; }
    flush();
    const span = decorated || document.createElement('span'); if(kind)span.classList.add(`usd-code-${kind}`); span.textContent = match[0]; fragment.append(span);
  }
  plain += text.slice(last); flush();
  return fragment;
}

function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; }

/** Mount Files with independent file inspection and stage ownership. */
export function mountCodePane(container, {viewport, stateKey = 'needle-usd-code-source', isVisible = () => true} = {}) {
  const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; } };
  let saved = load(stateKey, {}), preferences = load(stateKey + ':files', {});
  const collapsed = new Set(preferences.collapsed || []), scrolls = preferences.scrolls || {};
  let fileWidth = Number.isFinite(preferences.width) ? preferences.width : null;
  let followSelection = preferences.followSelection !== false, selectionPath = '', followRevision = 0;
  const root = element('div','usd-code'), browser = element('aside','usd-code-browser');
  browser.setAttribute('aria-label','Files');
  const filter = element('input','usd-code-filter'); filter.type = 'search'; filter.placeholder = 'Filter files'; filter.setAttribute('aria-label','Filter files');
  filter.value = preferences.filter || '';
  const filterBar = element('div','usd-code-filters');
  filterBar.append(filter);
  const tree = element('div','usd-code-files'); tree.setAttribute('role','tree'); tree.setAttribute('aria-label','Sample files');
  browser.append(filterBar,tree);
  const divider = element('div','usd-code-divider'); divider.tabIndex = 0; divider.setAttribute('role','separator');
  divider.setAttribute('aria-label','Files width'); divider.setAttribute('aria-orientation','vertical');
  const reader = element('div','usd-code-reader'), toolbar = element('div','usd-code-toolbar');
  const picker = element('select','usd-code-source'); picker.setAttribute('aria-label','Source');
  const pickerAction = element('span','usd-code-picker-action');
  const filename = element('span','usd-code-filename');
  const copy = element('button','usd-icon-button'); copy.type = 'button'; copy.title = 'Copy'; copy.setAttribute('aria-label','Copy source'); copy.append(codeIcon('content_copy'));
  const announcer = element('span','usd-code-announcer'); announcer.setAttribute('aria-live','polite');
  const tool=(label,action)=>{const button=element('button','usd-code-action',label);button.type='button';button.setAttribute('aria-label',label);button.onclick=action;toolbar.append(button);return button;};
  const iconButton=(label,icon)=>{const button=element('button','usd-icon-button');button.type='button';button.title=label;button.setAttribute('aria-label',label);button.append(viewerIcon(icon));return button;};
  function fileFilter(key,label,icon,description) {
    const button = iconButton(label,icon);
    button.title = description;
    button.setAttribute('aria-pressed',String(preferences[key] === true));
    button.onclick = () => {
      preferences[key] = !preferences[key];
      button.setAttribute('aria-pressed',String(preferences[key]));
      filterFiles();
    };
    filterBar.append(button);
  }
  fileFilter('referencedOnly','Show only referenced files','link','Show the stage root, its composed layers, and resources used by the stage');
  fileFilter('loadableOnly','Show only loadable files','stage_root','Show files that can open as a stage root');
  const back=iconButton('Previous source','arrow_back'),forward=iconButton('Next source','chevron_right');
  const linked = iconButton('Follow selection', 'link');
  linked.setAttribute('aria-pressed',String(followSelection));
  linked.onclick=()=>{followSelection=!followSelection;linked.setAttribute('aria-pressed',String(followSelection));saveFiles();if(followSelection)void followSelected();else followRevision++;};
  toolbar.append(back,forward,picker,pickerAction,filename,announcer);
  const rawButton=iconButton('Expand arrays','data_array');
  rawButton.onclick=()=>{closeArray();const {scrollTop,scrollLeft}=view;rawSource=!rawSource;drawSource();view.scrollTop=scrollTop;view.scrollLeft=scrollLeft;};
  const editButton=tool('Edit source',()=>{closeArray();sourceEditing=!sourceEditing;editButton.setAttribute('aria-pressed',String(sourceEditing));sourceInput.value=text;drawSource();if(sourceEditing)sourceInput.focus();});
  const arrayButton=tool('Array',()=>{});
  const pageBack=iconButton('Previous source page','chevron_left'),pageNext=iconButton('Next source page','chevron_right'),pageRange=element('span','usd-code-page-range');
  pageBack.hidden=pageNext.hidden=pageRange.hidden=true;toolbar.append(pageBack,pageRange,pageNext);
  const runButton=tool('Run',async()=>{const bound=binding;runButton.disabled=true;try{await bound.runExample(text);}catch(error){status.textContent=error.message;}finally{if(bound===binding)refreshTools();}});
  const undoButton=tool('Undo array edit',()=>void replayEdit(false)),redoButton=tool('Redo array edit',()=>void replayEdit(true));undoButton.textContent='Undo';redoButton.textContent='Redo';
  const actions = element('div','usd-code-icons');
  actions.append(rawButton,linked,copy,fullscreenButton(root,'Files')); toolbar.append(actions);
  const status = element('div','usd-code-status'); status.setAttribute('role','status');
  const view = element('pre','usd-code-view'); view.tabIndex = 0; view.setAttribute('role','region');
  const code = element('code'); view.append(code);
  const preview = element('div','usd-code-preview'), empty = element('div','usd-panel-empty','No source');
  const sourceInput=element('textarea','usd-code-input');sourceInput.setAttribute('aria-label','JavaScript source');sourceInput.spellcheck=false;sourceInput.hidden=true;
  const body=element('div','usd-code-body'), surface=element('div','usd-code-surface');
  const arrayDivider=element('div','usd-code-divider usd-code-array-divider'), arraySidebar=element('aside','usd-code-array-sidebar');
  arrayDivider.tabIndex=0;arrayDivider.setAttribute('role','separator');arrayDivider.setAttribute('aria-label','Array editor width');arrayDivider.setAttribute('aria-orientation','vertical');
  arraySidebar.setAttribute('aria-label','Array editor');arrayDivider.hidden=arraySidebar.hidden=true;
  surface.append(view,sourceInput,preview,empty);body.append(surface,arrayDivider,arraySidebar);
  reader.append(toolbar,status,body); root.append(browser,divider,reader); container.append(root);
  let binding = null, sources = [], selected = '', listener = null, dirty = true, token = 0, text = '', shownKey = '', revision = 0;
  let timer, firstNotice = 0, copiedTimer, disposed = false, imageUrl = '', readAbort, resizeFrame = 0, resizeWindow, layout, drag, scrollTimer;
  const cache = new Map();
  let sourceReader,sourceAnalysis,sourcePageState,pageRequest=0;
  let shownValue,rawSource=false,sourceEditing=false,hasArrays=false,arrayEditor,editOwner;
  let sourceHistory=[],historyIndex=-1;
  const readingPositions = new Map();
  const drafts=new Map(Object.entries(load(stateKey+':drafts',{})).filter(([,value])=>typeof value==='string'&&value.length<=200000).slice(-10)),draftHistory=new Map();let draftTimer;
  function saveDrafts(){clearTimeout(draftTimer);try{localStorage.setItem(stateKey+':drafts',JSON.stringify(Object.fromEntries([...drafts].filter(([,value])=>value.length<=200000).slice(-10))));}catch{}}
  const draftWindow=root.ownerDocument.defaultView;draftWindow.addEventListener('pagehide',saveDrafts);
  const draftKey=()=>contextKey()+'|'+selected;
  let arrayWidth=Number.isFinite(preferences.arrayWidth)?preferences.arrayWidth:null,arrayLayoutState,arrayDrag;
  function arrayVisible(open){arrayDivider.hidden=arraySidebar.hidden=!open;if(open)measureArray();else finishArrayDrag();}
  const arrayInput=attachArrayInput(sourceInput,arrayButton,arraySidebar,{onToggle:arrayVisible});
  function closeArray(){arrayEditor?.dispose();arrayEditor=null;arrayInput.close();arrayVisible(false);}
  function refreshTools(){
    back.disabled=historyIndex<=0;forward.disabled=historyIndex>=sourceHistory.length-1;
    const js=shownKey==='example';
    const reading=shownKey!==selected;editButton.disabled=reading;arrayButton.disabled=reading;rawButton.disabled=reading;
    editButton.setAttribute('aria-pressed',String(sourceEditing));editButton.hidden=!js;arrayButton.hidden=!js||!sourceEditing;runButton.hidden=!js||!binding?.runExample;rawButton.hidden=shownValue?.kind!=='text'||sourceEditing||!hasArrays;
    rawButton.setAttribute('aria-label',rawSource?'Compact arrays':'Expand arrays');rawButton.setAttribute('aria-pressed',String(rawSource));
    rawButton.title=rawSource?'Collapse array values to compact table links':'Show array values inline in the code';
    const history=draftHistory.get(contextKey()+'|'+shownKey);undoButton.hidden=redoButton.hidden=js?!history?.entries.length:!(editOwner?.canUndo||editOwner?.canRedo);
    undoButton.disabled=reading||(js?!history?.cursor:!editOwner?.canUndo);redoButton.disabled=reading||(js?!history||history.cursor>=history.entries.length:!editOwner?.canRedo);
    runButton.disabled=reading||text===binding?.example?.code;
    copy.disabled=reading||shownValue?.kind!=='text';
  }
  function draft(value,record=true){
    if(record&&value!==text){const h=draftHistory.get(draftKey())||{entries:[],cursor:0};h.entries.splice(h.cursor);h.entries.push({before:text,after:value});if(h.entries.length>30)h.entries.shift();h.cursor=h.entries.length;draftHistory.set(draftKey(),h);}
    text=value;drafts.delete(draftKey());drafts.set(draftKey(),value);clearTimeout(draftTimer);draftTimer=setTimeout(saveDrafts,250);cache.set(selected,{kind:'text',text:value});if(sourceInput.value!==value)sourceInput.value=value;drawSource();refreshTools();
  }
  sourceInput.oninput=()=>draft(sourceInput.value,false);
  async function replayEdit(forward){
    try {
      const source=sources.find(source=>sourceKey(source)===selected);
      if(source?.kind==='example'){const h=draftHistory.get(draftKey());if(!h||(forward?h.cursor>=h.entries.length:h.cursor===0))return;const entry=h.entries[forward?h.cursor:h.cursor-1];if(text!==(forward?entry.before:entry.after))throw new Error('Source was edited elsewhere.');draft(forward?entry.after:entry.before,false);h.cursor+=forward?1:-1;}
      else {await editOwner?.[forward?'redo':'undo']();dirty=true;await render();}
      refreshTools();status.textContent='';
    }catch(error){status.textContent=error.message;}
  }
  function releaseSourceReader(){sourceReader?.dispose();sourceReader=sourceAnalysis=sourcePageState=undefined;pageRequest++;pageBack.hidden=pageNext.hidden=pageRange.hidden=true;}
  async function rawPage(start){
    if(!sourceReader||shownKey!==selected)return;const reader=sourceReader,request=++pageRequest;
    try{const page=await reader.request('page',{start});if(reader!==sourceReader||request!==pageRequest||shownKey!==selected)return;sourcePageState=page;drawSource();view.scrollTop=view.scrollLeft=0;}catch(error){if(reader===sourceReader)status.textContent=error.message;}
  }
  pageBack.onclick=()=>void rawPage(Math.max(0,(sourcePageState?.start||0)-SOURCE_PAGE));
  pageNext.onclick=()=>void rawPage(sourcePageState?.end||0);
  function drawSource(){
    const source=sources.find(source=>sourceKey(source)===selected);if(!source)return;
    view.hidden=sourceEditing||shownValue?.kind!=='text';sourceInput.hidden=!sourceEditing||source.kind!=='example';refreshTools();
    if(sourceEditing)return;
    const large=!!sourceAnalysis,rawPage=large&&(rawSource||sourceAnalysis.rawOnly);
    if(rawPage&&!sourcePageState){void rawPageFirst();return;}
    const displayText=rawPage?sourcePageState.text:large?sourceAnalysis.text:text;
    pageBack.hidden=pageNext.hidden=pageRange.hidden=!rawPage;
    if(rawPage){pageBack.disabled=!sourcePageState.start;pageNext.disabled=sourcePageState.end>=sourcePageState.total;pageRange.textContent=`${(sourcePageState.start+1).toLocaleString()}–${sourcePageState.end.toLocaleString()} / ${sourcePageState.total.toLocaleString()}`;}
    const locations=rawPage?sourceLocations(displayText,source.language):large?sourceAnalysis.locations:sourceLocations(text,source.language),resolveUrl=path=>binding?.handle?.driver?.resolveAssetUrl?.(path),defined=new Set(locations.definitions.values()),primAvailability=new Map();
    const decorate=(at,kind)=>{
      const definition=locations.definitions.get(at),link=locations.links.get(at);
      if(link){
        const known=link.kind==='prim'&&!link.asset?null:referencedSource(link.asset||link.target,source,sources,resolveUrl);
        if(link.kind==='file'&&!known||link.kind==='prim'&&!link.asset&&!canFollow(link.target,defined,primAvailability))return;
        const anchor=element('a','usd-code-link'),href=link.kind==='prim'&&!link.asset?'':known?.url||referencePaths(link.asset||link.target,source,resolveUrl).find(path=>/^https?:\/\//i.test(path));
        anchor.href=link.kind==='url'?link.target:href||'#';anchor.dataset.reference=link.target;
        anchor.title=link.asset?`${link.asset} · ${link.target}`:link.target;
        if(link.kind==='url'&&!known){anchor.target='_blank';anchor.rel='noopener noreferrer';}
        else anchor.onclick=event=>{
          if(href&&(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey))return;
          event.preventDefault();if(event.button!==0)return;
          void followReference(link,source).catch(error=>{status.textContent=error.message;});
        };
        return anchor;
      }
      if(definition){const span=element('span','usd-code-definition');span.dataset.usdPath=definition;return span;}
    };
    const availableArrays=(large?sourceAnalysis.arrays:findDataBlocks(text,source.language)).filter(array=>![...locations.links.keys()].some(at=>at>=array.start&&at<array.end));
    hasArrays=availableArrays.some(array=>array.large||array.largeSamples||array.end-array.start>=64||array.value.flat(Infinity).length>4);refreshTools();
    const fragment=document.createDocumentFragment(),arrays=rawSource||sourceAnalysis?.rawOnly?[]:availableArrays;let last=0;
    for(const array of arrays){
      fragment.append(highlight(displayText.slice(last,array.start),source.language,decorate,last));
      const wrapper=element('span','usd-code-array'),raw=element('span','usd-code-array-literal',displayText.slice(array.start,array.end));
      const button=element('button','usd-code-array-button');button.type='button';const layout=array.summary||arrayLayout(array.value,array.type,array.name),count=array.count??array.value.length;
      const literal=displayText.slice(array.start,array.end);button.dataset.summary=array.sampled?`{ ${(array.sampleCount??array.samples.length).toLocaleString()} samples }`:count*layout.width<=4&&literal.length<64?literal:layout.width===1?`[ ${count.toLocaleString()} ${count===1?'value':'values'} ]`:`[ ${count.toLocaleString()} × ${layout.dims.length===3?layout.dims.slice(1).join('×'):layout.columns.join('')} ]`;
      button.dataset.arrayId=array.property?`${array.property.primPath}.${array.property.name}@${array.sampled?'samples':array.property.time}`:`${array.name}@${array.start}`;button.setAttribute('aria-label',`Open ${array.name} array`);button.title=`${array.property?.primPath||array.name} · ${array.sampleType||array.type||'Array'}`;
      button.onclick=async()=>{
        closeArray();const baseline=text,bound=binding,key=selected,reader=sourceReader,editable=source.kind==='example'||source.kind==='layer'&&!!array.property&&!!editOwner;
        if(array.sampled){
          const index = sourceAnalysis?.arrays.indexOf(array);
          arrayVisible(true);arrayEditor=mountTimeSampleEditor(arraySidebar,{...array,editable,
            readSamples:array.largeSamples ? (start,count,preview)=>reader.request('samples',{index,start,count,preview}) : undefined,
            getTime:()=>bound.handle?.getTime(),
            readCurrent:array.property && source.kind==='layer' ? time=>bound.handle.readStage(async stage=>{
              let prim,attr;
              try {
                prim=stage.GetPrimAtPath(array.property.primPath);
                if (!prim.IsValid()) return;
                attr=prim.GetAttribute(array.property.name);
                if (attr.IsValid()) return await attr.GetValuePage(time,0,3);
              } finally { attr?.delete();prim?.delete(); }
            }) : undefined,
            onClose:()=>{arrayEditor=null;arrayVisible(false);button.focus({preventScroll:true});},onApply:async(value,sample)=>{
              if(bound!==binding||key!==selected||baseline!==text)throw new Error('Source changed. Reopen the data.');
              await editOwner.apply(source.identifier,{property:{...array.property,time:sample.time}},sourceAnalysis?undefined:baseline,value,{expected:sample.value});
              dirty=true;await render();refreshTools();
            }});return;
        }
        let values=array.value;
        if(array.large){
          status.textContent='Reading array…';button.disabled=true;
          try{values=await reader.request('array',{index:sourceAnalysis.arrays.indexOf(array)});}catch(error){if(reader===sourceReader)status.textContent=error.message;return;}finally{button.disabled=false;}
          if(bound!==binding||key!==selected||reader!==sourceReader)return;status.textContent='';
        }
        arrayVisible(true);arrayEditor=mountArrayEditor(arraySidebar,{...array,value:values,timeCode:array.property?.time,editable,create:source.kind==='example'&&array.value.length===0&&!array.type,onClose:()=>{arrayEditor=null;arrayVisible(false);[...code.querySelectorAll('[data-array-id]')].find(next=>next.dataset.arrayId===button.dataset.arrayId)?.focus({preventScroll:true});},onApply:async value=>{
          if(bound!==binding||key!==selected||baseline!==text)throw new Error('Source changed. Reopen the array.');
          if(source.kind==='example')draft(text.slice(0,array.originalCharacterStart??array.originalStart??array.start)+serializeArray(value,source.language)+text.slice(array.originalCharacterEnd??array.originalEnd??array.end));
          else {await editOwner.apply(source.identifier,array,sourceAnalysis?undefined:baseline,value,sourceAnalysis?{expected:values}:undefined);dirty=true;await render();refreshTools();}
        }});
      };
      wrapper.append(button,raw);fragment.append(wrapper);last=array.end;
    }
    fragment.append(highlight(displayText.slice(last),source.language,decorate,last));code.replaceChildren(fragment);
  }

  function rawPageFirst(){return rawPage(0);}

  function canonical(path) {
    if (/^https?:\/\//i.test(path)) {
      const url = new URL(path); path = url.pathname.startsWith('/test-fixtures/') ? url.pathname.slice(15) : url.host + url.pathname;
      try { path = decodeURIComponent(path); } catch {}
    }
    return String(path || '').replace(/\\/g,'/').replace(/^\/+/, '');
  }
  function sourceKey(source) { return source.kind === 'example' ? 'example' : `${source.kind}:${canonical(source.path)}`; }
  function matches(a,b) { a = canonical(a); b = canonical(b); return a === b || a.endsWith('/' + b); }
  // Package delimiters belong to the resolver identity, not the filename or
  // extension. Keep that identity intact for reads and source navigation.
  const displayPath = path => /\.usdz\[/i.test(path) ? path.replace(/(\.usdz)\[/gi, '$1/').replace(/\]+$/, '') : path;
  const basename = path => displayPath(path).split(/[?#]/)[0].split('/').pop();
  const extension = path => basename(path).split('.').pop().toLowerCase();
  function contextKey() { return binding?.example?.title || canonical(sources.find(source => source.role === 'root')?.path || ''); }
  function saveFiles() {
    const key = treeScrollKey(sources.find(source => source.role === 'root')) || contextKey();
    if (key && visible()) scrolls[key] = tree.scrollTop;
    try { localStorage.setItem(stateKey + ':files',JSON.stringify({width:fileWidth,arrayWidth,followSelection,collapsed:[...collapsed],filter:filter.value,referencedOnly:preferences.referencedOnly,loadableOnly:preferences.loadableOnly,scrolls})); } catch {}
  }
  let visibleSessionLayers = new Set(), layerRead = 0;
  function rebuildSources() {
    const files = binding?.getFiles?.({includeResources:visible(), includeProject:true}) || [];
    sources = [];
    if (binding?.example) sources.push({kind:'example',label:binding.example.title,path:binding.example.path || 'examples.js',language:'javascript',read:()=>drafts.get(contextKey()+'|example')??binding.example.code});
    let layers = [];
    try { if (binding?.stage) layers = stageLayers(binding.stage); } catch (error) { console.warn('Files pane could not list layers',error); }
    const paths = binding?.handle?.sourcePaths;
    const filesByPath = new Map(files.map(file => [file.path, file]));
    const usedFiles = new Set();
    for (const layer of layers) {
      if (layer.role === 'session' && !visibleSessionLayers.has(layer.identifier)) continue;
      if (layer.role === 'root' && binding?.wrappedRoot) continue;
      const path = layer.role === 'session' ? layer.displayName : paths ? paths.path(layer.identifier) : layer.identifier;
      const file = layer.role !== 'session' && (paths ? filesByPath.get(path) : files.find(file => matches(layer.identifier,file.path) || matches(layer.realPath,file.path)));
      if (file) usedFiles.add(file);
      const role = file?.file && file.file === binding?.wrappedRoot ? 'root' : layer.role;
      sources.push({...file,kind:'layer',role,identifier:layer.identifier,path:file?.path || path,label:role === 'session' ? layer.displayName : basename(path),language:'usda',canOpenAsRoot:role !== 'session' && canOpenStageSource(path),read:signal=>exportLayer(layer.identifier,role,signal)});
    }
    const listed = new Set(sources.map(source => canonical(source.path)));
    for (const file of files) {
      const key = canonical(file.path);
      if (usedFiles.has(file) || listed.has(key)) continue;
      listed.add(key);
      const layer = ['usd','usda','usdc','usdz'].includes(extension(file.path));
      sources.push({...file,kind:'file',role:'file',label:basename(file.path),language:layer?'usda':language(file.path),
        read:layer && binding?.usd ? signal=>exportLayer(file.identifier || file.url || file.path,undefined,signal) : signal=>file.read(signal)});
    }
    const project = binding?.projectId;
    for (const source of sources) {
      const path = project && source.role !== 'session'
        ? source.file && !source.url ? source.file.path : binding.getFiles.projectPath(source.path)
        : source.path;
      source.browserPath = displayPath(canonical(path));
    }
    picker.replaceChildren();
    for (const label of project ? ['Files'] : ['JavaScript','Stage root','Loaded in stage','Files']) {
      const members = project ? [...sources].sort((a,b)=>a.browserPath.localeCompare(b.browserPath))
        : sources.filter(source=>(source.kind === 'example' ? 'JavaScript' : sourceState(source) || 'Files') === label);
      if (!members.length) continue;
      const group = element('optgroup'); group.label = label;
      for (const source of members) {
        const path = source.browserPath;
        const option = element('option','',project || source.kind === 'file' ? path : source.label);
        option.value = sourceKey(source); option.title = path; option.dataset.role = source.role || 'example';
        group.append(option);
      }
      picker.append(group);
    }
    selected = resolveSelection(); picker.value = selected; picker.disabled = !sources.length;
    rebuildTree(); updateSelection();
  }
  function resolveSelection() {
    if (sources.some(source=>sourceKey(source) === selected)) return selected;
    let match;
    if (saved.role === 'root') match = sources.find(source => source.role === 'root');
    if (!match && binding?.projectId && binding.projectId === saved.projectId)
      match = sources.find(source=>source.browserPath === saved.path);
    if (match) return sourceKey(match);
    if (saved.kind === 'example') match = sources.find(source=>source.kind === 'example');
    else if (saved.kind === 'file') match = sources.find(source=>source.kind === 'file' && canonical(source.path) === saved.path);
    else if (saved.kind === 'layer') match = sources.find(source=>source.kind==='layer'&&(canonical(source.path) === saved.path || saved.identifier && source.identifier === saved.identifier))
      || sources.find(source=>saved.role === 'session' && source.role === 'session')
      || sources.find(source=>saved.role === 'layer' && source.label === saved.label);
    if (!match && saved.kind === 'layer') match = sources.find(source=>source.role === 'root');
    match ||= sources.find(source=>source.kind === 'example') || sources.find(source=>source.role === 'root') || sources[0];
    return match ? sourceKey(match) : '';
  }
  async function exportLayer(identifier, role, signal) {
    const bound = binding;
    return readStageLayerBytes(bound.handle, bound.usd, identifier, {
      signal, allowUncomposed: !role,
      isCurrent: () => !disposed && binding === bound && (!bound.isCurrent || bound.isCurrent()),
    });
  }
  function language(path) {
    const ext = extension(path);
    return ['js','mjs','cjs','ts','json'].includes(ext) ? 'javascript' : ['usda','usd','usdc','usdz'].includes(ext) ? 'usda' : 'text';
  }
  function visible() { return !disposed && root.isConnected && root.getClientRects().length > 0 && isVisible(); }
  function persist(source) {
    saved = {kind:source.kind,role:source.role,label:source.label,path:binding?.projectId ? source.browserPath : canonical(source.path),projectId:binding?.projectId};
    try { localStorage.setItem(stateKey,JSON.stringify(saved)); } catch {}
  }
  function updateSelection() {
    picker.value = selected;
    pickerAction.replaceChildren();
    const source = sources.find(candidate=>sourceKey(candidate) === selected);
    if (source) {
      const control = sourceControl(source,source.label);
      if (control) pickerAction.append(control);
    }
    for (const row of tree.querySelectorAll('[data-source-key]')) row.setAttribute('aria-selected',String(row.dataset.sourceKey === selected));
  }
  function sourceState(source) {
    if (source.role === 'root') return 'Stage root';
    if (source.kind === 'layer' || source.loaded) return 'Loaded in stage';
    return '';
  }
  function treeScrollKey(source) {
    if (!source) return;
    return binding?.projectId || source.file?.path || source.url || binding?.handle?.driver?.resolveAssetUrl?.(source.identifier || source.path) || source.path;
  }
  function openTreeRoot(source) {
    const key = treeScrollKey(source);
    if (key) scrolls[key] = tree.scrollTop;
    // The opened source becomes a layer in the new stage, even if it was
    // previously just a file in the project inventory.
    persist({...source, kind:'layer', role:'root'});
    return binding.openRoot(source);
  }
  function sourceControl(source,name) {
    const state = sourceState(source);
    const icon = state && viewerIcon(source.role === 'root' ? 'stage_root' : 'link');
    if (source.canOpenAsRoot && source.role !== 'root' && binding?.openRoot) {
      const action = element('button','usd-file-root-action');
      action.type = 'button';
      action.title = state ? state + ' · Open as stage root' : 'Open as stage root';
      action.setAttribute('aria-label','Open ' + name + ' as stage root');
      if (icon) action.append(icon);
      action.append(viewerIcon('stage_root'));
      action.onclick = event => { event.stopPropagation(); openTreeRoot(source); };
      action.ondblclick = event => event.stopPropagation();
      return action;
    }
    if (icon) {
      const badge = element('span','usd-file-status');
      badge.title = state; badge.append(icon);
      return badge;
    }
  }
  const rootDragType = 'application/x-usd-viewer-entrypoint';
  let draggedKey;
  function dropRoot(event) {
    const key = event.dataTransfer?.getData(rootDragType);
    if (!key || key !== draggedKey) return;
    draggedKey = undefined;
    event.preventDefault();
    const source = sources.find(source => sourceKey(source) === key);
    if (source?.canOpenAsRoot && source.role !== 'root') openTreeRoot(source);
  }
  viewport?.addEventListener('drop', dropRoot);
  function rebuildTree() {
    const previousFocus = tree.querySelector(':focus'), focused = previousFocus?.closest('[data-item-key]')?.dataset.itemKey;
    const top = tree.scrollTop;
    const query = filter.value.trim().toLocaleLowerCase();
    const filtered = query || preferences.referencedOnly || preferences.loadableOnly;
    const model = {dirs:new Map(),files:[]};
    for (const source of sources) {
      const matches = (!preferences.referencedOnly || source.referenced || (source.role !== 'session' && !!sourceState(source)))
        && (!preferences.loadableOnly || source.canOpenAsRoot)
        && (!query || `${source.browserPath} ${source.label}`.toLocaleLowerCase().includes(query));
      let parts = source.role === 'session' ? [source.label] : source.browserPath.split('/'), node = model, path = '';
      const name = parts.pop();
      for (const part of parts) {
        path += (path ? '/' : '') + part;
        if (!node.dirs.has(part)) node.dirs.set(part,{dirs:new Map(),files:[],path});
        node = node.dirs.get(part);
        if (matches) node.matches = true;
      }
      node.files.push({source,name,matches});
    }
    const fragment = document.createDocumentFragment();
    function row(label,key,depth,tag='button') {
      const button = element(tag,'usd-code-file'); if (tag === 'button') button.type = 'button'; button.setAttribute('role','treeitem'); button.setAttribute('aria-level',String(depth));
      button.tabIndex = -1; button.dataset.itemKey = key; button.style.setProperty('--file-depth',depth); button.title = key;
      button.append(element('span','usd-code-file-name',label)); return button;
    }
    function appendFile(source,name,depth) {
      const key = sourceKey(source), button = row(name,key,depth,'div'); button.dataset.sourceKey = key;
      button.setAttribute('aria-selected',String(key === selected)); button.title = source.browserPath;
      const disclosure=element('span','usd-code-file-disclosure');disclosure.setAttribute('aria-hidden','true');
      button.prepend(disclosure,source.kind === 'layer' || source.language === 'usda' ? viewerIcon('layers') : codeIcon('code'));
      button.setAttribute('aria-label',name);
      button.onclick = ()=>choose(key);
      button.onkeydown = event => {
        if (event.target === button && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault(); choose(key);
        }
      };
      const state = sourceState(source), control = sourceControl(source,name);
      if (state) button.setAttribute('aria-description',state);
      if (control) button.append(control);
      if (control?.tagName === 'BUTTON') {
        control.tabIndex = -1;
        button.title += '\nDouble-click or drag into the viewport to open';
        button.ondblclick = () => openTreeRoot(source);
        button.draggable = true;
        button.ondragstart = event => {
          draggedKey = key;
          event.dataTransfer.effectAllowed = 'copy';
          event.dataTransfer.setData(rootDragType, key);
        };
        button.ondragend = () => { draggedKey = undefined; };
      }
      fragment.append(button);
    }
    function append(node,depth) {
      for (const [name,child] of [...node.dirs].sort(([a],[b])=>a.localeCompare(b))) {
        if (!child.matches) continue;
        let branch = child, label = name;
        while (!branch.files.length && branch.dirs.size === 1) { const [next,nested] = [...branch.dirs][0]; label += '/' + next; branch = nested; }
        if (!filtered && branch.dirs.size === 0 && branch.files.length === 1) {
          const {source,name} = branch.files[0];
          appendFile(source,label + '/' + name,depth);
          continue;
        }
        const key = branch.path, expanded = !!query || !collapsed.has(key), button = row(label,'folder:' + key,depth);
        button.dataset.folder = key; button.setAttribute('aria-expanded',String(expanded)); button.prepend(viewerIcon(expanded?'expand_more':'chevron_right'),viewerIcon('folder_open'));
        button.onclick = ()=>{ if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key); rebuildTree(); saveFiles(); };
        fragment.append(button); if (expanded) append(branch,depth + 1);
      }
      for (const {source,name,matches} of node.files.sort((a,b)=>a.name.localeCompare(b.name))) {
        if (matches) appendFile(source,name,depth);
      }
    }
    append(model,1); tree.replaceChildren(fragment); tree.scrollTop = top;
    const buttons = [...tree.children], active = buttons.find(row=>row.dataset.itemKey === focused) || buttons.find(row=>row.dataset.sourceKey === selected) || buttons[0];
    if (active) {
      setFileTabStop(active,true);
      if (focused) {
        const target = previousFocus.matches('.usd-file-root-action') && active.querySelector('.usd-file-root-action');
        (target || active).focus({preventScroll:true});
      }
    }
  }
  function rememberSource(){
    if (shownKey && shownKey === selected && !view.hidden) readingPositions.set(shownKey,{top:view.scrollTop,left:view.scrollLeft});
    if(shownKey===selected&&historyIndex>=0&&sourceHistory[historyIndex]?.key===selected)Object.assign(sourceHistory[historyIndex],{top:view.scrollTop,left:view.scrollLeft});
  }
  async function chooseSource(key,{record=true,target,position}={}){
    const source=sources.find(candidate=>sourceKey(candidate)===key);if(!source)return false;
    if(record)followRevision++;
    rememberSource();
    if(record){
      if(historyIndex<0&&selected){sourceHistory=[{key:selected,top:view.scrollTop,left:view.scrollLeft}];historyIndex=0;}
      sourceHistory.splice(historyIndex+1);sourceHistory.push({key,target});historyIndex=sourceHistory.length-1;
      if(sourceHistory.length>100){sourceHistory.shift();historyIndex--;}
    }
    selected=key;persist(source);updateSelection();refreshTools();
    const bound=binding,reading=render(),request=token;await reading;if(request!==token||bound!==binding||shownKey!==key||disposed)return false;
    if(position){view.scrollTop=position.top||0;view.scrollLeft=position.left||0;}
    else if(target)revealDefinition(target);
    return true;
  }
  function choose(key){if(root.hasAttribute('data-loading-files'))return false;if(!sources.some(source=>sourceKey(source)===key))return false;void chooseSource(key);return true;}
  async function replaySource(direction){
    const at=historyIndex+direction;if(at<0||at>=sourceHistory.length)return;
    rememberSource();historyIndex=at;const entry=sourceHistory[at];await chooseSource(entry.key,{record:false,position:entry});
  }
  back.onclick=()=>void replaySource(-1);forward.onclick=()=>void replaySource(1);
  function canFollow(path,defined,availability){
    if(defined.has(path))return true;
    const owner=path.split('.')[0];if(availability.has(owner))return availability.get(owner);
    let prim,valid=false;
    try{prim=binding?.stage?.GetPrimAtPath(owner);valid=!!prim?.IsValid();}catch{}finally{prim?.delete?.();}
    availability.set(owner,valid);return valid;
  }
  function revealDefinition(path){
    if(sourceAnalysis&&rawSource){rawSource=false;drawSource();}
    code.querySelectorAll('[data-target]').forEach(node=>delete node.dataset.target);
    const targets=[...code.querySelectorAll('[data-usd-path]')],target=targets.find(node=>node.dataset.usdPath===path)||targets.find(node=>node.dataset.usdPath===path.split('.')[0])
      || (sources.find(source=>sourceKey(source)===selected)?.kind==='example' ? [...code.querySelectorAll('[data-reference]')].find(node=>node.dataset.reference===path||node.dataset.reference===path.split('.')[0]) : null);
    if(!target)return false;
    target.dataset.target='true';const rect=target.getBoundingClientRect(),viewport=view.getBoundingClientRect();
    view.scrollTop+=rect.top-viewport.top-view.clientHeight*.3;
    if(rect.left<viewport.left||rect.right>viewport.right)view.scrollLeft+=rect.left-viewport.left-16;
    return true;
  }
  // Resolve composition identities through USD: a referenced /World/Robot can
  // be declared as /Robot in its own layer, not under the composed stage path.
  async function followSelected() {
    const bound=binding, request=++followRevision, path=selectionPath;
    const current=()=>!disposed&&bound===binding&&request===followRevision&&followSelection&&visible()&&!sourceEditing;
    if(!path||!bound?.stage||!current())return;
    try {
      if(sources.find(source=>sourceKey(source)===selected)?.kind==='example'&&revealDefinition(path))return;
      const read=stage=>{
        const dot=path.indexOf('.'),prim=stage.GetPrimAtPath(dot<0?path:path.slice(0,dot));let property;
        try{
          if(!prim?.IsValid())return [];
          if(dot>=0){property=prim.GetAttribute(path.slice(dot+1));if(!property?.IsValid()){property?.delete?.();property=prim.GetRelationship(path.slice(dot+1));}}
          return (property?.IsValid()?property.GetPropertyStackWithLayerOffsets?.(bound.handle?.getTime?.()||0):prim.GetPrimStack?.())||[];
        }finally{property?.delete?.();prim?.delete?.();}
      };
      const stack=await (bound.handle?.readStage?bound.handle.readStage(read):read(bound.stage));
      if(!current())return;
      if(dirty){dirty=false;cache.clear();rebuildSources();}
      const opinions=path.includes('.')?stack:[...stack.filter(spec=>/Def$|^def$/.test(spec.specifier||'')),...stack.filter(spec=>!/Def$|^def$/.test(spec.specifier||''))];
      for(const spec of opinions){
        if(!current())return;
        const source=sources.find(candidate=>candidate.kind==='layer'&&candidate.identifier===spec.layer?.identifier);
        if(!source)continue;
        const key=sourceKey(source),target=spec.path.replace(/\{[^}]*\}/g,'/').replace(/\/+/g,'/');
        if(selected!==key||shownKey!==key)await chooseSource(key,{record:false});
        if(!current())return;
        if(revealDefinition(target))return;
      }
    }catch(error){if(current())status.textContent=error.message;}
  }
  function follow(path){selectionPath=path||'';void followSelected();}
  async function followReference(link,source){
    const bound=binding;
    if(link.kind==='prim'&&!link.asset){
      if(!revealDefinition(link.target)){
        // Referenced definitions may live in another layer. Inspect them through
        // the composed USD stage without guessing which opinion is strongest.
        const followed=bound?.navigate?.(link.target);
        if(!followed)status.textContent=`Unavailable target: ${link.target}`;
      }else bound?.navigate?.(link.target);
      return;
    }
    const resolveUrl=path=>bound?.handle?.driver?.resolveAssetUrl?.(path),path=link.asset||link.target;
    let next=referencedSource(path,source,sources,resolveUrl);
    if(!next&&link.kind==='asset'){
      const paths=referencePaths(path,source,resolveUrl),resolved=paths.find(value=>/^https?:\/\//i.test(value))||paths[0];
      if(resolved&&bound?.getFiles?.resolve){bound.getFiles.resolve(resolved);rebuildSources();next=referencedSource(path,source,sources,resolveUrl);}
    }
    if(!next){status.textContent=`Unavailable source: ${path}`;return;}
    await chooseSource(sourceKey(next),{target:link.kind==='prim'?link.target:undefined});
  }
  function setFileTabStop(row,active) {
    row.tabIndex = active ? 0 : -1;
    const action = row.querySelector('.usd-file-root-action');
    if (action) action.tabIndex = row.tabIndex;
  }
  tree.addEventListener('focusin',event=>{
    const focused = event.target.closest('[role=treeitem]');
    const previous = tree.querySelector('[role=treeitem][tabindex="0"]');
    if (focused && focused !== previous) {
      if (previous) setFileTabStop(previous,false);
      setFileTabStop(focused,true);
    }
  });
  tree.onkeydown = event => {
    const rows = [...tree.children], index = rows.indexOf(event.target); if (index < 0) return;
    let next;
    if (event.key === 'ArrowDown') next = rows[Math.min(rows.length-1,index+1)];
    if (event.key === 'ArrowUp') next = rows[Math.max(0,index-1)];
    if (event.key === 'Home') next = rows[0]; if (event.key === 'End') next = rows.at(-1);
    if (['ArrowLeft','ArrowRight'].includes(event.key)) {
      const row = rows[index], expanded = row.getAttribute('aria-expanded');
      if (expanded !== null && (event.key === 'ArrowLeft' ? expanded === 'true' : expanded === 'false')) { row.click(); next = tree.querySelector(`[data-item-key=${CSS.escape(row.dataset.itemKey)}]`); }
      else if (event.key === 'ArrowRight' && expanded === 'true') next = rows[index+1];
      else if (event.key === 'ArrowLeft') next = rows.slice(0,index).reverse().find(parent=>Number(parent.getAttribute('aria-level')) < Number(row.getAttribute('aria-level')));
    }
    if (next) { event.preventDefault(); event.stopPropagation(); next.focus(); }
  };
  function filterFiles() { rebuildTree(); tree.scrollTop = 0; saveFiles(); }
  filter.oninput = filterFiles;
  tree.onscroll = ()=>{ clearTimeout(scrollTimer); scrollTimer = setTimeout(saveFiles,120); };
  picker.onchange = ()=>choose(picker.value);

  function clearPreview() { if (imageUrl) URL.revokeObjectURL(imageUrl); imageUrl = ''; shownValue = undefined; preview.replaceChildren(); }
  async function readValue(source, signal) {
    const ext = extension(source.path);
    const textual = source.kind !== 'file' || source.language === 'usda' || /^(?:js|mjs|cjs|ts|json|xml|mtlx|mdl|txt|md|svg|glsl|wgsl|yaml|yml|obj|csv)$/.test(ext);
    if (!textual) {
      if (ext === 'dds' || ext === 'tga') return {kind:'texture',extension:ext,blob:await source.read(signal)};
      if (/^(?:png|jpe?g|gif|webp|avif|bmp)$/.test(ext)) return {kind:'image', blob:await source.read(signal)};
      return {kind:'binary', size:source.size, extension:ext};
    }
    const data = await source.read(signal);
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer,data.byteOffset,data.byteLength)
      : data instanceof Blob && data.size > LARGE_SOURCE ? new Uint8Array(await data.arrayBuffer()) : null;
    if (bytes?.length > LARGE_SOURCE) return {kind:'text',bytes};
    return {kind:'text', text:bytes ? new TextDecoder().decode(bytes) : typeof data === 'string' ? data : await data.text()};
  }
  function clearDisplay() {
    releaseSourceReader(); closeArray(); clearPreview(); code.replaceChildren();
    text = shownKey = ''; sourceEditing = false;
    sourceInput.hidden = preview.hidden = view.hidden = copy.disabled = true;
    empty.hidden = false; status.textContent = ''; filename.textContent = filename.title = '';
  }
  async function render() {
    clearTimeout(timer); timer = undefined; firstNotice = 0;
    if (disposed || root.inert || root.hasAttribute('data-loading-files')) return;
    const current = ++token, bound = binding;
    readAbort?.abort(); readAbort = new AbortController();
    const {signal} = readAbort;
    const currentRead = () => !signal.aborted && (!bound?.isCurrent || bound.isCurrent());
    root.setAttribute('aria-busy','true');
    let nextReader, nextImageUrl;
    try {
      if (dirty) {
        dirty = false; cache.clear();
        if (bound?.handle && bound?.usd) {
          const revision = ++layerRead;
          try {
            const layers = await readStageLayers(bound.handle, bound.usd);
            if (disposed || bound !== binding || revision !== layerRead) return;
            visibleSessionLayers = new Set(layers.filter(layer=>layer.role==='session').map(layer=>layer.identifier));
          } catch (error) {
            if (disposed || bound !== binding || revision !== layerRead) return;
            status.textContent = error.message;
          }
        }
        rebuildSources();
      }
      if (!currentRead()) return;
      const key = selected, source = sources.find(candidate=>sourceKey(candidate) === key);
      if (!source) { clearDisplay(); return; }
      const switched = key !== shownKey;
      body.inert = switched;
      const value = cache.get(key) ?? await readValue(source,signal);
      if (!currentRead()) return;
      let content = value.text ?? '', analysis, page, image;
      const large = value.kind === 'text' && (value.bytes || content.length > LARGE_SOURCE);
      if (!large) cache.set(key,value);
      status.textContent = '';
      if (!switched && (value.kind === 'text' ? !value.bytes && text === content : shownValue === value)) return;
      if (large) {
        nextReader = createSourceReader();
        signal.addEventListener('abort',nextReader.dispose,{once:true});
        analysis = await nextReader.request('analyze',value.bytes ? {bytes:value.bytes,language:source.language} : {source:content,language:source.language},value.bytes ? [value.bytes.buffer] : []);
        if (value.bytes) content = analysis.text;
        if (analysis.rawOnly || rawSource) page = await nextReader.request('page',{start:0});
      } else if (value.kind === 'texture') {
        const {texturePreview} = await import('./viewer-texture-preview.js');
        image = await texturePreview(value.blob,value.extension);
        image.setAttribute('role','img'); image.setAttribute('aria-label',source.label);
      } else if (value.kind === 'image') {
        image = element('img'); image.alt = source.label;
        image.src = nextImageUrl = URL.createObjectURL(value.blob);
        await image.decode();
      }
      if (!currentRead()) return;
      // Keep the displayed document and its resources alive until the replacement is ready.
      if (switched || (sourceReader && arrayEditor)) closeArray();
      if (switched) sourceEditing = false;
      releaseSourceReader(); clearPreview();
      if (nextReader) signal.removeEventListener('abort',nextReader.dispose);
      sourceReader = nextReader; nextReader = undefined;
      sourceAnalysis = analysis; sourcePageState = page;
      text = content; shownKey = key; shownValue = value; root.dataset.revision = String(++revision);
      filename.textContent = source.label; filename.title = source.browserPath;
      view.setAttribute('aria-label',source.label); view.dataset.language = source.language;
      empty.hidden = true; view.hidden = value.kind !== 'text'; preview.hidden = !view.hidden;
      sourceInput.hidden = !sourceEditing;
      if (value.kind === 'text') drawSource();
      else if (image) { imageUrl = nextImageUrl; nextImageUrl = undefined; preview.append(image); }
      else {
        const info = element('dl','usd-code-file-info');
        for (const [label,data] of [['File',basename(source.path)],['Format',value.extension.toUpperCase()],['Size',Number.isFinite(value.size)?`${value.size.toLocaleString()} bytes`:null]]) if (data) info.append(element('dt','',label),element('dd','',data));
        preview.append(info);
      }
      if (switched) {
        const position = readingPositions.get(key);
        view.scrollTop = position?.top || 0;
        view.scrollLeft = position?.left || 0;
      }
    } catch (error) {
      if (currentRead()) status.textContent = error.message || String(error);
    } finally {
      if (nextReader) { signal.removeEventListener('abort',nextReader.dispose); nextReader.dispose(); }
      if (nextImageUrl) URL.revokeObjectURL(nextImageUrl);
      if (current === token) {
        root.removeAttribute('aria-busy'); body.inert = selected !== shownKey; refreshTools();
      }
    }
  }
  function schedule() {
    if (disposed || !visible()) return;
    const now = performance.now(); firstNotice ||= now;
    clearTimeout(timer); timer = setTimeout(()=>void render(),now-firstNotice > 1000 ? 0 : 150);
  }
  function invalidate() { dirty = true; schedule(); }
  function unbind() {
    draggedKey = undefined;
    followRevision++;selectionPath='';editOwner?.dispose();editOwner=null;token++; readAbort?.abort(); root.removeAttribute('aria-busy'); clearTimeout(timer); timer = undefined;
    if (listener !== null && binding?.stage) { try { binding.stage.RevokeObjectsChanged(listener); } catch {} }
    listener = null; binding = null;
  }
  copy.onclick = async ()=>{
    const value=text,reader=sourceReader,bound=binding,key=selected;
    if (!value) return;
    const current=()=>!disposed&&bound===binding&&key===selected;
    try { if(reader)await navigator.clipboard.write([new ClipboardItem({'text/plain':reader.request('blob')})]);else await navigator.clipboard.writeText(value); }
    catch (error) {
      if(reader){if(current())status.textContent=error.message||'Could not copy source.';return;}
      const active=document.activeElement,area=element('textarea');area.value=value;area.style.cssText='position:fixed;opacity:0;pointer-events:none';document.body.append(area);area.select();document.execCommand('copy');area.remove();active?.focus({preventScroll:true});
    }
    if(!current())return;
    copy.replaceChildren(codeIcon('check')); announcer.textContent = 'Copied'; clearTimeout(copiedTimer);
    copiedTimer = setTimeout(()=>{ copy.replaceChildren(codeIcon('content_copy')); announcer.textContent = ''; },1200);
  };

  function measureSplit() {
    const styles = root.ownerDocument.defaultView.getComputedStyle(root), token = (name,fallback)=>parseFloat(styles.getPropertyValue(name)) || fallback;
    const width = root.clientWidth, wide = width >= token('--usd-code-sidebar-breakpoint',480);
    root.dataset.sidebar = String(wide); divider.hidden = !wide; browser.hidden = !wide && !root.hasAttribute('data-loading-files');
    const available = width - token('--usd-splitter-size',5), min = token('--usd-code-files-min-width',144), max = Math.max(min,available-token('--usd-code-reader-min-width',240));
    const pixels = Math.max(min,Math.min(max,fileWidth ?? token('--usd-code-files-width',180)));
    root.style.setProperty('--usd-code-current-files-width',`${pixels}px`); layout = {wide,min,max,pixels};
    for (const [name,value] of [['min',min],['max',max],['now',pixels]]) divider.setAttribute('aria-value' + name,String(Math.round(value)));
    if (drag && !wide) finishDrag();
    if(!arraySidebar.hidden)measureArray();
  }
  function finishDrag(event) {
    if (!drag || event && event.pointerId !== drag.id) return;
    const {id} = drag; drag = null; divider.removeAttribute('data-dragging');
    if (divider.hasPointerCapture(id)) divider.releasePointerCapture(id); saveFiles();
  }
  divider.onpointerdown = event=>{ if (event.button !== 0) return; measureSplit(); if (!layout.wide) return; event.preventDefault(); divider.focus(); drag = {id:event.pointerId,x:event.clientX,width:layout.pixels}; divider.setPointerCapture(event.pointerId); divider.dataset.dragging = ''; };
  divider.onpointermove = event=>{ if (event.pointerId !== drag?.id) return; fileWidth = Math.max(layout.min,Math.min(layout.max,drag.width + event.clientX-drag.x)); measureSplit(); };
  for (const event of ['pointerup','pointercancel','lostpointercapture']) divider.addEventListener(event,finishDrag);
  divider.onkeydown = event=>{
    measureSplit(); if (!layout.wide || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation(); fileWidth = event.key === 'Home' ? layout.min : event.key === 'End' ? layout.max : Math.max(layout.min,Math.min(layout.max,layout.pixels+(event.key === 'ArrowLeft' ? -1 : 1)*(event.shiftKey?40:10))); measureSplit(); saveFiles();
  };
  function measureArray(){
    const styles=root.ownerDocument.defaultView.getComputedStyle(root),token=(name,fallback)=>parseFloat(styles.getPropertyValue(name))||fallback;
    const available=Math.max(0,body.clientWidth-token('--usd-splitter-size',5)), min=Math.min(token('--usd-code-array-min-width',240),available*.65),max=Math.max(min,available-Math.min(token('--usd-code-source-min-width',200),available*.35));
    const pixels=Math.max(min,Math.min(max,arrayWidth??token('--usd-code-array-width',340)));
    body.style.setProperty('--usd-code-current-array-width',`${pixels}px`);arrayLayoutState={min,max,pixels};
    for(const [name,value] of [['min',min],['max',max],['now',pixels]])arrayDivider.setAttribute('aria-value'+name,String(Math.round(value)));
  }
  function finishArrayDrag(event){
    if(!arrayDrag||event&&event.pointerId!==arrayDrag.id)return;
    const {id}=arrayDrag;arrayDrag=null;arrayDivider.removeAttribute('data-dragging');
    if(arrayDivider.hasPointerCapture(id))arrayDivider.releasePointerCapture(id);saveFiles();
  }
  arrayDivider.onpointerdown=event=>{if(event.button!==0)return;measureArray();event.preventDefault();arrayDivider.focus();arrayDrag={id:event.pointerId,x:event.clientX,width:arrayLayoutState.pixels};arrayDivider.setPointerCapture(event.pointerId);arrayDivider.dataset.dragging='';};
  arrayDivider.onpointermove=event=>{if(event.pointerId!==arrayDrag?.id)return;arrayWidth=Math.max(arrayLayoutState.min,Math.min(arrayLayoutState.max,arrayDrag.width+arrayDrag.x-event.clientX));measureArray();};
  for(const event of ['pointerup','pointercancel','lostpointercapture'])arrayDivider.addEventListener(event,finishArrayDrag);
  arrayDivider.onkeydown=event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;measureArray();event.preventDefault();event.stopPropagation();
    const {min,max,pixels}=arrayLayoutState;arrayWidth=event.key==='Home'?min:event.key==='End'?max:Math.max(min,Math.min(max,pixels+(event.key==='ArrowLeft'?1:-1)*(event.shiftKey?40:10)));measureArray();saveFiles();
  };
  let wasVisible = false;
  function refreshVisibility() {
    const now = visible(); if (now && !wasVisible) { dirty = true; void render().then(()=>followSelected()); } wasVisible = now;
  }
  const resize = new ResizeObserver(()=>{
    if (resizeFrame) return; resizeWindow = root.ownerDocument.defaultView;
    resizeFrame = resizeWindow.requestAnimationFrame(()=>{ resizeFrame = 0; measureSplit(); refreshVisibility(); });
  }); resize.observe(root);
  measureSplit(); rebuildSources(); empty.hidden = !!sources.length; view.hidden = !sources.length; preview.hidden = true;
  return {
    showLoadingFiles(inventory) {
      // Keep the old document and tree painted during a stage replacement.
      if (binding || root.dataset.stageRetired !== undefined) return;
      sources = inventory.rows().map(({path, root: isRoot, referenced}) => ({
        kind:'file', path, browserPath:path, label:basename(path), language:language(path),
        role:isRoot ? 'root' : 'file', referenced, canOpenAsRoot:canOpenStageSource(path),
      }));
      root.dataset.loadingFiles = '';
      browser.hidden = false;
      rebuildTree();
    },
    finishReplacement() { if (root.inert) this.show(null); },
    show(next, retain = false) {
      if (disposed) return;
      if (!root.inert && !root.hasAttribute('data-loading-files')) saveFiles();
      delete root.dataset.loadingFiles;
      browser.hidden = !layout.wide;
      unbind();
      if (!next && retain && (sources.length || root.inert)) {
        root.inert = true;
        root.dataset.stageRetired = '';
        // The rows and document stay painted after releasing their stage listener.
        closeArray();
        return;
      }
      root.inert = false;
      delete root.dataset.stageRetired;
      readingPositions.clear(); sourceHistory=[];historyIndex=-1;selected = ''; binding = next && (next.stage || next.example) ? next : null; visibleSessionLayers.clear();
      if(binding?.stage&&binding?.edit)editOwner=createArrayEdits({usd:binding.usd,stage:binding.stage,edit:binding.edit,isCurrent:()=>!disposed&&binding===next&&(!binding.isCurrent||binding.isCurrent())});
      if (binding?.stage) {
        try { listener = binding.stage.RegisterObjectsChanged(()=>invalidate()); }
        catch (error) { listener = null; console.warn('Files pane could not observe stage changes',error); }
      }
      shownKey = ''; body.inert = true; cache.clear(); dirty = false;
      if (!binding || !visible()) clearDisplay();
      rebuildSources();
      const key = treeScrollKey(sources.find(source => source.role === 'root'));
      tree.scrollTop = scrolls[key] ?? scrolls[contextKey()] ?? 0;
      dirty = true; refreshTools();wasVisible=visible();if (wasVisible) void render();
    },
    invalidate,refreshVisibility,follow,
    get sources() { return sources.map(({kind,role,label,language,path,canOpenAsRoot})=>({key:sourceKey({kind,path}),kind,role,identifier:path,label,language,path,canOpenAsRoot})); },
    get selected() { return selected; }, get text() { return text; }, get byteLength() { return sourceAnalysis?.originalLength ?? new TextEncoder().encode(text).length; }, select:choose,
    dispose() {
      if (disposed) return;
      viewport?.removeEventListener('drop', dropRoot);
      saveFiles();saveDrafts();draftWindow.removeEventListener('pagehide',saveDrafts);unbind(); clearDisplay(); arrayInput.dispose(); drafts.clear();draftHistory.clear();disposed = true; clearTimeout(copiedTimer); clearTimeout(scrollTimer); resize.disconnect();
      if (resizeFrame) resizeWindow.cancelAnimationFrame(resizeFrame); finishDrag(); finishArrayDrag(); clearPreview(); cache.clear(); sources = []; text = ''; root.remove();
    },
  };
}
