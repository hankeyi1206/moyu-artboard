(() => {
  'use strict';
  let W = 1200, H = 900;
  const HISTORY_LIMIT = 8, GRID = 10;
  const $ = (id) => document.getElementById(id);
  const els = {
    artboard: $('artboard'), viewport: $('viewport'), overlay: $('overlayCanvas'), onion: $('onionCanvas'),
    project: $('projectName'), saveState: $('saveState'), undo: $('undoBtn'), redo: $('redoBtn'),
    zoomReadout: $('zoomReadout'), floatZoom: $('floatZoom'), toolStatus: $('toolStatus'),
    cursor: $('cursorPosition'), hint: $('viewportHint'), symmetryGuide: $('symmetryGuide'),
    colorPicker: $('colorPicker'), colorWell: $('colorWell'), hex: $('hexInput'), palette: $('palette'),
    size: $('sizeSlider'), sizeValue: $('sizeValue'), opacity: $('opacitySlider'), opacityValue: $('opacityValue'),
    brushPreview: $('brushPreview'), brushPreviewLabel: $('brushPreviewLabel'), presets: $('brushPresets'),
    layerList: $('layerList'), layerCount: $('layerCount'), layerOpacity: $('layerOpacitySlider'), layerOpacityValue: $('layerOpacityValue'),
    timeline: $('timeline'), frames: $('framesList'), play: $('playBtn'), onionBtn: $('onionBtn'), dialog: $('helpDialog'), dimensions: $('dimensionLabel'),
    inspector: $('inspector'), liquifyCursor: $('liquifyCursor'),
  };
  const state = {
    tool: 'brush', color: '#236d60', size: 18, opacity: .85, brushPreset: 'soft', pixelMode: false, paletteTheme: 'island',
    stabilization: 25, pressureSensitivity: 50,
    liquifyRadius: 64, liquifyStrength: 35, liquifyCursorPoint: null,
    symmetry: false, shapeStyle: 'stroke', fillTolerance: 30, sampleAllLayers: false,
    zoom: 1, panX: 0, panY: 0, baseW: 700, baseH: 525,
    layers: [], groups: [], activeId: null, editingMask: false, maskPaintValue: 0, selectedRect: null, selectionPoints: null, selectionTransform: null, textGesture: null, pendingTextPoint: null, editingTextId: null, polygonPoints: null, drawing: null, panDrag: null, pointers: new Map(),
    gesture: null, spaceDown: false, dirty: false, revision: 0, saveRequested: false, saveTimer: null, db: null, savePromise: null,
    undoActions: [], redoActions: [],
    frames: [], frameIndex: 0, animLayerId: null, playing: false, playTimer: null, frameBusy: false,
    onionEnabled: false,
  };
  let nextLayerId = 1, nextGroupId = 1;
  const paletteThemes = {
    island: ['#236d60','#1d3f3a','#71917d','#a8b999','#d6a679','#e28c71','#d96e62','#f0c96c','#f5e6c8','#d5e5df','#8eb2c7','#647fa0','#404d5c','#d8cbd0','#9b786d','#f8f8f2'],
    sakura: ['#583f53','#8c647d','#bd8597','#e1a5ad','#f2c4c1','#f8ded4','#f8eee1','#d9c7dd','#b3b7cf','#879eb7','#6c829d','#41556f','#f3b68e','#d88978','#a95d68','#fff8f2'],
    sunset: ['#512f48','#79435c','#a95861','#d57768','#eb9b70','#f2bd78','#f7d99c','#fff0c6','#778090','#4e6678','#527d83','#6d9b8d','#a2b894','#d0c99e','#e7b6a0','#fff9ef'],
    garden: ['#244b3e','#397357','#5b9270','#84aa78','#adc17f','#d3d39a','#e8dfad','#f3edcf','#976c52','#b3835a','#d29b70','#e5c092','#d88d7d','#b96865','#728b9a','#f7f6e9'],
    night: ['#101b2d','#1b2e4b','#304a6b','#406887','#4b8d9a','#57b2a3','#82d5b2','#e4e28c','#ffd479','#ffab76','#ef7d85','#c56da7','#8d76c7','#697cde','#a4b3d1','#eff5ff'],
    cream: ['#463b35','#6e5548','#94745d','#b28c6a','#d0ac7e','#e6c995','#f1dfb5','#fbf3dd','#8b8c68','#a8aa83','#c2c6a1','#718c84','#91aaa0','#bb8f82','#d2aaa0','#fffaf0'],
  };
  let palettes = Object.fromEntries(Object.entries(paletteThemes).map(([key, colors]) => [key, [...colors]]));
  let paletteColors = palettes[state.paletteTheme];
  const BLEND_MODES = ['source-over','multiply','screen','overlay','darken','lighten','color-dodge','color-burn','hard-light','soft-light','difference','exclusion'];
  const TEXT_FONTS = { sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif', serif: '"Noto Serif CJK SC", "Songti SC", "SimSun", serif', rounded: '"Arial Rounded MT Bold", "PingFang SC", sans-serif', mono: 'ui-monospace, SFMono-Regular, Menlo, monospace' };
  const PSD_BLEND_TO_APP = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color dodge': 'color-dodge', 'color burn': 'color-burn', 'hard light': 'hard-light', 'soft light': 'soft-light', difference: 'difference', exclusion: 'exclusion' };
  const defaultAdjustments = () => ({ brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0 });
  function normalizeAdjustments(value = {}) {
    value = value && typeof value === 'object' ? value : {};
    const get = (key, fallback) => Number.isFinite(Number(value[key])) ? Number(value[key]) : fallback;
    return {
      brightness: Math.max(50, Math.min(150, get('brightness', 100))),
      contrast: Math.max(50, Math.min(150, get('contrast', 100))),
      saturation: Math.max(0, Math.min(200, get('saturation', 100))),
      hue: Math.max(-180, Math.min(180, get('hue', 0))),
      blur: Math.max(0, Math.min(8, get('blur', 0))),
    };
  }
  function layerFilter(adjustments = {}, blurScale = 1) {
    const a = normalizeAdjustments(adjustments);
    return `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%) hue-rotate(${a.hue}deg) blur(${a.blur * blurScale}px)`;
  }

  function normalizeTextData(value = {}) {
    const fontSize = Math.max(8, Math.min(512, Number(value.fontSize) || 64));
    return {
      text: String(value.text || '').slice(0, 2000), font: Object.prototype.hasOwnProperty.call(TEXT_FONTS, value.font) ? value.font : 'sans',
      fontSize, weight: ['400', '600', '700'].includes(String(value.weight)) ? String(value.weight) : '400',
      color: /^#[0-9a-f]{6}$/i.test(value.color || '') ? value.color.toLowerCase() : '#26332f',
      align: ['left', 'center', 'right'].includes(value.align) ? value.align : 'left',
      x: Number.isFinite(Number(value.x)) ? Number(value.x) : 0, y: Number.isFinite(Number(value.y)) ? Number(value.y) : 0,
      scaleX: Math.max(.1, Math.min(8, Number(value.scaleX) || 1)), scaleY: Math.max(.1, Math.min(8, Number(value.scaleY) || 1)),
      rotation: Number.isFinite(Number(value.rotation)) ? Number(value.rotation) : 0,
      maxWidth: Math.max(120, Math.min(4096, Number(value.maxWidth) || 720)),
    };
  }
  function textLayout(data) {
    const ctx = document.createElement('canvas').getContext('2d');
    const size = Math.max(8, Math.min(512, Number(data.fontSize) || 64));
    ctx.font = `${data.weight || '400'} ${size}px ${TEXT_FONTS[data.font] || TEXT_FONTS.sans}`;
    const limit = Math.max(120, Math.min(W - 24, Number(data.maxWidth) || Math.min(720, W * .78)));
    const lines = [];
    String(data.text || '').split('\n').forEach(paragraph => {
      if (!paragraph) { lines.push(''); return; }
      let line = '';
      for (const character of paragraph) {
        const candidate = line + character;
        if (line && ctx.measureText(candidate).width > limit) { lines.push(line); line = character; }
        else line = candidate;
      }
      lines.push(line);
    });
    const width = Math.max(24, ...lines.map(line => ctx.measureText(line).width)) + 8;
    const lineHeight = size * 1.22;
    return { ctx, lines, width, height: Math.max(lineHeight, lines.length * lineHeight), lineHeight };
  }
  function renderTextLayer(layer) {
    if (!layer?.textData) return;
    const data = normalizeTextData(layer.textData), layout = textLayout(data), ctx = layer.ctx;
    layer.textData = data; ctx.clearRect(0, 0, W, H); ctx.save();
    const displayWidth = layout.width * data.scaleX, displayHeight = layout.height * data.scaleY;
    const cx = data.x + displayWidth / 2, cy = data.y + displayHeight / 2;
    ctx.translate(cx, cy); ctx.rotate(data.rotation * Math.PI / 180); ctx.scale(data.scaleX, data.scaleY);
    ctx.font = `${data.weight} ${data.fontSize}px ${TEXT_FONTS[data.font] || TEXT_FONTS.sans}`;
    ctx.fillStyle = data.color; ctx.textBaseline = 'top'; ctx.textAlign = data.align;
    const anchorX = data.align === 'left' ? -layout.width / 2 : data.align === 'right' ? layout.width / 2 : 0;
    layout.lines.forEach((line, index) => ctx.fillText(line, anchorX, -layout.height / 2 + index * layout.lineHeight, layout.width));
    ctx.restore();
  }
  function textGeometry(data) {
    const layout = textLayout(data), width = layout.width * data.scaleX, height = layout.height * data.scaleY;
    return { layout, width, height, cx: data.x + width / 2, cy: data.y + height / 2 };
  }
  function textLocalPoint(data, point) {
    const geometry = textGeometry(data), dx = point.x - geometry.cx, dy = point.y - geometry.cy, angle = -data.rotation * Math.PI / 180;
    return { x: dx * Math.cos(angle) - dy * Math.sin(angle), y: dx * Math.sin(angle) + dy * Math.cos(angle), ...geometry };
  }
  function textHandlesAt(layer, point) {
    const data = layer?.textData; if (!data) return null;
    const local = textLocalPoint(data, point), tolerance = 16 / Math.max(.05, els.artboard.getBoundingClientRect().width / W);
    const hw = local.width / 2, hh = local.height / 2;
    const handles = [
      ['scale', -hw, -hh], ['scale', hw, -hh], ['scale', hw, hh], ['scale', -hw, hh], ['rotate', 0, -hh - 24],
    ];
    const match = handles.find(([mode, x, y]) => Math.hypot(local.x - x, local.y - y) <= tolerance);
    if (match) return match[0];
    return Math.abs(local.x) <= hw && Math.abs(local.y) <= hh ? 'move' : null;
  }
  function hitTextLayer(point) {
    for (let index = state.layers.length - 1; index >= 0; index--) {
      const layer = state.layers[index];
      if (!layer.textData || !isLayerVisible(layer)) continue;
      if (textHandlesAt(layer, point)) return layer;
    }
    return null;
  }
  function drawTextSelectionOverlay(layer = activeLayer()) {
    clearOverlay(); if (state.tool !== 'text' || !layer?.textData) return;
    const data = layer.textData, geometry = textGeometry(data), ctx = els.overlay.getContext('2d');
    const hw = geometry.width / 2, hh = geometry.height / 2, handle = 9 / Math.max(.05, els.artboard.getBoundingClientRect().width / W);
    ctx.save(); ctx.translate(geometry.cx, geometry.cy); ctx.rotate(data.rotation * Math.PI / 180);
    ctx.strokeStyle = '#347d68'; ctx.fillStyle = 'rgba(62,125,103,.035)'; ctx.lineWidth = Math.max(1, handle / 6); ctx.setLineDash([7 / (handle / 9), 4 / (handle / 9)]);
    ctx.fillRect(-hw, -hh, geometry.width, geometry.height); ctx.strokeRect(-hw, -hh, geometry.width, geometry.height); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(0, -hh); ctx.lineTo(0, -hh - 24); ctx.stroke();
    [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].forEach(([x,y]) => { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#236d60'; ctx.fillRect(x-handle/2,y-handle/2,handle,handle); ctx.strokeRect(x-handle/2,y-handle/2,handle,handle); });
    ctx.beginPath(); ctx.arc(0, -hh - 24, handle * .65, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#236d60'; ctx.stroke(); ctx.restore();
  }
  function updateTextPanel() {
    const layer = activeLayer(), data = layer?.textData, panel = $('textPanel');
    if (!panel) return;
    panel.hidden = !data; if (!data) return;
    $('textLayerStatus').textContent = `${layer.name} · ${Math.round(data.rotation)}°`;
    $('textFont').value = data.font; $('textSize').value = String(data.fontSize); $('textWeight').value = data.weight;
    $('textColor').value = data.color; $('textAlign').value = data.align;
  }
  function openTextDialog(layer = null, point = null) {
    state.pendingTextPoint = point ? { ...point } : null; state.editingTextId = layer?.id || null;
    $('textDialogTitle').textContent = layer ? '编辑文字图层' : '添加文字图层';
    $('textContent').value = layer?.textData?.text || '';
    $('textDialog').showModal(); requestAnimationFrame(() => $('textContent').focus());
  }
  function createTextLayer(point, text) {
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 1)) { toastStatus('当前画布内存保护上限已满，无法添加文字图层'); return null; }
    const activeBefore = state.activeId, layer = makeLayer(`文字 ${state.layers.filter(item => item.textData).length + 1}`);
    layer.textData = normalizeTextData({ text, x: Math.max(0, Math.min(W - 40, point.x)), y: Math.max(0, Math.min(H - 40, point.y)), color: state.color, maxWidth: Math.min(720, W * .78) });
    layer.groupId = activeLayer()?.groupId || null;
    if (layer.groupId) { const indices = state.layers.map((item, index) => item.groupId === layer.groupId ? index : -1).filter(index => index >= 0); state.layers.splice(indices.length ? indices[indices.length - 1] + 1 : state.layers.length, 0, layer); }
    else state.layers.push(layer);
    state.activeId = layer.id; state.editingMask = false; renderTextLayer(layer);
    const index = state.layers.indexOf(layer); pushStructuralAction({ type: 'text-create', layer, index, activeBefore });
    renderLayers(); renderLayerList(); updateTextPanel(); setTool('text'); drawTextSelectionOverlay(layer); scheduleSave();
    return layer;
  }
  function applyTextDialog() {
    const text = $('textContent').value;
    if (!text.trim()) { toastStatus('请先输入文字内容'); $('textContent').focus(); return; }
    const point = state.pendingTextPoint, editingId = state.editingTextId;
    $('textDialog').close(); state.pendingTextPoint = null; state.editingTextId = null;
    if (!editingId) { createTextLayer(point || { x: W / 2, y: H / 2 }, text); return; }
    const layer = findLayer(editingId); if (!layer?.textData) return;
    const before = { ...layer.textData }, after = normalizeTextData({ ...layer.textData, text });
    if (before.text === after.text) return;
    layer.textData = after; renderTextLayer(layer); pushStructuralAction({ type: 'text-data', layerId: layer.id, before, after: { ...after } });
    renderLayers(); updateTextPanel(); renderLayerList(); drawTextSelectionOverlay(layer); scheduleSave();
  }
  function updateTextStyle() {
    const layer = activeLayer(); if (!layer?.textData) return;
    const before = { ...layer.textData }, after = normalizeTextData({ ...before, font: $('textFont').value, fontSize: Number($('textSize').value), weight: $('textWeight').value, color: $('textColor').value, align: $('textAlign').value });
    if (Object.keys(after).every(key => after[key] === before[key])) return;
    layer.textData = after; renderTextLayer(layer); pushStructuralAction({ type: 'text-data', layerId: layer.id, before, after: { ...after } });
    renderLayers(); updateTextPanel(); renderLayerList(); drawTextSelectionOverlay(layer); scheduleSave();
  }
  function beginTextGesture(event, point) {
    const layer = hitTextLayer(point);
    if (!layer) { openTextDialog(null, point); return; }
    setActive(layer.id);
    const mode = textHandlesAt(layer, point) || 'move';
    if (event.detail >= 2 && mode === 'move') { openTextDialog(layer); return; }
    const data = { ...layer.textData }, geometry = textGeometry(data), local = textLocalPoint(data, point);
    state.textGesture = { id: event.pointerId, layerId: layer.id, mode, start: point, original: data, center: { x: geometry.cx, y: geometry.cy }, initialAngle: Math.atan2(point.y - geometry.cy, point.x - geometry.cx), initialDistance: Math.max(1, Math.hypot(local.x, local.y)), moved: false };
    drawTextSelectionOverlay(layer);
  }
  function updateTextGesture(point) {
    const gesture = state.textGesture, layer = findLayer(gesture?.layerId); if (!gesture || !layer?.textData) return;
    const original = gesture.original, next = { ...original };
    if (gesture.mode === 'move') {
      const geometry = textGeometry(original);
      next.x = Math.max(0, Math.min(W - geometry.width, original.x + point.x - gesture.start.x));
      next.y = Math.max(0, Math.min(H - geometry.height, original.y + point.y - gesture.start.y));
    } else if (gesture.mode === 'rotate') {
      next.rotation = original.rotation + (Math.atan2(point.y - gesture.center.y, point.x - gesture.center.x) - gesture.initialAngle) * 180 / Math.PI;
    } else {
      const local = textLocalPoint(original, point), ratio = Math.max(.15, Math.min(8, Math.hypot(local.x, local.y) / gesture.initialDistance));
      const layout = textLayout(original); next.scaleX = Math.max(.1, Math.min(8, original.scaleX * ratio)); next.scaleY = Math.max(.1, Math.min(8, original.scaleY * ratio));
      next.x = gesture.center.x - layout.width * next.scaleX / 2; next.y = gesture.center.y - layout.height * next.scaleY / 2;
    }
    gesture.moved ||= Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) > 1;
    layer.textData = normalizeTextData(next); renderTextLayer(layer); renderLayers(); drawTextSelectionOverlay(layer);
  }
  function finishTextGesture() {
    const gesture = state.textGesture; if (!gesture) return;
    const layer = findLayer(gesture.layerId); state.textGesture = null;
    if (layer?.textData && gesture.moved) {
      const after = { ...layer.textData };
      if (Object.keys(after).some(key => after[key] !== gesture.original[key])) pushStructuralAction({ type: 'text-data', layerId: layer.id, before: gesture.original, after });
      renderTextLayer(layer); renderLayers(); updateTextPanel(); scheduleSave();
    }
    drawTextSelectionOverlay(layer);
  }

  function makeLayer(name) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H; canvas.className = 'layer-canvas'; canvas.setAttribute('aria-hidden', 'true');
    const layer = { id: `layer-${Date.now()}-${nextLayerId++}`, name, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), renderCanvas: null, maskCanvas: null, maskEnabled: true, visible: true, opacity: 1, blendMode: 'source-over', adjustments: defaultAdjustments(), textData: null, undo: [], redo: [] };
    return layer;
  }
  function ensureRenderCanvas(layer) {
    if (!layer.renderCanvas) {
      layer.renderCanvas = document.createElement('canvas');
      layer.renderCanvas.width = W; layer.renderCanvas.height = H; layer.renderCanvas.className = 'layer-render-cache';
    } else if (layer.renderCanvas.width !== W || layer.renderCanvas.height !== H) {
      layer.renderCanvas.width = W; layer.renderCanvas.height = H;
    }
    return layer.renderCanvas;
  }
  function releaseRenderCanvas(layer) {
    if (!layer?.renderCanvas) return;
    layer.renderCanvas.width = 0; layer.renderCanvas.height = 0; layer.renderCanvas.remove(); layer.renderCanvas = null;
  }
  const activeLayer = () => state.layers.find(layer => layer.id === state.activeId) || state.layers[state.layers.length - 1];
  const findLayer = (id) => state.layers.find(layer => layer.id === id);
  function setActive(id) {
    const layer = findLayer(id); if (!layer) return;
    if (state.activeId !== id && state.selectedRect) cancelSelection();
    if (state.activeId !== id && !layer.maskCanvas) state.editingMask = false;
    state.activeId = id;
    renderLayers(); renderLayerList(); updateHistoryButtons(); updateMaskControls(); updateTextPanel();
    if (state.tool === 'text') drawTextSelectionOverlay(layer);
  }
  const findGroup = (id) => state.groups.find(group => group.id === id);
  const groupForLayer = (layer) => layer?.groupId ? findGroup(layer.groupId) : null;
  const isLayerVisible = (layer) => layer.visible && (!layer.groupId || !findGroup(layer.groupId) || findGroup(layer.groupId).visible);
  function layerUnits() {
    const units = [], seen = new Set();
    for (const layer of state.layers) {
      const group = groupForLayer(layer);
      if (!group) { units.push({ type: 'layer', layer }); continue; }
      if (seen.has(group.id)) continue;
      seen.add(group.id); units.push({ type: 'group', group, layers: state.layers.filter(item => item.groupId === group.id) });
    }
    state.groups.forEach(group => { if (!seen.has(group.id)) units.push({ type: 'group', group, layers: [] }); });
    return units;
  }
  function renderLayers() {
    state.layers.forEach((layer, index) => {
      const displayCanvas = layerDisplayCanvas(layer);
      displayCanvas.style.zIndex = String(index + 1);
      displayCanvas.style.opacity = String(layer.opacity);
      displayCanvas.style.display = isLayerVisible(layer) ? 'block' : 'none';
      displayCanvas.style.mixBlendMode = layer.blendMode === 'source-over' ? 'normal' : layer.blendMode;
      displayCanvas.style.filter = layerFilter(layer.adjustments, state.baseW / W);
      $('layerStack').append(displayCanvas);
    });
    const animIndex = Math.max(0, state.layers.findIndex(layer => layer.id === state.animLayerId));
    els.onion.style.zIndex = '20';
    els.overlay.style.zIndex = '30';
    els.layerCount.textContent = String(state.layers.length);
    updateLayerOpacityControl();
    updateLayerSettingsControls(); updateMaskControls(); updateTextPanel();
  }
  function layerDisplayCanvas(layer) {
    if (!layer.maskCanvas || !layer.maskEnabled) { layer.canvas.className = 'layer-canvas'; releaseRenderCanvas(layer); return layer.canvas; }
    const renderCanvas = ensureRenderCanvas(layer), ctx = renderCanvas.getContext('2d');
    ctx.clearRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(layer.canvas, 0, 0);
    ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(layer.maskCanvas, 0, 0); ctx.globalCompositeOperation = 'source-over';
    layer.canvas.className = 'layer-source-canvas'; renderCanvas.className = 'layer-canvas';
    return renderCanvas;
  }
  function layerSourceWithMask(layer, source) {
    if (!layer.maskCanvas || !layer.maskEnabled) { releaseRenderCanvas(layer); return source; }
    if (source === layer.canvas) return layerDisplayCanvas(layer);
    const renderCanvas = ensureRenderCanvas(layer), ctx = renderCanvas.getContext('2d');
    ctx.clearRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over'; ctx.drawImage(source, 0, 0);
    ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(layer.maskCanvas, 0, 0); ctx.globalCompositeOperation = 'source-over';
    return renderCanvas;
  }
  function renderLayerList() {
    els.layerList.replaceChildren();
    const makeLayerRow = (layer, grouped = false) => {
      const row = document.createElement('div');
      row.className = `layer-row${layer.id === state.activeId ? ' active' : ''}${isLayerVisible(layer) ? '' : ' hidden-layer'}${grouped ? ' group-child' : ''}${layer.textData ? ' text-layer' : ''}`;
      row.addEventListener('click', () => setActive(layer.id));
      const eye = document.createElement('button'); eye.className = 'layer-eye'; eye.type = 'button'; eye.textContent = layer.visible ? '◉' : '○'; eye.title = layer.visible ? '隐藏图层' : '显示图层';
      eye.addEventListener('click', event => { event.stopPropagation(); layer.visible = !layer.visible; renderLayers(); renderLayerList(); scheduleSave(); });
      const name = document.createElement('input'); name.className = 'layer-name'; name.value = layer.name; name.maxLength = 24; name.setAttribute('aria-label', '图层名称');
      name.addEventListener('click', event => event.stopPropagation());
      name.addEventListener('input', () => { layer.name = name.value; scheduleSave(); });
      const order = document.createElement('span'); order.className = 'layer-order';
      const up = document.createElement('button'); up.type = 'button'; up.textContent = '⌃'; up.title = '上移图层';
      const down = document.createElement('button'); down.type = 'button'; down.textContent = '⌄'; down.title = '下移图层';
      up.addEventListener('click', event => { event.stopPropagation(); moveLayer(layer.id, 1); });
      down.addEventListener('click', event => { event.stopPropagation(); moveLayer(layer.id, -1); });
      order.append(up, down); row.append(eye, name);
      if (layer.textData) { const badge = document.createElement('span'); badge.className = 'text-layer-badge'; badge.textContent = 'T'; badge.title = '可编辑文字图层'; row.append(badge); }
      if (layer.maskCanvas) {
        const mask = document.createElement('button'); mask.type = 'button'; mask.className = `layer-mask-thumb${layer.id === state.activeId && state.editingMask ? ' editing' : ''}`; mask.title = `编辑「${layer.name}」的蒙版`; mask.setAttribute('aria-label', `编辑${layer.name}的图层蒙版`);
        const preview = document.createElement('canvas'); preview.width = 36; preview.height = 24; preview.setAttribute('aria-hidden', 'true'); preview.getContext('2d').drawImage(layer.maskCanvas, 0, 0, 36, 24); mask.append(preview);
        mask.addEventListener('click', event => { event.stopPropagation(); setActive(layer.id); setMaskEditing(true); }); row.append(mask);
      }
      row.append(order); return row;
    };
    [...layerUnits()].reverse().forEach(unit => {
      if (unit.type === 'layer') { els.layerList.append(makeLayerRow(unit.layer)); return; }
      const group = unit.group, row = document.createElement('div'); row.className = `layer-group-row${group.collapsed ? ' collapsed' : ''}`;
      const collapse = document.createElement('button'); collapse.type = 'button'; collapse.className = 'group-collapse'; collapse.textContent = group.collapsed ? '▸' : '▾'; collapse.title = group.collapsed ? '展开图层组' : '折叠图层组';
      collapse.addEventListener('click', () => { group.collapsed = !group.collapsed; renderLayerList(); scheduleSave(); });
      const eye = document.createElement('button'); eye.type = 'button'; eye.className = 'group-eye'; eye.textContent = group.visible ? '◉' : '○'; eye.title = group.visible ? '隐藏图层组' : '显示图层组';
      eye.addEventListener('click', () => { group.visible = !group.visible; renderLayers(); renderLayerList(); scheduleSave(); });
      const name = document.createElement('input'); name.className = 'group-name'; name.value = group.name; name.maxLength = 24; name.setAttribute('aria-label', '图层组名称');
      name.addEventListener('click', event => event.stopPropagation()); name.addEventListener('input', () => { group.name = name.value; updateGroupTarget(); scheduleSave(); });
      const order = document.createElement('span'); order.className = 'layer-order';
      const up = document.createElement('button'); up.type = 'button'; up.textContent = '⌃'; up.title = '上移图层组'; up.addEventListener('click', () => moveGroup(group.id, 1));
      const down = document.createElement('button'); down.type = 'button'; down.textContent = '⌄'; down.title = '下移图层组'; down.addEventListener('click', () => moveGroup(group.id, -1)); order.append(up, down);
      const ungroupButton = document.createElement('button'); ungroupButton.type = 'button'; ungroupButton.className = 'group-ungroup'; ungroupButton.textContent = '↗'; ungroupButton.title = '解散图层组（保留图层）'; ungroupButton.addEventListener('click', () => ungroup(group.id));
      row.append(collapse, eye, name, order, ungroupButton); els.layerList.append(row);
      if (!group.collapsed) [...unit.layers].reverse().forEach(layer => els.layerList.append(makeLayerRow(layer, true)));
    });
    updateGroupTarget();
  }
  function moveLayer(id, delta) {
    const index = state.layers.findIndex(item => item.id === id), target = index + delta;
    if (index < 0 || target < 0 || target >= state.layers.length || state.layers[target].groupId !== state.layers[index].groupId) return;
    const [layer] = state.layers.splice(index, 1); state.layers.splice(target, 0, layer);
    renderLayers(); renderLayerList(); scheduleSave();
  }
  function updateGroupTarget() {
    const select = $('layerGroupTarget'); if (!select) return;
    const current = select.value; select.replaceChildren(new Option('未分组', ''));
    state.groups.forEach(group => select.add(new Option(group.name, group.id)));
    const active = activeLayer(); select.value = state.groups.some(group => group.id === active?.groupId) ? active.groupId : (state.groups.some(group => group.id === current) ? current : '');
  }
  function moveLayerToGroup(layer, groupId) {
    if (!layer) return;
    if (groupId && !findGroup(groupId)) return;
    state.layers.splice(state.layers.indexOf(layer), 1); layer.groupId = groupId || null;
    if (groupId) {
      const indices = state.layers.map((item, index) => item.groupId === groupId ? index : -1).filter(index => index >= 0);
      state.layers.splice(indices.length ? indices[indices.length - 1] + 1 : state.layers.length, 0, layer);
    } else state.layers.push(layer);
    renderLayers(); renderLayerList(); scheduleSave();
  }
  function createGroup() {
    const group = { id: `group-${Date.now()}-${nextGroupId++}`, name: `图层组 ${state.groups.length + 1}`, visible: true, collapsed: false };
    state.groups.push(group); const layer = activeLayer(); if (layer) moveLayerToGroup(layer, group.id); else { renderLayerList(); scheduleSave(); }
  }
  function ungroup(groupId) {
    state.layers.forEach(layer => { if (layer.groupId === groupId) layer.groupId = null; });
    state.groups = state.groups.filter(group => group.id !== groupId); renderLayers(); renderLayerList(); scheduleSave();
  }
  function moveGroup(groupId, delta) {
    const units = layerUnits(), index = units.findIndex(unit => unit.type === 'group' && unit.group.id === groupId), target = index + delta;
    if (index < 0 || target < 0 || target >= units.length) return;
    const [unit] = units.splice(index, 1); units.splice(target, 0, unit);
    state.layers = units.flatMap(item => item.type === 'layer' ? [item.layer] : item.layers);
    renderLayers(); renderLayerList(); scheduleSave();
  }
  function updateLayerOpacityControl() {
    const layer = activeLayer(); if (!layer) return;
    els.layerOpacity.value = String(Math.round(layer.opacity * 100));
    els.layerOpacityValue.textContent = `${Math.round(layer.opacity * 100)}%`;
  }
  function updateLayerSettingsControls() {
    const layer = activeLayer(); if (!layer) return;
    $('layerBlendMode').value = BLEND_MODES.includes(layer.blendMode) ? layer.blendMode : 'source-over';
    const values = normalizeAdjustments(layer.adjustments);
    Object.entries(values).forEach(([key, value]) => {
      const input = $(`adjust-${key}`), readout = $(`adjust-${key}-value`);
      if (input) input.value = String(value);
      if (readout) readout.textContent = key === 'hue' ? `${value}°` : key === 'blur' ? `${value} px` : `${value}%`;
    });
  }
  function documentSurfaceCount(layers = state.layers, frameCount = state.frames.length) {
    const masks = layers.filter(layer => layer.maskCanvas);
    const renderCaches = layers.filter(layer => layer.maskCanvas && layer.maskEnabled);
    return layers.length + frameCount + masks.length + renderCaches.length;
  }
  function maskSurfaceCount() { return documentSurfaceCount(); }
  function withinSurfaceBudget(width = W, height = H, surfaces = maskSurfaceCount()) { return width * height * surfaces <= 40_000_000; }
  function makeWhiteMask() {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); return canvas;
  }
  function updateMaskControls() {
    const layer = activeLayer(); if (!layer || !$('maskEditStatus')) return;
    $('maskEditStatus').textContent = state.editingMask ? `正在编辑蒙版 · ${layer.name}` : `正在编辑图层 · ${layer.name}`;
    $('addMaskBtn').disabled = Boolean(layer.maskCanvas);
    $('editMaskBtn').disabled = !layer.maskCanvas; $('editMaskBtn').classList.toggle('active', state.editingMask); $('editMaskBtn').textContent = state.editingMask ? '编辑图层' : '编辑蒙版';
    $('maskHideBtn').classList.toggle('active', state.maskPaintValue === 0); $('maskHideBtn').setAttribute('aria-pressed', String(state.maskPaintValue === 0));
    $('maskShowBtn').classList.toggle('active', state.maskPaintValue === 255); $('maskShowBtn').setAttribute('aria-pressed', String(state.maskPaintValue === 255));
    $('invertMaskBtn').disabled = !layer.maskCanvas; $('toggleMaskBtn').disabled = !layer.maskCanvas; $('removeMaskBtn').disabled = !layer.maskCanvas;
    $('toggleMaskBtn').textContent = layer.maskEnabled ? '停用蒙版' : '启用蒙版';
  }
  function setMaskEditing(enabled) {
    const layer = activeLayer();
    if (enabled && !layer?.maskCanvas) { toastStatus('请先为当前图层添加蒙版'); return; }
    state.editingMask = Boolean(enabled); if (state.editingMask) setTool('brush');
    updateMaskControls(); renderLayerList();
  }
  function pushStructuralAction(action) {
    state.undoActions.push(action); if (state.undoActions.length > HISTORY_LIMIT) state.undoActions.shift();
    state.redoActions.length = 0; updateHistoryButtons();
  }
  function addLayerMask() {
    const layer = activeLayer(); if (!layer || layer.maskCanvas) return;
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 2)) { toastStatus('蒙版及其合成缓存会超过当前画布的内存保护上限'); return; }
    const mask = makeWhiteMask(), editingBefore = state.editingMask; layer.maskCanvas = mask; layer.maskEnabled = true;
    pushStructuralAction({ type: 'mask-structure', layerId: layer.id, before: null, after: mask, enabledBefore: true, enabledAfter: true, editingBefore, editingAfter: true });
    state.editingMask = true; setTool('brush'); renderLayers(); renderLayerList(); scheduleSave(); toastStatus('已添加白色蒙版；用黑色隐藏、白色恢复');
  }
  function removeLayerMask() {
    const layer = activeLayer(); if (!layer?.maskCanvas) return;
    const before = layer.maskCanvas, enabledBefore = layer.maskEnabled, editingBefore = state.editingMask; layer.maskCanvas = null; layer.maskEnabled = true; state.editingMask = false;
    pushStructuralAction({ type: 'mask-structure', layerId: layer.id, before, after: null, enabledBefore, enabledAfter: true, editingBefore, editingAfter: false });
    renderLayers(); renderLayerList(); scheduleSave(); toastStatus('蒙版已移除，可撤销恢复');
  }
  function toggleLayerMask() {
    const layer = activeLayer(); if (!layer?.maskCanvas) return;
    if (!layer.maskEnabled && !withinSurfaceBudget(W, H, maskSurfaceCount() + 1)) { toastStatus('启用蒙版缓存会超过当前画布的内存保护上限'); return; }
    const before = layer.maskEnabled; layer.maskEnabled = !before;
    pushStructuralAction({ type: 'mask-enabled', layerId: layer.id, before, after: layer.maskEnabled });
    renderLayers(); renderLayerList(); scheduleSave();
  }
  function invertLayerMask() {
    const layer = activeLayer(); if (!layer?.maskCanvas) return;
    const ctx = layer.maskCanvas.getContext('2d', { willReadFrequently: true });
    try {
      const action = pushUndo(layer, 'mask'); if (!action) return;
      const image = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < image.data.length; i += 4) { image.data[i] = 255; image.data[i + 1] = 255; image.data[i + 2] = 255; image.data[i + 3] = 255 - image.data[i + 3]; }
      ctx.putImageData(image, 0, 0); onContentChanged(layer, 'mask'); toastStatus('蒙版已反相');
    } catch (err) { console.warn('蒙版反相失败', err); toastStatus('蒙版反相失败，请减小画布'); }
  }
  function renderPalette() {
    els.palette.replaceChildren();
    paletteColors.forEach(color => {
      const swatch = document.createElement('button'); swatch.type = 'button'; swatch.className = `swatch${state.color.toLowerCase() === color.toLowerCase() ? ' active' : ''}`;
      swatch.style.background = color; swatch.title = color; swatch.setAttribute('aria-label', `选择颜色 ${color}`);
      swatch.addEventListener('click', () => { setColor(color); scheduleSave(); }); els.palette.append(swatch);
    });
  }
  function setColor(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    state.color = color.toLowerCase(); els.colorPicker.value = state.color; els.colorWell.style.background = state.color; els.hex.value = state.color.slice(1);
    renderPalette(); updateBrushPreview();
  }
  function updateBrushPreview() {
    els.brushPreview.style.background = state.color;
    els.brushPreview.style.width = `${Math.max(14, Math.min(36, 14 + state.size / 8))}px`;
    els.brushPreview.style.height = els.brushPreview.style.width;
    const label = {soft:'柔边圆头',pencil:'铅笔',ink:'钢笔墨线',airbrush:'柔雾喷枪',marker:'马克笔',pixel:'像素笔'}[state.brushPreset] || '柔边圆头';
    els.brushPreviewLabel.textContent = label;
    $('brushPresetBtn').textContent = `${label} ▾`;
  }
  function updateBrushControlReadouts() {
    $('stabilizationSlider').value = String(state.stabilization);
    $('stabilizationValue').textContent = `${state.stabilization}%`;
    $('pressureSensitivitySlider').value = String(state.pressureSensitivity);
    $('pressureSensitivityValue').textContent = `${state.pressureSensitivity}%`;
  }
  function updateToolStatus() {
    const toolNames = {brush:'画笔',eraser:'橡皮擦',line:'直线',rect:'矩形',ellipse:'椭圆',text:'文字',fill:'油漆桶',select:'矩形选区',lasso:'自由套索',polygon:'多边形套索',liquify:'液化位移笔',eyedrop:'吸管',pan:'移动画布'};
    const presetNames = {soft:'柔边',pencil:'铅笔',ink:'钢笔墨线',airbrush:'喷枪',marker:'马克笔',pixel:'像素笔'};
    els.toolStatus.textContent = state.tool === 'liquify' ? `液化位移 · 半径 ${state.liquifyRadius} px · ${state.liquifyStrength}%` : `${state.tool === 'brush' ? (presetNames[state.brushPreset] || '画笔') : (toolNames[state.tool] || '画笔')} · ${state.size} px`;
    updateBrushPreview();
  }
  function setTool(tool) {
    if (state.editingMask && !['brush', 'eraser'].includes(tool)) { toastStatus('蒙版编辑支持画笔和橡皮；退出蒙版后可使用其他工具'); return; }
    const previousTool = state.tool;
    const keepPathSelection = state.selectedRect && tool === 'select' && ['lasso', 'polygon'].includes(state.tool);
    if (tool !== state.tool && (state.polygonPoints || (state.selectedRect && !keepPathSelection))) cancelSelection();
    state.tool = tool;
    els.liquifyCursor.hidden = true;
    document.querySelectorAll('[data-tool]').forEach(button => button.classList.toggle('active', button.dataset.tool === tool));
    els.viewport.style.cursor = tool === 'pan' ? 'grab' : tool === 'text' ? 'text' : tool === 'eyedrop' ? 'crosshair' : 'crosshair';
    updateToolStatus();
    if (tool === 'text') drawTextSelectionOverlay();
    else if (previousTool === 'text' && !state.selectedRect) clearOverlay();
  }
  function updateHistoryButtons() {
    els.undo.disabled = !state.undoActions.length;
    els.redo.disabled = !state.redoActions.length;
  }
  function clearHistory() {
    state.undoActions.length = 0; state.redoActions.length = 0;
    state.layers.forEach(layer => { layer.undo.length = 0; layer.redo.length = 0; }); updateHistoryButtons();
  }
  function pushUndo(layer = activeLayer(), target = 'pixels') {
    if (!layer) return null;
    try {
      const ctx = target === 'mask' ? layer.maskCanvas?.getContext('2d', { willReadFrequently: true }) : layer.ctx;
      if (!ctx) return null;
      const before = ctx.getImageData(0, 0, W, H);
      layer.undo.push(before);
      if (layer.undo.length > HISTORY_LIMIT) layer.undo.shift();
      layer.redo.length = 0;
      const action = { type: 'pixels', target, layerId: layer.id, before };
      state.undoActions.push(action);
      if (state.undoActions.length > HISTORY_LIMIT) state.undoActions.shift();
      state.redoActions.length = 0; state.layers.forEach(item => { if (item !== layer) item.redo.length = 0; });
      updateHistoryButtons(); return action;
    } catch (err) { console.warn('无法创建撤销快照', err); return null; }
  }
  function discardUndo(layer, action) {
    if (!action || state.undoActions[state.undoActions.length - 1] !== action) return;
    state.undoActions.pop();
    if (layer?.undo[layer.undo.length - 1] === action.before) layer.undo.pop();
    updateHistoryButtons();
  }
  function undo() {
    const action = state.undoActions.pop(); if (!action) return;
    if (action.type === 'pixels') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      const ctx = action.target === 'mask' ? layer.maskCanvas?.getContext('2d', { willReadFrequently: true }) : layer.ctx;
      if (!ctx) { updateHistoryButtons(); return; }
      action.after = ctx.getImageData(0, 0, W, H); ctx.putImageData(action.before, 0, 0);
      if (layer.undo.length) layer.undo.pop(); layer.redo.push(action.after); onContentChanged(layer, action.target);
    } else if (action.type === 'mask-structure') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.maskCanvas = action.before; layer.maskEnabled = action.enabledBefore; state.editingMask = Boolean(layer.maskCanvas && action.editingBefore);
      renderLayers(); renderLayerList(); scheduleSave();
    } else if (action.type === 'mask-enabled') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.maskEnabled = action.before; renderLayers(); renderLayerList(); scheduleSave();
    } else if (action.type === 'text-data') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.textData = { ...action.before }; renderTextLayer(layer); renderLayers(); renderLayerList(); updateTextPanel(); drawTextSelectionOverlay(layer); scheduleSave();
    } else if (action.type === 'text-create') {
      state.layers = state.layers.filter(layer => layer !== action.layer); action.layer.canvas.remove(); releaseRenderCanvas(action.layer);
      state.activeId = findLayer(action.activeBefore)?.id || state.layers[state.layers.length - 1]?.id; state.editingMask = false;
      renderLayers(); renderLayerList(); updateTextPanel(); drawTextSelectionOverlay(); scheduleSave();
    } else if (action.type === 'merge') {
      const lower = findLayer(action.lowerId); if (!lower) { updateHistoryButtons(); return; }
      lower.ctx.putImageData(action.lowerBefore, 0, 0); Object.assign(lower, action.lowerMetaBefore);
      state.layers.splice(Math.min(action.upperIndex, state.layers.length), 0, action.upperLayer);
      state.activeId = action.activeBefore; renderLayers(); renderLayerList(); onContentChanged(lower);
    }
    state.redoActions.push(action); updateHistoryButtons();
  }
  function redo() {
    const action = state.redoActions.pop(); if (!action) return;
    if (action.type === 'pixels') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      const ctx = action.target === 'mask' ? layer.maskCanvas?.getContext('2d', { willReadFrequently: true }) : layer.ctx;
      if (!ctx) { updateHistoryButtons(); return; }
      ctx.putImageData(action.after, 0, 0); layer.undo.push(action.before); if (layer.redo.length) layer.redo.pop(); onContentChanged(layer, action.target);
    } else if (action.type === 'mask-structure') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.maskCanvas = action.after; layer.maskEnabled = action.enabledAfter; state.editingMask = Boolean(layer.maskCanvas && action.editingAfter);
      renderLayers(); renderLayerList(); scheduleSave();
    } else if (action.type === 'mask-enabled') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.maskEnabled = action.after; renderLayers(); renderLayerList(); scheduleSave();
    } else if (action.type === 'text-data') {
      const layer = findLayer(action.layerId); if (!layer) { updateHistoryButtons(); return; }
      layer.textData = { ...action.after }; renderTextLayer(layer); renderLayers(); renderLayerList(); updateTextPanel(); drawTextSelectionOverlay(layer); scheduleSave();
    } else if (action.type === 'text-create') {
      state.layers.splice(Math.min(action.index, state.layers.length), 0, action.layer); state.activeId = action.layer.id;
      renderTextLayer(action.layer); renderLayers(); renderLayerList(); updateTextPanel(); drawTextSelectionOverlay(action.layer); scheduleSave();
    } else if (action.type === 'merge') {
      const lower = findLayer(action.lowerId); if (!lower) { updateHistoryButtons(); return; }
      lower.ctx.putImageData(action.lowerAfter, 0, 0); Object.assign(lower, action.lowerMetaAfter);
      state.layers = state.layers.filter(layer => layer !== action.upperLayer);
      action.upperLayer.canvas.remove(); releaseRenderCanvas(action.upperLayer);
      state.activeId = action.lowerId; renderLayers(); renderLayerList(); onContentChanged(lower);
    }
    state.undoActions.push(action); updateHistoryButtons();
  }
  function addLayer(name = `图层 ${state.layers.length + 1}`) {
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 1)) { toastStatus('新增图层会超过当前画布的内存保护上限'); return null; }
    const layer = makeLayer(name); layer.groupId = activeLayer()?.groupId || null;
    if (layer.groupId) { const indices = state.layers.map((item, index) => item.groupId === layer.groupId ? index : -1).filter(index => index >= 0); state.layers.splice(indices.length ? indices[indices.length - 1] + 1 : state.layers.length, 0, layer); }
    else state.layers.push(layer);
    state.activeId = layer.id; state.editingMask = false;
    renderLayers(); renderLayerList(); updateHistoryButtons(); scheduleSave(); return layer;
  }
  function deleteLayer() {
    if (state.layers.length <= 1) { toastStatus('至少保留一个图层'); return; }
    const layer = activeLayer(); if (!layer) return;
    if (layer.id === state.animLayerId && state.frames.length) { toastStatus('动画图层正在使用，不能删除'); return; }
    const keepAction = action => action.layerId !== layer.id && action.lowerId !== layer.id && action.upperLayer !== layer;
    state.undoActions = state.undoActions.filter(keepAction); state.redoActions = state.redoActions.filter(keepAction);
    state.layers = state.layers.filter(item => item !== layer); layer.canvas.remove(); releaseRenderCanvas(layer); state.editingMask = false;
    state.activeId = state.layers[state.layers.length - 1].id; renderLayers(); renderLayerList(); updateHistoryButtons(); drawTextSelectionOverlay(); onContentChanged(activeLayer());
  }
  function duplicateLayer() {
    const source = activeLayer(); if (!source) return;
    const addedSurfaces = 1 + Number(Boolean(source.maskCanvas)) + Number(Boolean(source.maskCanvas && source.maskEnabled));
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + addedSurfaces)) { toastStatus('复制图层会超过当前画布的内存保护上限'); return; }
    const copy = makeLayer(`${source.name} 副本`); copy.ctx.drawImage(source.canvas, 0, 0); copy.opacity = source.opacity; copy.visible = source.visible; copy.blendMode = source.blendMode; copy.adjustments = { ...source.adjustments }; copy.textData = source.textData ? { ...source.textData } : null;
    if (source.maskCanvas) { copy.maskCanvas = document.createElement('canvas'); copy.maskCanvas.width = W; copy.maskCanvas.height = H; copy.maskCanvas.getContext('2d').drawImage(source.maskCanvas, 0, 0); copy.maskEnabled = source.maskEnabled; }
    copy.groupId = source.groupId || null;
    state.layers.splice(state.layers.indexOf(source) + 1, 0, copy); state.activeId = copy.id; state.editingMask = false;
    renderLayers(); renderLayerList(); updateHistoryButtons(); drawTextSelectionOverlay(copy); scheduleSave();
  }
  function mergeDownLayer() {
    const source = activeLayer(), sourceIndex = state.layers.indexOf(source), lower = state.layers[sourceIndex - 1];
    if (!source || !lower) { toastStatus('当前图层下方没有可合并图层'); return; }
    if (source.groupId !== lower.groupId) { toastStatus('只能向同一图层组内的相邻图层合并'); return; }
    if (!source.visible || !lower.visible || (source.groupId && !findGroup(source.groupId)?.visible)) { toastStatus('请先显示这两个图层及其图层组，再合并'); return; }
    if (source.blendMode !== 'source-over' || lower.blendMode !== 'source-over') { toastStatus('向下合并目前要求两个图层都使用“正常”混合模式'); return; }
    if (source.id === state.animLayerId || lower.id === state.animLayerId) { toastStatus('请先结束此动画图层的帧编辑，再合并'); return; }
    if (source.textData || lower.textData) { toastStatus('为保留文字可编辑性，含文字图层暂不支持合并'); return; }
    try {
      const action = { type: 'merge', lowerId: lower.id, upperLayer: source, upperIndex: sourceIndex, lowerBefore: lower.ctx.getImageData(0, 0, W, H), lowerMetaBefore: { opacity: lower.opacity, visible: lower.visible, blendMode: lower.blendMode, adjustments: { ...lower.adjustments }, groupId: lower.groupId || null, maskCanvas: lower.maskCanvas, maskEnabled: lower.maskEnabled }, activeBefore: state.activeId };
      const merged = document.createElement('canvas'); merged.width = W; merged.height = H;
      const ctx = merged.getContext('2d');
      const drawLayer = layer => {
        ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = layer.opacity;
        const sourceCanvas = layerSourceWithMask(layer, layer.canvas);
        if (canvasFilterSupported) { ctx.filter = layerFilter(layer.adjustments); ctx.drawImage(sourceCanvas, 0, 0); }
        else ctx.drawImage(softwareFilter(sourceCanvas, layer.adjustments), 0, 0);
        ctx.restore();
      };
      drawLayer(lower); drawLayer(source);
      lower.ctx.clearRect(0, 0, W, H); lower.ctx.drawImage(merged, 0, 0);
      lower.opacity = 1; lower.adjustments = defaultAdjustments(); lower.maskCanvas = null; lower.maskEnabled = true;
      state.layers.splice(sourceIndex, 1); source.canvas.remove(); releaseRenderCanvas(source); state.activeId = lower.id; state.editingMask = false;
      action.lowerAfter = lower.ctx.getImageData(0, 0, W, H); action.lowerMetaAfter = { opacity: lower.opacity, visible: lower.visible, blendMode: lower.blendMode, adjustments: { ...lower.adjustments }, groupId: lower.groupId || null, maskCanvas: null, maskEnabled: true }; state.undoActions.push(action);
      if (state.undoActions.length > HISTORY_LIMIT) state.undoActions.shift(); state.redoActions.length = 0;
      renderLayers(); renderLayerList(); updateHistoryButtons(); onContentChanged(lower); toastStatus('已向下合并，可撤销恢复图层');
    } catch (err) { console.warn('向下合并失败', err); toastStatus('合并失败，请先减小画布或关闭部分图层'); }
  }
  function markDirty() {
    state.dirty = true; els.saveState.textContent = '有未保存更改'; els.hint.classList.add('hidden');
    if (state.animLayerId && activeLayer()?.id === state.animLayerId && state.frames.length) {
      state.frames[state.frameIndex].src = activeLayer().canvas.toDataURL('image/png');
      renderFrames(); renderOnion();
    }
    scheduleSave();
  }
  function onContentChanged(layer = activeLayer(), target = 'pixels') {
    markDirty();
    if (layer && target !== 'mask') updateFrameFromLayer(layer);
    if (target === 'mask' || (layer?.maskCanvas && layer.maskEnabled)) { renderLayers(); renderLayerList(); }
  }
  function updateFrameFromLayer(layer) {
    if (state.frames.length && layer.id === state.animLayerId && state.frames[state.frameIndex]) {
      state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png'); renderFrames(); renderOnion();
    }
  }
  function scheduleSave() {
    state.revision++;
    state.dirty = true;
    if (state.savePromise) state.saveRequested = true;
    els.saveState.textContent = '有未保存更改';
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => { state.saveTimer = null; saveDraft(true); }, 1600);
  }
  function setStatus(text, temporary = false) {
    els.saveState.textContent = text;
    if (temporary) setTimeout(() => { if (!state.dirty) els.saveState.textContent = '已保存在本机'; }, 2400);
  }
  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('此浏览器不支持本机草稿保存'));
      const request = indexedDB.open('moyu-artboard-v1', 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('works')) request.result.createObjectStore('works', { keyPath: 'id' }); };
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
  }
  async function saveDraft(quiet = false) {
    if (state.selectionTransform) {
      if (quiet) state.saveTimer = setTimeout(() => { state.saveTimer = null; saveDraft(true); }, 600);
      else toastStatus('请先完成选区变换，再保存草稿');
      return;
    }
    if (!withinSurfaceBudget()) { state.dirty = true; setStatus('草稿超过本机内存保护上限'); return; }
    if (state.savePromise) { state.saveRequested = true; if (!quiet) setStatus('正在保存…'); return state.savePromise; }
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    state.savePromise = (async () => {
      try {
        if (!state.db) state.db = await openDatabase();
        if (!quiet) setStatus('正在保存…');
        do {
          state.saveRequested = false;
          const revision = state.revision, layers = [];
          for (const layer of state.layers) layers.push({ id: layer.id, name: layer.name, groupId: layer.groupId || null, opacity: layer.opacity, visible: layer.visible, blendMode: layer.blendMode, adjustments: normalizeAdjustments(layer.adjustments), textData: layer.textData ? { ...layer.textData } : null, maskEnabled: layer.maskEnabled, mask: layer.maskCanvas?.toDataURL('image/png') || null, image: layer.canvas.toDataURL('image/png') });
          const record = { id: 'active-work', title: els.project.value || '未命名作品', width: W, height: H, layers, groups: state.groups.map(group => ({ ...group })), activeId: state.activeId, frames: state.frames, frameIndex: state.frameIndex, animLayerId: state.animLayerId, fps: Number($('fpsSelect').value), color: state.color, paletteTheme: state.paletteTheme, palettes: Object.fromEntries(Object.entries(palettes).map(([key, colors]) => [key, [...colors]])), size: state.size, opacity: state.opacity, brushPreset: state.brushPreset, pixelMode: state.pixelMode, stabilization: state.stabilization, pressureSensitivity: state.pressureSensitivity, liquifyRadius: state.liquifyRadius, liquifyStrength: state.liquifyStrength, symmetry: state.symmetry, shapeStyle: state.shapeStyle, fillTolerance: state.fillTolerance, sampleAllLayers: state.sampleAllLayers, updated: Date.now() };
          await new Promise((resolve, reject) => { const tx = state.db.transaction('works', 'readwrite'); tx.objectStore('works').put(record); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
          if (state.revision !== revision) state.saveRequested = true;
          if (!state.saveRequested) { state.dirty = false; setStatus('已保存在本机', true); }
        } while (state.saveRequested);
      } catch (err) {
        console.warn('本机保存失败', err); state.dirty = true; setStatus('本机保存失败');
      } finally { state.savePromise = null; }
    })();
    return state.savePromise;
  }
  function loadBlobToCanvas(blob, canvas) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob), img = new Image();
      img.onload = () => { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, W, H); ctx.drawImage(img, 0, 0, W, H); URL.revokeObjectURL(url); resolve(); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('读取本地作品失败')); }; img.src = url;
    });
  }
  function loadDataUrlToCanvas(src, canvas, width = W, height = H) {
    return new Promise((resolve, reject) => {
      const img = new Image(); img.onload = () => { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, width, height); ctx.drawImage(img, 0, 0, width, height); resolve(); }; img.onerror = reject; img.src = src;
    });
  }
  function setBackingDimensions(width, height) {
    W = width; H = height;
    [els.overlay, els.onion].forEach(canvas => { canvas.width = W; canvas.height = H; });
    els.dimensions.textContent = `${W} × ${H} px`;
  }
  function resizeFrameSource(src, oldWidth, oldHeight, width, height, preserve) {
    return new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      if (!preserve) { resolve(canvas.toDataURL('image/png')); return; }
      const img = new Image();
      img.onload = () => { canvas.getContext('2d').drawImage(img, Math.round((width - oldWidth) / 2), Math.round((height - oldHeight) / 2)); resolve(canvas.toDataURL('image/png')); };
      img.onerror = reject; img.src = src;
    });
  }
  async function applyCanvasDimensions(width, height, preserve = true) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 4096 || height > 4096) { toastStatus('尺寸须在 64–4096 像素之间'); return false; }
    const surfaceCount = documentSurfaceCount(state.layers, state.frames.length);
    if (!withinSurfaceBudget(width, height, surfaceCount)) { toastStatus('当前图层、蒙版、合成缓存或动画帧较多，请减小画布尺寸'); return false; }
    if (width === W && height === H) { $('canvasSizeDialog').close(); return true; }
    const oldWidth = W, oldHeight = H, offsetX = Math.round((width - W) / 2), offsetY = Math.round((height - H) / 2);
    state.layers.forEach(releaseRenderCanvas);
    for (const layer of state.layers) {
      const copy = document.createElement('canvas'); copy.width = oldWidth; copy.height = oldHeight; copy.getContext('2d').drawImage(layer.canvas, 0, 0);
      layer.canvas.width = width; layer.canvas.height = height; layer.ctx = layer.canvas.getContext('2d', { willReadFrequently: true });
      if (preserve) layer.ctx.drawImage(copy, offsetX, offsetY);
      copy.width = 0; copy.height = 0;
      if (layer.textData) {
        layer.textData = preserve ? { ...layer.textData, x: layer.textData.x + offsetX, y: layer.textData.y + offsetY } : null;
      }
      if (layer.maskCanvas) {
        const maskCopy = document.createElement('canvas'); maskCopy.width = oldWidth; maskCopy.height = oldHeight; maskCopy.getContext('2d').drawImage(layer.maskCanvas, 0, 0);
        layer.maskCanvas.width = width; layer.maskCanvas.height = height;
        const maskCtx = layer.maskCanvas.getContext('2d', { willReadFrequently: true });
        if (preserve) maskCtx.drawImage(maskCopy, Math.round((width - oldWidth) / 2), Math.round((height - oldHeight) / 2));
        else { maskCtx.fillStyle = '#fff'; maskCtx.fillRect(0, 0, width, height); }
        maskCopy.width = 0; maskCopy.height = 0;
      }
      layer.undo.length = 0; layer.redo.length = 0;
    }
    setBackingDimensions(width, height);
    state.layers.forEach(layer => { if (layer.textData) renderTextLayer(layer); });
    try {
      state.frames = await Promise.all(state.frames.map(frame => resizeFrameSource(frame.src, oldWidth, oldHeight, width, height, preserve).then(src => ({ ...frame, src }))));
      const animationLayer = findLayer(state.animLayerId);
      if (animationLayer && state.frames[state.frameIndex]) await loadDataUrlToCanvas(state.frames[state.frameIndex].src, animationLayer.canvas);
    } catch (err) { console.warn('调整动画帧尺寸失败', err); toastStatus('部分动画帧未能调整'); }
    clearHistory(); cancelSelection(); renderLayers(); renderLayerList(); renderFrames(); renderOnion(); updateHistoryButtons(); drawTextSelectionOverlay();
    fitToScreen.resetView = true; fitToScreen(); markDirty();
    $('canvasSizeDialog').close(); toastStatus(`画布已调整为 ${width} × ${height}`); return true;
  }
  function openCanvasSizeDialog() {
    $('canvasWidth').value = String(W); $('canvasHeight').value = String(H);
    const preset = `${W}x${H}`; $('canvasPreset').value = [...$('canvasPreset').options].some(option => option.value === preset) ? preset : 'custom';
    $('canvasSizeDialog').showModal();
  }
  async function restoreDraft() {
    try {
      state.db = await openDatabase();
      const record = await new Promise((resolve, reject) => { const req = state.db.transaction('works', 'readonly').objectStore('works').get('active-work'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      if (!record || !record.layers?.length) return;
      const savedWidth = Number(record.width) || 1200, savedHeight = Number(record.height) || 900;
      const validSavedDimensions = savedWidth >= 64 && savedHeight >= 64 && savedWidth <= 4096 && savedHeight <= 4096;
      const targetWidth = validSavedDimensions ? savedWidth : W, targetHeight = validSavedDimensions ? savedHeight : H;
      const draftFrames = Array.isArray(record.frames) ? record.frames : [];
      const draftMasks = record.layers.filter(meta => typeof meta.mask === 'string' && meta.mask.startsWith('data:image/'));
      const draftCaches = draftMasks.filter(meta => meta.maskEnabled !== false).length;
      const draftSurfaces = record.layers.length + draftFrames.length + draftMasks.length + draftCaches;
      if (!withinSurfaceBudget(targetWidth, targetHeight, draftSurfaces)) { setStatus('本机草稿超过内存保护上限，未载入'); return; }
      if (validSavedDimensions) setBackingDimensions(savedWidth, savedHeight);
      state.layers.forEach(layer => { layer.canvas.remove(); releaseRenderCanvas(layer); }); state.layers = []; state.editingMask = false; state.groups = Array.isArray(record.groups) ? record.groups.filter(group => group && typeof group.id === 'string').slice(0, 40).map(group => ({ id: group.id, name: String(group.name || '图层组').slice(0, 24), visible: group.visible !== false, collapsed: Boolean(group.collapsed) })) : [];
      for (const meta of record.layers) {
        const layer = makeLayer(meta.name || '图层'); layer.id = meta.id; layer.opacity = meta.opacity ?? 1; layer.visible = meta.visible !== false; layer.textData = meta.textData && typeof meta.textData === 'object' ? normalizeTextData(meta.textData) : null;
        layer.groupId = state.groups.some(group => group.id === meta.groupId) ? meta.groupId : null; layer.blendMode = BLEND_MODES.includes(meta.blendMode) ? meta.blendMode : 'source-over'; layer.adjustments = normalizeAdjustments(meta.adjustments); layer.maskEnabled = meta.maskEnabled !== false;
        if (typeof meta.image === 'string') await loadDataUrlToCanvas(meta.image, layer.canvas);
        else await loadBlobToCanvas(meta.blob, layer.canvas);
        if (layer.textData) renderTextLayer(layer);
        if (typeof meta.mask === 'string' && meta.mask.startsWith('data:image/')) { layer.maskCanvas = document.createElement('canvas'); layer.maskCanvas.width = W; layer.maskCanvas.height = H; await loadDataUrlToCanvas(meta.mask, layer.maskCanvas); }
        state.layers.push(layer);
      }
      state.activeId = state.layers.some(layer => layer.id === record.activeId) ? record.activeId : state.layers[state.layers.length - 1].id;
      els.project.value = record.title || '未命名作品'; state.frames = Array.isArray(record.frames) ? record.frames : [];
      state.frameIndex = Math.min(record.frameIndex || 0, Math.max(0, state.frames.length - 1)); state.animLayerId = record.animLayerId || null;
      $('fpsSelect').value = ['2', '4', '6', '8', '12'].includes(String(record.fps)) ? String(record.fps) : '4';
      if (record.palettes && typeof record.palettes === 'object') {
        palettes = Object.fromEntries(Object.keys(paletteThemes).map(key => {
          const saved = Array.isArray(record.palettes[key]) ? record.palettes[key].filter(color => /^#[0-9a-f]{6}$/i.test(color)).slice(0, 16) : [];
          return [key, saved.length ? saved : [...paletteThemes[key]]];
        }));
      }
      state.paletteTheme = Object.prototype.hasOwnProperty.call(paletteThemes, record.paletteTheme) ? record.paletteTheme : 'island';
      paletteColors = palettes[state.paletteTheme]; $('paletteTheme').value = state.paletteTheme;
      if (record.color) setColor(record.color); renderPalette(); if (record.size) { state.size = record.size; els.size.value = String(state.size); els.sizeValue.textContent = `${state.size} px`; }
      if (record.opacity) { state.opacity = record.opacity; els.opacity.value = String(Math.round(state.opacity * 100)); els.opacityValue.textContent = `${Math.round(state.opacity * 100)}%`; }
      state.brushPreset = ['soft', 'pencil', 'ink', 'airbrush', 'marker', 'pixel'].includes(record.brushPreset) ? record.brushPreset : 'soft';
      state.stabilization = Math.max(0, Math.min(100, Number(record.stabilization ?? 25)));
      state.pressureSensitivity = Math.max(0, Math.min(100, Number(record.pressureSensitivity ?? 50))); updateBrushControlReadouts();
      setPixelMode(Boolean(record.pixelMode)); setSymmetry(Boolean(record.symmetry));
      state.liquifyRadius = Math.max(4, Math.min(200, Number(record.liquifyRadius) || 64));
      state.liquifyStrength = Math.max(5, Math.min(100, Number(record.liquifyStrength) || 35)); updateLiquifyControls();
      state.shapeStyle = ['stroke', 'fill', 'both'].includes(record.shapeStyle) ? record.shapeStyle : 'stroke'; $('shapeStyle').value = state.shapeStyle;
      state.fillTolerance = Math.max(0, Math.min(100, Number(record.fillTolerance ?? 30))); $('fillTolerance').value = String(state.fillTolerance); $('fillToleranceValue').textContent = String(state.fillTolerance);
      state.sampleAllLayers = Boolean(record.sampleAllLayers); $('sampleAllLayers').checked = state.sampleAllLayers;
      renderLayers(); renderLayerList(); updateHistoryButtons(); renderFrames(); renderOnion(); els.hint.classList.add('hidden'); setStatus('已载入本机草稿');
    } catch (err) { console.warn('载入草稿失败', err); setStatus('新建画布'); }
  }
  function scheduleFit() { requestAnimationFrame(fitToScreen); }
  function fitToScreen() {
    const vw = Math.max(100, els.viewport.clientWidth), vh = Math.max(100, els.viewport.clientHeight);
    state.baseW = Math.max(240, Math.min(vw - 40, (vh - 50) * W / H, 960)); state.baseH = state.baseW * H / W;
    els.artboard.style.width = `${state.baseW}px`; els.artboard.style.height = `${state.baseH}px`;
    state.layers.forEach(layer => { layerDisplayCanvas(layer).style.filter = layerFilter(layer.adjustments, state.baseW / W); });
    if (fitToScreen.resetView) { state.zoom = 1; state.panX = 0; state.panY = 0; fitToScreen.resetView = false; }
    applyView();
  }
  function applyView() {
    els.artboard.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    const value = `${Math.round(state.zoom * 100)}%`; els.zoomReadout.textContent = value; els.floatZoom.textContent = value;
  }
  function setZoom(value) { state.zoom = Math.max(.25, Math.min(4, value)); applyView(); }
  function pointFromEvent(event) {
    const rect = els.artboard.getBoundingClientRect();
    return { x: Math.max(0, Math.min(W, (event.clientX - rect.left) * W / rect.width)), y: Math.max(0, Math.min(H, (event.clientY - rect.top) * H / rect.height)) };
  }
  function updateLiquifyControls() {
    $('liquifyRadius').value = String(state.liquifyRadius); $('liquifyRadiusValue').textContent = `${state.liquifyRadius} px`;
    $('liquifyStrength').value = String(state.liquifyStrength); $('liquifyStrengthValue').textContent = `${state.liquifyStrength}%`;
  }
  function updateLiquifyCursor(point) {
    if (state.tool !== 'liquify') { els.liquifyCursor.hidden = true; return; }
    state.liquifyCursorPoint = point; els.liquifyCursor.hidden = false;
    els.liquifyCursor.style.left = `${point.x / W * 100}%`; els.liquifyCursor.style.top = `${point.y / H * 100}%`;
    els.liquifyCursor.style.width = `${state.liquifyRadius * 2 / W * 100}%`; els.liquifyCursor.style.height = `${state.liquifyRadius * 2 / H * 100}%`;
  }
  function cssPoint(event) { return { x: event.clientX, y: event.clientY }; }
  function pointerPressure(event) {
    return event?.pointerType === 'pen' && Number.isFinite(event.pressure) && event.pressure > 0 ? Math.max(.05, Math.min(1, event.pressure)) : null;
  }
  function pressureBetween(a, b) { return a === null && b === null ? null : ((a ?? 1) + (b ?? 1)) / 2; }
  function pressureResponse(pressure) {
    if (pressure === null) return null;
    const exponent = 1.7 - state.pressureSensitivity / 100 * 1.15;
    return Math.pow(Math.max(.05, Math.min(1, pressure)), exponent);
  }
  function stabilizedPoint(drawing, point) {
    const amount = drawing.stabilization ?? 0;
    if (amount <= 0 || state.pixelMode || state.brushPreset === 'pixel') return point;
    const follow = 1 - amount / 100 * .65;
    return { x: drawing.current.x + (point.x - drawing.current.x) * follow, y: drawing.current.y + (point.y - drawing.current.y) * follow };
  }
  function drawSegment(ctx, a, b, tool, pressure = null, maskMode = false) {
    const response = pressureResponse(pressure);
    const pixel = state.pixelMode || state.brushPreset === 'pixel';
    let width = state.size;
    if (state.brushPreset === 'pencil') width *= .72;
    if (state.brushPreset === 'marker') width *= 1.25;
    if (state.brushPreset === 'ink') width *= .9;
    if (response !== null) width *= .15 + response * .85;
    if (pixel) width = Math.max(GRID, Math.round(width / GRID) * GRID);
    const snap = point => pixel ? { x: Math.floor(point.x / GRID) * GRID + GRID / 2, y: Math.floor(point.y / GRID) * GRID + GRID / 2 } : point;
    a = snap(a); b = snap(b);
    const presetOpacity = { pencil: .62, marker: .72, airbrush: .32 }[state.brushPreset] || 1;
    ctx.save(); ctx.globalAlpha = (tool === 'eraser' ? state.opacity : state.opacity * presetOpacity) * (response === null ? 1 : .55 + response * .45);
    ctx.globalCompositeOperation = maskMode ? ((tool === 'eraser' || state.maskPaintValue === 0) ? 'destination-out' : 'source-over') : (tool === 'eraser' ? 'destination-out' : 'source-over');
    const paintColor = maskMode ? '#fff' : state.color;
    ctx.strokeStyle = paintColor; ctx.fillStyle = paintColor; ctx.lineWidth = width; ctx.lineCap = pixel ? 'square' : 'round'; ctx.lineJoin = pixel ? 'bevel' : 'round';
    if (!pixel && tool !== 'eraser' && ['soft', 'airbrush'].includes(state.brushPreset)) { ctx.shadowColor = paintColor; ctx.shadowBlur = Math.min(width * (state.brushPreset === 'airbrush' ? .65 : .14), state.brushPreset === 'airbrush' ? 40 : 14); }
    if (a.x === b.x && a.y === b.y && pixel) { ctx.fillRect(a.x - width / 2, a.y - width / 2, width, width); }
    else if (a.x === b.x && a.y === b.y) { ctx.beginPath(); ctx.arc(a.x, a.y, Math.max(.5, width / 2), 0, Math.PI * 2); ctx.fill(); }
    else { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.restore();
  }
  function applyLiquifySegment(layer, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy), radius = state.liquifyRadius;
    if (length < .1) return false;
    const amount = Math.min(length * state.liquifyStrength / 100, radius * .5);
    if (amount < .03) return false;
    const vx = dx / length * amount, vy = dy / length * amount, pad = radius + amount + 1;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - pad)), y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - pad));
    const x1 = Math.min(W, Math.ceil(Math.max(a.x, b.x) + pad)), y1 = Math.min(H, Math.ceil(Math.max(a.y, b.y) + pad));
    const width = x1 - x0, height = y1 - y0;
    if (width <= 0 || height <= 0) return false;
    if (width * height > 450_000) { toastStatus('液化笔刷范围过大，请缩小半径后重试'); return false; }
    try {
      const source = layer.ctx.getImageData(x0, y0, width, height), output = layer.ctx.createImageData(width, height);
      const src = source.data, dst = output.data; dst.set(src); const lengthSq = dx * dx + dy * dy;
      for (let row = 0; row < height; row++) {
        const py = y0 + row + .5;
        for (let col = 0; col < width; col++) {
          const px = x0 + col + .5;
          const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lengthSq));
          const qx = a.x + t * dx, qy = a.y + t * dy, distance = Math.hypot(px - qx, py - qy);
          if (distance >= radius) continue;
          const falloff = 1 - distance / radius, influence = falloff * falloff * (3 - 2 * falloff);
          const sx = Math.max(0, Math.min(width - 1, px - vx * influence - x0 - .5));
          const sy = Math.max(0, Math.min(height - 1, py - vy * influence - y0 - .5));
          const ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
          const ix1 = Math.min(width - 1, ix + 1), iy1 = Math.min(height - 1, iy + 1);
          const i00 = (iy * width + ix) * 4, i10 = (iy * width + ix1) * 4, i01 = (iy1 * width + ix) * 4, i11 = (iy1 * width + ix1) * 4;
          const out = (row * width + col) * 4;
          for (let channel = 0; channel < 4; channel++) {
            const top = src[i00 + channel] * (1 - fx) + src[i10 + channel] * fx;
            const bottom = src[i01 + channel] * (1 - fx) + src[i11 + channel] * fx;
            dst[out + channel] = top * (1 - fy) + bottom * fy;
          }
        }
      }
      layer.ctx.putImageData(output, x0, y0); return true;
    } catch (err) { console.warn('液化笔刷处理失败', err); toastStatus('液化处理遇到内存限制，请缩小笔刷半径后重试'); return false; }
  }
  function moveLiquifyDrawing(drawing, point) {
    const dx = point.x - drawing.current.x, dy = point.y - drawing.current.y, distance = Math.hypot(dx, dy);
    if (distance < .25) return;
    const steps = Math.max(1, Math.ceil(distance / Math.max(4, state.liquifyRadius * .35)));
    let previous = drawing.current;
    for (let step = 1; step <= steps; step++) {
      const next = { x: drawing.current.x + dx * step / steps, y: drawing.current.y + dy * step / steps };
      if (applyLiquifySegment(drawing.layer, previous, next)) drawing.changed = true;
      previous = next;
    }
    drawing.current = point;
  }
  function finishLiquifyDrawing(drawing, point = null) {
    if (point) moveLiquifyDrawing(drawing, point);
    if (drawing.changed) onContentChanged(drawing.layer); else discardUndo(drawing.layer, drawing.history);
  }
  function withSymmetry(ctx, draw) {
    draw();
    if (state.symmetry) { ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); draw(); ctx.restore(); }
  }
  function drawShape(ctx, tool, start, end, preview = false) {
    const draw = () => {
      ctx.save(); ctx.globalAlpha = preview ? Math.min(.28, state.opacity) : state.opacity; ctx.strokeStyle = state.color; ctx.fillStyle = state.color; ctx.lineWidth = state.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (preview) ctx.setLineDash([8, 6]);
      ctx.beginPath();
      if (tool === 'line') { ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); }
      if (tool === 'rect') ctx.rect(start.x, start.y, end.x - start.x, end.y - start.y);
      if (tool === 'ellipse') ctx.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(end.x - start.x) / 2, Math.abs(end.y - start.y) / 2, 0, 0, Math.PI * 2);
      const wantsFill = tool !== 'line' && state.shapeStyle !== 'stroke';
      const wantsStroke = preview || tool === 'line' || state.shapeStyle !== 'fill';
      if (wantsFill) ctx.fill(); if (wantsStroke) ctx.stroke(); ctx.restore();
    };
    withSymmetry(ctx, draw);
  }
  function constrainedShapeEnd(start, end, tool, constrain) {
    if (!constrain) return end;
    const dx = end.x - start.x, dy = end.y - start.y;
    if (tool === 'line') {
      const length = Math.hypot(dx, dy), angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
    }
    const side = Math.min(Math.abs(dx), Math.abs(dy));
    return { x: start.x + Math.sign(dx || 1) * side, y: start.y + Math.sign(dy || 1) * side };
  }
  function clearOverlay() { els.overlay.getContext('2d').clearRect(0, 0, W, H); }
  function selectionPath(ctx, points, offsetX = 0, offsetY = 0) {
    if (!points?.length) return;
    ctx.beginPath(); ctx.moveTo(points[0].x - offsetX, points[0].y - offsetY);
    points.slice(1).forEach(point => ctx.lineTo(point.x - offsetX, point.y - offsetY)); ctx.closePath();
  }
  function boundsForPoints(points) {
    const xs = points.map(point => point.x), ys = points.map(point => point.y), x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
    return { x, y, w: Math.max(1, Math.min(W - x, Math.ceil(Math.max(...xs)) - x)), h: Math.max(1, Math.min(H - y, Math.ceil(Math.max(...ys)) - y)) };
  }
  function pointInPolygon(point, points) {
    if (!points || points.length < 3) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i], b = points[j];
      if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) || 1e-9) + a.x) inside = !inside;
    }
    return inside;
  }
  function clearSelectedPixelsFromLayer(layer, rect = state.selectedRect, points = state.selectionPoints) {
    if (points?.length >= 3) { layer.ctx.save(); layer.ctx.globalCompositeOperation = 'destination-out'; selectionPath(layer.ctx, points); layer.ctx.fill(); layer.ctx.restore(); }
    else if (rect) layer.ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
  }
  function selectionCorners(rect) {
    return [
      { key: 'nw', x: rect.x, y: rect.y }, { key: 'ne', x: rect.x + rect.w, y: rect.y },
      { key: 'se', x: rect.x + rect.w, y: rect.y + rect.h }, { key: 'sw', x: rect.x, y: rect.y + rect.h },
    ];
  }
  function drawSelectionOverlay() {
    clearOverlay(); const rect = state.selectedRect; if (!rect) return;
    const ctx = els.overlay.getContext('2d'), transform = state.selectionTransform;
    if (transform) ctx.drawImage(transform.image, transform.destination.x, transform.destination.y, transform.destination.w, transform.destination.h);
    ctx.save(); ctx.fillStyle = 'rgba(62,125,103,.06)';
    if (state.selectionPoints?.length >= 3) { selectionPath(ctx, state.selectionPoints); ctx.fill(); ctx.strokeStyle = '#478d72'; ctx.lineWidth = 2; ctx.setLineDash([8, 5]); ctx.stroke(); }
    else { ctx.fillRect(rect.x, rect.y, rect.w, rect.h); ctx.strokeStyle = '#478d72'; ctx.lineWidth = 2; ctx.setLineDash([8, 5]); ctx.strokeRect(rect.x, rect.y, rect.w, rect.h); }
    ctx.setLineDash([]);
    const handle = 12 / Math.max(.05, els.artboard.getBoundingClientRect().width / W);
    selectionCorners(rect).forEach(point => { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#236d60'; ctx.lineWidth = Math.max(1, handle / 7); ctx.fillRect(point.x - handle / 2, point.y - handle / 2, handle, handle); ctx.strokeRect(point.x - handle / 2, point.y - handle / 2, handle, handle); });
    ctx.restore(); $('rotateSelectionBtn').hidden = false;
    $('clearSelectionBtn').hidden = false; $('deleteSelectionBtn').hidden = false;
  }
  function paintSelection(start, end) {
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y), w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    state.selectedRect = { x, y, w, h }; state.selectionPoints = null; drawSelectionOverlay();
  }
  function selectionHandleAt(point) {
    const rect = state.selectedRect; if (!rect) return null;
    const tolerance = 18 / Math.max(.05, els.artboard.getBoundingClientRect().width / W);
    return selectionCorners(rect).find(handle => Math.hypot(point.x - handle.x, point.y - handle.y) <= tolerance)?.key || null;
  }
  function pointInsideSelection(point, rect = state.selectedRect) {
    if (!rect || point.x < rect.x || point.x > rect.x + rect.w || point.y < rect.y || point.y > rect.y + rect.h) return false;
    return state.selectionPoints?.length >= 3 ? pointInPolygon(point, state.selectionPoints) : true;
  }
  function beginSelectionTransform(event, point, mode) {
    const layer = activeLayer(), rect = state.selectedRect; if (!layer || !rect) return;
    const x = Math.max(0, Math.floor(rect.x)), y = Math.max(0, Math.floor(rect.y));
    const right = Math.min(W, Math.ceil(rect.x + rect.w)), bottom = Math.min(H, Math.ceil(rect.y + rect.h));
    const source = { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
    const image = document.createElement('canvas'); image.width = source.w; image.height = source.h;
    const imageCtx = image.getContext('2d');
    if (state.selectionPoints?.length >= 3) { imageCtx.save(); selectionPath(imageCtx, state.selectionPoints, source.x, source.y); imageCtx.clip(); }
    imageCtx.drawImage(layer.canvas, source.x, source.y, source.w, source.h, 0, 0, source.w, source.h);
    if (state.selectionPoints?.length >= 3) imageCtx.restore();
    const points = state.selectionPoints?.map(item => ({ ...item })) || null;
    pushUndo(layer); clearSelectedPixelsFromLayer(layer, source, points);
    state.selectedRect = { ...source };
    state.selectionTransform = { image, source, points, mode, start: point, destination: { ...source } };
    state.drawing = { id: event.pointerId, tool: 'transform' }; drawSelectionOverlay();
  }
  function updateSelectionTransform(point) {
    const transform = state.selectionTransform; if (!transform) return;
    const source = transform.source;
    if (transform.mode === 'move') {
      const x = Math.max(0, Math.min(W - source.w, source.x + point.x - transform.start.x));
      const y = Math.max(0, Math.min(H - source.h, source.y + point.y - transform.start.y));
      transform.destination = { x, y, w: source.w, h: source.h };
    } else {
      const left = transform.mode.includes('w'), top = transform.mode.includes('n');
      const anchorX = left ? source.x + source.w : source.x, anchorY = top ? source.y + source.h : source.y;
      const px = Math.max(0, Math.min(W, point.x)), py = Math.max(0, Math.min(H, point.y));
      const x1 = left ? Math.min(px, anchorX - 2) : anchorX, x2 = left ? anchorX : Math.max(px, anchorX + 2);
      const y1 = top ? Math.min(py, anchorY - 2) : anchorY, y2 = top ? anchorY : Math.max(py, anchorY + 2);
      transform.destination = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    }
    state.selectedRect = { ...transform.destination };
    state.selectionPoints = transform.points?.map(item => ({ x: transform.destination.x + (item.x - source.x) * transform.destination.w / source.w, y: transform.destination.y + (item.y - source.y) * transform.destination.h / source.h })) || null;
    drawSelectionOverlay();
  }
  function commitSelectionTransform() {
    const transform = state.selectionTransform, layer = activeLayer(); if (!transform || !layer) return;
    const r = transform.destination;
    layer.ctx.drawImage(transform.image, r.x, r.y, r.w, r.h);
    state.selectedRect = { ...r }; state.selectionTransform = null; drawSelectionOverlay(); onContentChanged(layer);
  }
  function rotateSelection() {
    const layer = activeLayer(), rect = state.selectedRect; if (!layer || !rect || state.selectionTransform) return;
    if (rect.h > W || rect.w > H) { toastStatus('选区旋转后超出画布，请缩小选区'); return; }
    const source = document.createElement('canvas'); source.width = rect.w; source.height = rect.h;
    const sourceCtx = source.getContext('2d');
    if (state.selectionPoints?.length >= 3) { sourceCtx.save(); selectionPath(sourceCtx, state.selectionPoints, rect.x, rect.y); sourceCtx.clip(); }
    sourceCtx.drawImage(layer.canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    if (state.selectionPoints?.length >= 3) sourceCtx.restore();
    const rotated = document.createElement('canvas'); rotated.width = rect.h; rotated.height = rect.w;
    const ctx = rotated.getContext('2d'); ctx.translate(rotated.width / 2, rotated.height / 2); ctx.rotate(Math.PI / 2); ctx.drawImage(source, -source.width / 2, -source.height / 2);
    const oldPoints = state.selectionPoints?.map(item => ({ ...item })) || null;
    pushUndo(layer); clearSelectedPixelsFromLayer(layer, rect, oldPoints);
    const x = Math.max(0, Math.min(W - rotated.width, Math.round(rect.x + rect.w / 2 - rotated.width / 2)));
    const y = Math.max(0, Math.min(H - rotated.height, Math.round(rect.y + rect.h / 2 - rotated.height / 2)));
    layer.ctx.drawImage(rotated, x, y); state.selectedRect = { x, y, w: rotated.width, h: rotated.height };
    state.selectionPoints = oldPoints?.map(point => ({ x: x + rect.h - (point.y - rect.y), y: y + (point.x - rect.x) })) || null;
    drawSelectionOverlay(); onContentChanged(layer);
  }
  function cancelSelection() {
    state.selectedRect = null; state.selectionPoints = null; state.selectionTransform = null; state.polygonPoints = null;
    clearOverlay(); $('finishPolygonBtn').hidden = true; $('rotateSelectionBtn').hidden = true; $('clearSelectionBtn').hidden = true; $('deleteSelectionBtn').hidden = true;
  }
  function floodFill(x, y) {
    const layer = activeLayer(); if (!layer) return;
    if (W * H > 5_000_000) { toastStatus('当前画布较大，油漆桶暂限 500 万像素以内使用'); return; }
    const ix = Math.floor(x), iy = Math.floor(y); if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
    const sourceCanvas = state.sampleAllLayers ? compositeCanvas() : layer.canvas;
    const image = sourceCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H), data = image.data, start = (iy * W + ix) * 4;
    const target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
    const color = [parseInt(state.color.slice(1, 3), 16), parseInt(state.color.slice(3, 5), 16), parseInt(state.color.slice(5, 7), 16), Math.round(state.opacity * 255)];
    if (target[3] === color[3] && target[0] === color[0] && target[1] === color[1] && target[2] === color[2]) return;
    const tol = state.fillTolerance, visited = new Uint8Array(W * H), stack = new Int32Array(W * H); let top = 0;
    const matches = (offset) => Math.abs(data[offset + 3] - target[3]) <= tol && Math.abs(data[offset] - target[0]) <= tol && Math.abs(data[offset + 1] - target[1]) <= tol && Math.abs(data[offset + 2] - target[2]) <= tol;
    const enqueue = pixel => {
      if (pixel < 0 || pixel >= W * H || visited[pixel]) return;
      visited[pixel] = 1;
      if (matches(pixel * 4)) { stack[top++] = pixel; visited[pixel] = 2; }
    };
    enqueue(iy * W + ix);
    while (top) {
      const pixel = stack[--top], o = pixel * 4;
      data[o] = color[0]; data[o + 1] = color[1]; data[o + 2] = color[2]; data[o + 3] = color[3];
      const px = pixel % W, py = (pixel / W) | 0;
      if (px) enqueue(pixel - 1); if (px < W - 1) enqueue(pixel + 1); if (py) enqueue(pixel - W); if (py < H - 1) enqueue(pixel + W);
    }
      if (state.sampleAllLayers) {
        const filled = layer.ctx.getImageData(0, 0, W, H);
        for (let pixel = 0; pixel < W * H; pixel++) if (visited[pixel] === 2) { const offset = pixel * 4; filled.data[offset] = color[0]; filled.data[offset + 1] = color[1]; filled.data[offset + 2] = color[2]; filled.data[offset + 3] = color[3]; }
        layer.ctx.putImageData(filled, 0, 0);
      } else layer.ctx.putImageData(image, 0, 0);
      onContentChanged(layer);
  }
  function sampleColor(x, y) {
    const composite = compositeCanvas();
    const ctx = composite.getContext('2d', { willReadFrequently: true });
    const d = ctx.getImageData(Math.max(0, Math.min(W - 1, Math.floor(x))), Math.max(0, Math.min(H - 1, Math.floor(y))), 1, 1).data;
    if (d[3]) setColor(`#${[d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`);
  }
  function commitPathSelection(points) {
    if (!points || points.length < 3) { toastStatus('套索至少需要三个不同的点'); cancelSelection(); return; }
    state.selectionPoints = points.map(point => ({ x: Math.max(0, Math.min(W, point.x)), y: Math.max(0, Math.min(H, point.y)) }));
    state.selectedRect = boundsForPoints(state.selectionPoints); state.polygonPoints = null; $('finishPolygonBtn').hidden = true; drawSelectionOverlay();
  }
  function drawPolygonPreview(current = null) {
    clearOverlay(); const points = state.polygonPoints || []; if (!points.length) return;
    const ctx = els.overlay.getContext('2d'); ctx.save(); ctx.strokeStyle = '#478d72'; ctx.fillStyle = 'rgba(62,125,103,.08)'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); points.slice(1).forEach(point => ctx.lineTo(point.x, point.y));
    if (current) ctx.lineTo(current.x, current.y); ctx.stroke(); ctx.setLineDash([]);
    points.forEach(point => { ctx.beginPath(); ctx.arc(point.x, point.y, 3, 0, Math.PI * 2); ctx.fill(); }); ctx.restore();
    $('finishPolygonBtn').hidden = points.length < 3;
  }
  function drawPolygonPreviewForLasso(drawing) {
    clearOverlay(); const points = drawing?.points || []; if (!points.length) return;
    const ctx = els.overlay.getContext('2d'); ctx.save(); ctx.strokeStyle = '#478d72'; ctx.lineWidth = 2; ctx.setLineDash([7, 5]);
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y); points.slice(1).forEach(point => ctx.lineTo(point.x, point.y));
    const current = drawing.current || points[points.length - 1]; ctx.lineTo(current.x, current.y); ctx.stroke(); ctx.restore(); $('finishPolygonBtn').hidden = true;
  }
  function addPolygonPoint(event, point) {
    if (!state.polygonPoints) state.polygonPoints = [];
    const points = state.polygonPoints, tolerance = 18 / Math.max(.05, els.artboard.getBoundingClientRect().width / W);
    if (points.length >= 3 && Math.hypot(points[0].x - point.x, points[0].y - point.y) <= tolerance) { finishPolygonSelection(); return; }
    if (points.length < 2000) points.push(point);
    state.drawing = { id: event.pointerId, tool: 'polygonPoint', current: point }; drawPolygonPreview(point);
  }
  function finishPolygonSelection() {
    if (state.drawing?.tool === 'polygonPoint') state.drawing = null;
    if (state.polygonPoints?.length >= 3) commitPathSelection(state.polygonPoints); else { toastStatus('多边形至少需要三个顶点'); drawPolygonPreview(); }
  }
  function beginOperation(event) {
    const point = pointFromEvent(event); let layer = activeLayer();
    els.cursor.textContent = `${Math.round(point.x)} × ${Math.round(point.y)} px`;
    if (state.tool === 'text') { beginTextGesture(event, point); return; }
    if (layer?.textData && ['brush', 'eraser', 'line', 'rect', 'ellipse', 'fill', 'liquify'].includes(state.tool)) {
      layer = addLayer(`图层 ${state.layers.length + 1}`); if (!layer) return;
      toastStatus('已新建普通图层，文字仍保持可编辑');
    } else if (layer?.textData && ['select', 'lasso', 'polygon'].includes(state.tool)) {
      toastStatus('文字图层请用文字工具变换；像素选区请先新建普通图层'); return;
    }
    if (state.tool === 'pan' || state.spaceDown || event.button === 1) { state.panDrag = { id: event.pointerId, start: cssPoint(event), panX: state.panX, panY: state.panY }; els.viewport.style.cursor = 'grabbing'; return; }
    if (state.tool === 'eyedrop') { sampleColor(point.x, point.y); return; }
    if (state.tool === 'fill') { pushUndo(layer); floodFill(point.x, point.y); return; }
    if (state.tool === 'liquify') {
      if (W * H > 5_000_000) { toastStatus('画布超过 500 万像素，液化笔刷已停用以保护设备内存'); return; }
      const history = pushUndo(layer); if (!history) { toastStatus('无法为液化笔触创建撤销记录'); return; }
      updateLiquifyCursor(point); state.drawing = { id: event.pointerId, current: point, tool: 'liquify', layer, history, changed: false }; return;
    }
    if (state.tool === 'lasso') { cancelSelection(); state.drawing = { id: event.pointerId, tool: 'lasso', points: [point] }; drawPolygonPreviewForLasso(state.drawing); return; }
    if (state.tool === 'polygon') { addPolygonPoint(event, point); return; }
    if (state.tool === 'select') {
      if (state.selectedRect) {
        const handle = selectionHandleAt(point);
        if (handle || pointInsideSelection(point)) { beginSelectionTransform(event, point, handle || 'move'); return; }
        cancelSelection();
      }
      state.drawing = { id: event.pointerId, start: point, tool: 'select' }; paintSelection(point, point); return;
    }
    if (['line', 'rect', 'ellipse'].includes(state.tool)) { pushUndo(layer); state.drawing = { id: event.pointerId, start: point, current: point, tool: state.tool }; drawShape(els.overlay.getContext('2d'), state.tool, point, point, true); return; }
    const maskMode = state.editingMask && ['brush', 'eraser'].includes(state.tool);
    if (maskMode && !layer.maskCanvas) { toastStatus('当前图层没有蒙版'); state.editingMask = false; return; }
    const targetCtx = maskMode ? layer.maskCanvas.getContext('2d', { willReadFrequently: true }) : layer.ctx;
    const history = pushUndo(layer, maskMode ? 'mask' : 'pixels'); if (!history) return;
    const pressure = pointerPressure(event); state.drawing = { id: event.pointerId, current: point, currentPressure: pressure, stabilization: state.stabilization, tool: state.tool, layer, mask: maskMode };
    withSymmetry(targetCtx, () => drawSegment(targetCtx, point, point, state.tool, pressure, maskMode));
    if (maskMode && layer.maskEnabled) layerDisplayCanvas(layer);
  }
  function moveOperation(event) {
    const point = pointFromEvent(event);
    els.cursor.textContent = `${Math.round(point.x)} × ${Math.round(point.y)} px`;
    if (state.gesture && state.pointers.size >= 2) {
      const pts = [...state.pointers.values()]; const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y); const centerX = (pts[0].x + pts[1].x) / 2, centerY = (pts[0].y + pts[1].y) / 2;
      state.zoom = Math.max(.25, Math.min(4, state.gesture.zoom * dist / Math.max(1, state.gesture.distance)));
      state.panX = state.gesture.panX + centerX - state.gesture.centerX; state.panY = state.gesture.panY + centerY - state.gesture.centerY; applyView(); return;
    }
    if (state.panDrag?.id === event.pointerId) { const p = cssPoint(event); state.panX = state.panDrag.panX + p.x - state.panDrag.start.x; state.panY = state.panDrag.panY + p.y - state.panDrag.start.y; applyView(); return; }
    if (state.textGesture?.id === event.pointerId) { updateTextGesture(point); return; }
    const drawing = state.drawing; if (!drawing || drawing.id !== event.pointerId) return;
    if (drawing.tool === 'select') { paintSelection(drawing.start, point); return; }
    if (drawing.tool === 'lasso') {
      const last = drawing.points[drawing.points.length - 1];
      if (drawing.points.length < 2000 && Math.hypot(last.x - point.x, last.y - point.y) >= 1.2) drawing.points.push(point);
      drawing.current = point; drawPolygonPreviewForLasso(drawing); return;
    }
    if (drawing.tool === 'polygonPoint') { drawing.current = point; drawPolygonPreview(point); return; }
    if (drawing.tool === 'transform') { updateSelectionTransform(point); return; }
    if (drawing.tool === 'liquify') { moveLiquifyDrawing(drawing, point); updateLiquifyCursor(point); return; }
    if (['line', 'rect', 'ellipse'].includes(drawing.tool)) { drawing.current = constrainedShapeEnd(drawing.start, point, drawing.tool, event.shiftKey); clearOverlay(); drawShape(els.overlay.getContext('2d'), drawing.tool, drawing.start, drawing.current, true); return; }
    const layer = drawing.layer || activeLayer(); if (!layer) return;
    const pressure = pointerPressure(event), segmentPressure = pressureBetween(drawing.currentPressure ?? null, pressure);
    const strokePoint = stabilizedPoint(drawing, point);
    const targetCtx = drawing.mask ? layer.maskCanvas.getContext('2d', { willReadFrequently: true }) : layer.ctx;
    withSymmetry(targetCtx, () => drawSegment(targetCtx, drawing.current, strokePoint, drawing.tool, segmentPressure, drawing.mask)); drawing.current = strokePoint; drawing.currentPressure = pressure;
    if (drawing.mask && layer.maskEnabled) layerDisplayCanvas(layer);
  }
  function finishOperation(event) {
    if (state.pointers.size >= 2) { state.gesture = null; state.pointers.delete(event.pointerId); return; }
    if (state.panDrag?.id === event.pointerId) { state.panDrag = null; els.viewport.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; return; }
    if (state.textGesture?.id === event.pointerId) { updateTextGesture(pointFromEvent(event)); finishTextGesture(); state.pointers.delete(event.pointerId); return; }
    const drawing = state.drawing; if (!drawing || drawing.id !== event.pointerId) { state.pointers.delete(event.pointerId); return; }
    const point = pointFromEvent(event), layer = drawing.layer || activeLayer();
    if (['line', 'rect', 'ellipse'].includes(drawing.tool)) { const end = constrainedShapeEnd(drawing.start, point, drawing.tool, event.shiftKey); clearOverlay(); drawShape(layer.ctx, drawing.tool, drawing.start, end, false); onContentChanged(layer); }
    else if (drawing.tool === 'lasso') { if (drawing.points.length >= 3) commitPathSelection(drawing.points); else cancelSelection(); }
    else if (drawing.tool === 'polygonPoint') { drawPolygonPreview(); }
    else if (drawing.tool === 'select') {
      paintSelection(drawing.start, point);
      if (!state.selectedRect || state.selectedRect.w < 2 || state.selectedRect.h < 2) cancelSelection();
      else { const r = state.selectedRect, x = Math.floor(r.x), y = Math.floor(r.y); state.selectedRect = { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y }; drawSelectionOverlay(); }
    }
    else if (drawing.tool === 'transform') { updateSelectionTransform(point); commitSelectionTransform(); }
    else if (drawing.tool === 'liquify') finishLiquifyDrawing(drawing, point);
    else if (['brush', 'eraser'].includes(drawing.tool)) {
      const pressure = pointerPressure(event), segmentPressure = pressureBetween(drawing.currentPressure ?? null, pressure);
      const targetCtx = drawing.mask ? layer.maskCanvas.getContext('2d', { willReadFrequently: true }) : layer.ctx;
      if (Math.hypot(point.x - drawing.current.x, point.y - drawing.current.y) > .1) withSymmetry(targetCtx, () => drawSegment(targetCtx, drawing.current, point, drawing.tool, segmentPressure, drawing.mask));
      onContentChanged(layer, drawing.mask ? 'mask' : 'pixels');
    }
    state.drawing = null; state.pointers.delete(event.pointerId);
  }
  function finishDrawingForGesture() {
    if (state.textGesture) finishTextGesture();
    const drawing = state.drawing; if (!drawing) return;
    const layer = drawing.layer || activeLayer();
    if (['line', 'rect', 'ellipse'].includes(drawing.tool) && layer) {
      clearOverlay(); drawShape(layer.ctx, drawing.tool, drawing.start, drawing.current || drawing.start, false); onContentChanged(layer);
    } else if (drawing.tool === 'transform') commitSelectionTransform();
    else if (drawing.tool === 'liquify') finishLiquifyDrawing(drawing);
    else if (drawing.tool === 'lasso') commitPathSelection(drawing.points);
    else if (drawing.tool === 'polygonPoint') drawPolygonPreview();
    else if (['brush', 'eraser'].includes(drawing.tool) && layer) onContentChanged(layer, drawing.mask ? 'mask' : 'pixels');
    state.drawing = null;
  }
  els.viewport.addEventListener('pointerdown', event => {
    if (event.button === 2 || event.target.closest('button')) return; event.preventDefault();
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { els.viewport.setPointerCapture(event.pointerId); } catch (_) {}
    if (state.pointers.size === 2) {
      finishDrawingForGesture();
      const pts = [...state.pointers.values()]; state.gesture = { distance: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), centerX: (pts[0].x + pts[1].x) / 2, centerY: (pts[0].y + pts[1].y) / 2, zoom: state.zoom, panX: state.panX, panY: state.panY };
      return;
    }
    if (state.pointers.size === 1) beginOperation(event);
  });
  els.viewport.addEventListener('pointermove', event => {
    if (state.tool === 'liquify') updateLiquifyCursor(pointFromEvent(event));
    if (!state.pointers.has(event.pointerId)) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) { state.pointers.set(sample.pointerId, { x: sample.clientX, y: sample.clientY }); moveOperation(sample); }
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => els.viewport.addEventListener(type, finishOperation));
  els.viewport.addEventListener('contextmenu', event => event.preventDefault());

  const canvasFilterSupported = (() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    if (!('filter' in ctx)) return false;
    ctx.filter = 'brightness(0%)'; ctx.fillStyle = 'rgb(255,0,0)'; ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[0] === 0;
  })();
  function softwareFilter(source, adjustments) {
    const a = normalizeAdjustments(adjustments);
    if (a.brightness === 100 && a.contrast === 100 && a.saturation === 100 && a.hue === 0 && a.blur === 0) return source;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(source, 0, 0);
    const image = ctx.getImageData(0, 0, W, H), data = image.data;
    const brightness = a.brightness / 100, contrast = a.contrast / 100, saturation = a.saturation / 100;
    const angle = a.hue * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
    const clamp = v => Math.max(0, Math.min(255, v));
    for (let i = 0; i < data.length; i += 4) {
      let r = clamp((data[i] * brightness - 127.5) * contrast + 127.5);
      let g = clamp((data[i + 1] * brightness - 127.5) * contrast + 127.5);
      let b = clamp((data[i + 2] * brightness - 127.5) * contrast + 127.5);
      const light = .213 * r + .715 * g + .072 * b;
      r = clamp(light + saturation * (r - light)); g = clamp(light + saturation * (g - light)); b = clamp(light + saturation * (b - light));
      data[i] = clamp((.213 + cos * .787 - sin * .213) * r + (.715 - cos * .715 - sin * .715) * g + (.072 - cos * .072 + sin * .928) * b);
      data[i + 1] = clamp((.213 - cos * .213 + sin * .143) * r + (.715 + cos * .285 + sin * .140) * g + (.072 - cos * .072 - sin * .283) * b);
      data[i + 2] = clamp((.213 - cos * .213 - sin * .787) * r + (.715 - cos * .715 + sin * .715) * g + (.072 + cos * .928 + sin * .072) * b);
    }
    if (a.blur > 0) {
      // Three separable box passes approximate a Gaussian on premultiplied color.
      const radius = Math.max(1, Math.round(a.blur)), diameter = radius * 2 + 1;
      const tmp = new Uint8ClampedArray(data.length);
      for (let i = 0; i < data.length; i += 4) { const alpha = data[i + 3] / 255; data[i] *= alpha; data[i + 1] *= alpha; data[i + 2] *= alpha; }
      for (let pass = 0; pass < 3; pass++) {
        for (let y = 0; y < H; y++) for (let channel = 0; channel < 4; channel++) {
          let sum = 0;
          for (let x = 0; x <= radius && x < W; x++) sum += data[(y * W + x) * 4 + channel];
          for (let x = 0; x < W; x++) {
            tmp[(y * W + x) * 4 + channel] = sum / diameter;
            const remove = x - radius, add = x + radius + 1;
            if (remove >= 0) sum -= data[(y * W + remove) * 4 + channel];
            if (add < W) sum += data[(y * W + add) * 4 + channel];
          }
        }
        for (let x = 0; x < W; x++) for (let channel = 0; channel < 4; channel++) {
          let sum = 0;
          for (let y = 0; y <= radius && y < H; y++) sum += tmp[(y * W + x) * 4 + channel];
          for (let y = 0; y < H; y++) {
            data[(y * W + x) * 4 + channel] = sum / diameter;
            const remove = y - radius, add = y + radius + 1;
            if (remove >= 0) sum -= tmp[(remove * W + x) * 4 + channel];
            if (add < H) sum += tmp[(add * W + x) * 4 + channel];
          }
        }
      }
      for (let i = 0; i < data.length; i += 4) if (data[i + 3]) {
        const factor = 255 / data[i + 3]; data[i] *= factor; data[i + 1] *= factor; data[i + 2] *= factor;
      }
    }
    ctx.putImageData(image, 0, 0); return canvas;
  }
  function compositeCanvas(frameOverride = null, overrideLayerId = null) {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const ctx = canvas.getContext('2d');
    state.layers.forEach(layer => {
      if (!isLayerVisible(layer)) return;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = BLEND_MODES.includes(layer.blendMode) ? layer.blendMode : 'source-over';
      const originalSource = frameOverride && layer.id === overrideLayerId ? frameOverride : layer.canvas;
      const source = layerSourceWithMask(layer, originalSource);
      if (canvasFilterSupported) { ctx.filter = layerFilter(layer.adjustments); ctx.drawImage(source, 0, 0); }
      else ctx.drawImage(softwareFilter(source, layer.adjustments), 0, 0);
    });
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none'; return canvas;
  }
  function exportPng() {
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 1)) return toastStatus('PNG 合成预览会超过内存保护上限，请减少图层或缩小画布');
    compositeCanvas().toBlob(blob => {
      if (!blob) return toastStatus('导出失败');
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${(els.project.value || '墨屿作品').replace(/[\\/:*?"<>|]/g, '_')}.png`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1500); toastStatus('PNG 已导出');
    }, 'image/png');
  }
  function encodeGifLzw(indices) {
    const output = [], dictionary = new Map(); let codeSize = 9, nextCode = 258, accumulator = 0, bitCount = 0;
    const writeCode = code => {
      accumulator |= code << bitCount; bitCount += codeSize;
      while (bitCount >= 8) { output.push(accumulator & 255); accumulator >>>= 8; bitCount -= 8; }
    };
    writeCode(256);
    if (!indices.length) { writeCode(257); if (bitCount) output.push(accumulator & 255); return Uint8Array.from(output); }
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const symbol = indices[i], key = (prefix << 8) | symbol;
      if (dictionary.has(key)) { prefix = dictionary.get(key); continue; }
      writeCode(prefix);
      if (nextCode < 4096) {
        dictionary.set(key, nextCode++);
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else { writeCode(256); dictionary.clear(); codeSize = 9; nextCode = 258; }
      prefix = symbol;
    }
    writeCode(prefix); writeCode(257); if (bitCount) output.push(accumulator & 255);
    return Uint8Array.from(output);
  }
  async function exportGif() {
    if (state.playing) stopPlayback();
    if (state.frameBusy) { toastStatus('动画帧正在切换，请稍后再试'); return; }
    if (state.frames.length < 2) { toastStatus('至少添加两帧才能导出 GIF'); return; }
    if (W * H * state.frames.length > 6_000_000) { toastStatus('GIF 导出像素总量上限为 600 万，请减少帧数或画布尺寸'); return; }
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 2)) { toastStatus('GIF 临时合成画布会超过内存保护上限，请减少图层或帧数'); return; }
    const button = $('exportGifBtn'); button.disabled = true; toastStatus('正在编码 GIF…');
    try {
      saveFrameCurrent();
      const bytes = [], push = value => bytes.push(value & 255), word = value => { push(value); push(value >> 8); };
      const ascii = value => { for (const char of value) push(char.charCodeAt(0)); };
      ascii('GIF89a'); word(W); word(H); push(0xf7); push(0); push(0);
      push(0); push(0); push(0);
      for (let q = 0; q < 255; q++) {
        if (q === 254) { push(255); push(255); push(255); continue; }
        const r = (q >> 5) & 7, g = (q >> 2) & 7, b = q & 3;
        push(Math.round(r * 255 / 7)); push(Math.round(g * 255 / 7)); push(Math.round(b * 255 / 3));
      }
      ascii('!\xff\x0bNETSCAPE2.0\x03\x01\x00\x00\x00');
      const frameCanvas = document.createElement('canvas'); frameCanvas.width = W; frameCanvas.height = H;
      const delay = Math.max(2, Math.round(100 / Number($('fpsSelect').value || 4)));
      for (let index = 0; index < state.frames.length; index++) {
        await loadDataUrlToCanvas(state.frames[index].src, frameCanvas);
        const composite = compositeCanvas(frameCanvas, state.animLayerId);
        const rgba = composite.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        const indices = new Uint8Array(W * H);
        for (let pixel = 0, offset = 0; pixel < indices.length; pixel++, offset += 4) {
          if (rgba[offset + 3] < 128) { indices[pixel] = 0; continue; }
          let quantized = ((rgba[offset] >> 5) << 5) | ((rgba[offset + 1] >> 5) << 2) | (rgba[offset + 2] >> 6);
          if (quantized === 255) quantized = 254;
          indices[pixel] = quantized + 1;
        }
        push(0x21); push(0xf9); push(4); push(9); word(delay); push(0); push(0);
        push(0x2c); word(0); word(0); word(W); word(H); push(0);
        push(8);
        const compressed = encodeGifLzw(indices);
        for (let offset = 0; offset < compressed.length;) {
          const length = Math.min(255, compressed.length - offset); push(length);
          for (let i = 0; i < length; i++) push(compressed[offset + i]);
          offset += length;
        }
        push(0);
      }
      push(0x3b);
      const blob = new Blob([Uint8Array.from(bytes)], { type: 'image/gif' });
      const link = document.createElement('a'), url = URL.createObjectURL(blob);
      link.href = url; link.download = `${(els.project.value || '墨屿作品').replace(/[\\/:*?"<>|]/g, '_')}.gif`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
      toastStatus('GIF 已导出');
    } catch (err) { console.warn('GIF 导出失败', err); toastStatus('GIF 导出失败，请减少画布尺寸或帧数'); }
    finally { renderLayers(); button.disabled = false; }
  }
  function exportProject() {
    try {
      if (maskSurfaceCount() * W * H > 40_000_000) return toastStatus('工程像素总量超过导出上限，请减少图层、蒙版或帧数');
      saveFrameCurrent();
      const project = {
        format: 'moyu-artboard', version: 4, title: els.project.value || '未命名作品', width: W, height: H,
        color: state.color, size: state.size, opacity: state.opacity, brushPreset: state.brushPreset, pixelMode: state.pixelMode,
        stabilization: state.stabilization, pressureSensitivity: state.pressureSensitivity,
        liquifyRadius: state.liquifyRadius, liquifyStrength: state.liquifyStrength,
        symmetry: state.symmetry, shapeStyle: state.shapeStyle, fillTolerance: state.fillTolerance, sampleAllLayers: state.sampleAllLayers,
        activeId: state.activeId, animLayerId: state.animLayerId, frameIndex: state.frameIndex, fps: Number($('fpsSelect').value),
        groups: state.groups.map(group => ({ ...group })),
        layers: state.layers.map(layer => ({ id: layer.id, name: layer.name, groupId: layer.groupId || null, opacity: layer.opacity, visible: layer.visible, blendMode: layer.blendMode, adjustments: normalizeAdjustments(layer.adjustments), textData: layer.textData ? { ...layer.textData } : null, maskEnabled: layer.maskEnabled, mask: layer.maskCanvas?.toDataURL('image/png') || null, image: layer.canvas.toDataURL('image/png') })),
        frames: state.frames.map(frame => ({ src: frame.src })), exportedAt: new Date().toISOString(),
      };
      const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
      if (blob.size > 80 * 1024 * 1024) return toastStatus('工程文件超过 80 MB，请减少图层或动画帧后再导出');
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `${(project.title || '墨屿作品').replace(/[\\/:*?"<>|]/g, '_')}.moyu`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 2500); toastStatus('可编辑工程已导出');
    } catch (err) { console.warn('工程导出失败', err); toastStatus('工程导出失败，请先关闭部分图层或帧'); }
  }
  function psdName() { return (els.project.value || '墨屿作品').replace(/[\\/:*?"<>|]/g, '_'); }
  function exportPsdFallback(reason) {
    if (!withinSurfaceBudget(W, H, maskSurfaceCount() + 1)) { toastStatus(`PSD 无法写入：${reason}。合成 PNG 也超过内存保护上限，请减少图层或缩小画布。`, 9000); return; }
    try {
      compositeCanvas().toBlob(blob => {
        if (!blob) { toastStatus(`PSD 无法写入：${reason}。请先用“导出 PNG”保存合成图。`, 9000); return; }
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = `${psdName()}-合成备份.png`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
        toastStatus(`PSD 无法写入：${reason}。已导出合成 PNG 作为完整画面备份。`, 9000);
      }, 'image/png');
    } catch (err) { console.warn('PSD 合成备份失败', err); toastStatus('PSD 与合成 PNG 均未能导出；请减小画布或关闭部分图层。', 9000); }
  }
  function rasterizeLayerForPsd(layer, applyMask = true) {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const source = applyMask ? layerSourceWithMask(layer, layer.canvas) : layer.canvas;
    if (canvasFilterSupported) { ctx.filter = layerFilter(layer.adjustments); ctx.drawImage(source, 0, 0); ctx.filter = 'none'; }
    else ctx.drawImage(softwareFilter(source, layer.adjustments), 0, 0);
    return canvas;
  }
  function maskCanvasForPsd(source) {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const sourceData = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const image = ctx.createImageData(W, H);
    for (let i = 0; i < sourceData.length; i += 4) {
      const value = sourceData[i + 3];
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }
  function exportPsd() {
    const animated = state.frames.length > 1;
    const adjusted = state.layers.some(layer => {
      const a = normalizeAdjustments(layer.adjustments);
      return a.brightness !== 100 || a.contrast !== 100 || a.saturation !== 100 || a.hue !== 0 || a.blur !== 0;
    });
    const masks = state.layers.some(layer => layer.maskCanvas);
    const needsComposite = animated || adjusted;
    const maskCount = state.layers.filter(layer => layer.maskCanvas).length;
    const renderCacheCount = state.layers.filter(layer => layer.maskCanvas && layer.maskEnabled).length;
    if (!withinSurfaceBudget(W, H, state.layers.length * 2 + maskCount * 2 + renderCacheCount + 1)) return exportPsdFallback('图层、蒙版、渲染缓存与 PSD 临时预览总像素超过安全上限');
    try {
      saveFrameCurrent();
      const composite = compositeCanvas();
      const layerNode = (layer, preserveMask) => {
        const node = {
          name: layer.name || '图层', canvas: rasterizeLayerForPsd(layer, !(preserveMask && layer.maskCanvas)), left: 0, top: 0,
          opacity: layer.opacity, hidden: !layer.visible, blendMode: layer.blendMode === 'source-over' ? 'normal' : layer.blendMode.replaceAll('-', ' '),
        };
        if (preserveMask && layer.maskCanvas) node.mask = { canvas: maskCanvasForPsd(layer.maskCanvas), left: 0, top: 0, right: W, bottom: H, defaultColor: 255, disabled: !layer.maskEnabled, positionRelativeToLayer: false, fromVectorData: false };
        return node;
      };
      const buildChildren = (preserveMasks, includeBackup) => {
        const children = layerUnits().slice().reverse().map(unit => unit.type === 'layer'
          ? layerNode(unit.layer, preserveMasks)
          : { name: unit.group.name || '图层组', children: [...unit.layers].reverse().map(layer => layerNode(layer, preserveMasks)), hidden: !unit.group.visible, opened: !unit.group.collapsed, blendMode: 'pass through', opacity: 1 });
        if (includeBackup) children.unshift({ name: '合成预览 · 外观备份（默认隐藏）', canvas: composite, left: 0, top: 0, hidden: true, opacity: 1, blendMode: 'normal' });
        return children;
      };
      let buffer;
      try {
        buffer = window.agPsd.writePsd({ width: W, height: H, bitsPerChannel: 8, colorMode: 3, children: buildChildren(true, needsComposite), canvas: composite }, { noBackground: true });
      } catch (maskErr) {
        if (!masks) throw maskErr;
        console.warn('PSD 蒙版通道写入失败，改用栅格化图层和隐藏合成备份', maskErr);
        try { buffer = window.agPsd.writePsd({ width: W, height: H, bitsPerChannel: 8, colorMode: 3, children: buildChildren(false, true), canvas: composite }, { noBackground: true }); }
        catch (fallbackErr) { throw new Error(`可编辑蒙版和隐藏合成备份均无法写入：${fallbackErr?.message || maskErr?.message || '未知错误'}`); }
        const blob = new Blob([buffer], { type: 'application/octet-stream' }), url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url; link.download = `${psdName()}.psd`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
        toastStatus('警告：PSD 未能写入可编辑蒙版，已改为栅格化图层并附隐藏合成备份；请同时导出 .moyu 工程保留完整可编辑蒙版。', 10000);
        return;
      }
      const blob = new Blob([buffer], { type: 'application/octet-stream' }), url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `${psdName()}.psd`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      const notes = [];
      if (animated) notes.push('PSD 不保存动画帧，仅导出当前帧');
      if (adjusted) notes.push('非破坏性调整已栅格化');
      if (masks) notes.push('图层蒙版以可编辑的 PSD 位图蒙版保存');
      if (needsComposite) notes.push('已附隐藏的合成预览备份层');
      toastStatus(notes.length ? `PSD 已导出；${notes.join('；')}。` : 'PSD 已导出：普通像素图层、图层组和基础混合模式已保留。', 8500);
    } catch (err) { console.warn('PSD 导出失败', err); exportPsdFallback(err?.message || '当前文档包含无法写入的内容'); }
  }
  function psdMaskIssue(node, requirePixels = false) {
    const mask = node.mask;
    if (!mask) return null;
    if (node.realMask || node.vectorMask || node.filterMask || node.filterEffectsMasks || node.userMask) return '附加、矢量或效果蒙版';
    if (mask.fromVectorData) return '矢量生成的蒙版';
    if (mask.userMaskDensity !== undefined && mask.userMaskDensity !== 1) return '带密度设置的蒙版';
    if (mask.userMaskFeather !== undefined && mask.userMaskFeather !== 0) return '带羽化设置的蒙版';
    if (mask.vectorMaskDensity !== undefined || mask.vectorMaskFeather !== undefined) return '带矢量蒙版参数';
    if (![0, 255].includes(Number(mask.defaultColor ?? 255))) return '使用非标准背景值的蒙版';
    if (requirePixels && (!mask.canvas || !mask.canvas.width || !mask.canvas.height)) return '蒙版像素数据缺失';
    return null;
  }
  function appMaskFromPsd(node, width, height) {
    const mask = node.mask, source = mask?.canvas;
    if (!source) return null;
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const defaultValue = Number(mask.defaultColor ?? 255), background = ctx.createImageData(width, height);
    for (let i = 0; i < background.data.length; i += 4) { background.data[i] = background.data[i + 1] = background.data[i + 2] = 255; background.data[i + 3] = defaultValue; }
    ctx.putImageData(background, 0, 0);
    const sourceData = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height).data;
    const converted = ctx.createImageData(source.width, source.height);
    for (let i = 0; i < sourceData.length; i += 4) {
      const value = sourceData[i];
      converted.data[i] = converted.data[i + 1] = converted.data[i + 2] = 255;
      converted.data[i + 3] = value;
    }
    const left = Number(mask.left || 0) + (mask.positionRelativeToLayer ? Number(node.left || 0) : 0);
    const top = Number(mask.top || 0) + (mask.positionRelativeToLayer ? Number(node.top || 0) : 0);
    ctx.putImageData(converted, left, top);
    return canvas;
  }
  function inspectPsdCompatibility(nodes, width, height, colorMode, bitsPerChannel, requireMaskPixels = false) {
    const issues = [], supportedBlendModes = new Set(Object.keys(PSD_BLEND_TO_APP)); let leafCount = 0, maskCount = 0, enabledMaskCount = 0;
    if (colorMode !== 3) issues.push('非 RGB 色彩模式');
    if (bitsPerChannel !== 8) issues.push('非 8 位色深');
    const inspect = (items, depth = 0) => {
      for (const node of items || []) {
        if (Array.isArray(node.children)) {
          if (depth > 0) issues.push('嵌套图层组');
          if ((node.blendMode || 'pass through') !== 'pass through' || Number(node.opacity ?? 1) !== 1) issues.push('带混合或透明度的复杂图层组');
          if (['mask', 'userMask', 'vectorMask', 'filterMask', 'realMask', 'effects', 'filterEffectsMasks', 'adjustment'].some(key => key in node)) issues.push('图层组蒙版或效果');
          inspect(node.children, depth + 1);
          continue;
        }
        leafCount++;
        if (['text', 'vectorFill', 'vectorStroke', 'vectorMask', 'placedLayer', 'adjustment', 'userMask', 'filterMask', 'realMask', 'effects', 'filterEffectsMasks'].some(key => key in node)) issues.push('文字、矢量、智能对象、附加蒙版或图层效果');
        if (node.mask) {
          maskCount++;
          if (!node.mask.disabled) enabledMaskCount++;
          const maskIssue = psdMaskIssue(node, requireMaskPixels);
          if (maskIssue) issues.push(maskIssue);
        }
        if (node.clipping) issues.push('剪贴图层');
        if (!supportedBlendModes.has(node.blendMode || 'normal')) issues.push(`不支持的混合模式：${node.blendMode}`);
      }
    };
    inspect(nodes);
    if (!leafCount) issues.push('没有普通像素图层');
    if (leafCount > 40) issues.push('图层超过 40 层');
    if (width * height * (leafCount + maskCount + enabledMaskCount + 1) > 40_000_000) issues.push('图层、蒙版和合成预览超过设备安全上限');
    return [...new Set(issues)];
  }
  async function importPsd(file) {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) { toastStatus('PSD 文件超过 100 MB，无法在本机安全导入'); return; }
    if (!window.confirm('导入 PSD 会替换当前画布。普通 RGB 像素图层和标准位图蒙版可分层导入；矢量/羽化等复杂蒙版、文字或复杂混合效果会以合成画面导入。继续吗？')) return;
    try {
      if (!window.agPsd?.readPsd) throw new Error('PSD 组件未能加载；请联网打开一次页面后再试');
      const buffer = await file.arrayBuffer(), memoryLimit = 256 * 1024 * 1024;
      let psd = window.agPsd.readPsd(buffer, { skipLayerImageData: true, totalMemoryLimit: memoryLimit });
      const width = Number(psd.width), height = Number(psd.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 4096 || height > 4096) throw new Error('PSD 尺寸须在 64–4096 像素之间');
      let issues = inspectPsdCompatibility(psd.children, width, height, psd.colorMode, psd.bitsPerChannel);
      if (state.savePromise) await state.savePromise;
      if (!issues.length) {
        try {
          psd = window.agPsd.readPsd(buffer, { totalMemoryLimit: memoryLimit });
          issues = inspectPsdCompatibility(psd.children, width, height, psd.colorMode, psd.bitsPerChannel, true);
        }
        catch (err) { issues = ['分层图像超过本机内存预算']; console.warn('PSD 分层读取回退为合成图', err); }
      }
      if (issues.length && !psd.canvas) {
        try { psd = window.agPsd.readPsd(buffer, { totalMemoryLimit: memoryLimit }); }
        catch (err) { throw new Error('该 PSD 缺少可读取的合成预览，或文件过大；请先在原绘图软件中另存为带合成预览的 RGB PSD'); }
      }
      if (issues.length && !psd.canvas) throw new Error('PSD 不含可用合成预览，无法安全导入');
      const groups = [], layers = [], createLayer = (name, id, groupId, meta, sourceCanvas = null) => {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; canvas.className = 'layer-canvas'; canvas.setAttribute('aria-hidden', 'true');
        if (sourceCanvas) canvas.getContext('2d', { willReadFrequently: true }).drawImage(sourceCanvas, Number(meta?.left) || 0, Number(meta?.top) || 0);
        return { id, name: String(name || `图层 ${layers.length + 1}`).slice(0, 80), groupId, canvas, renderCanvas: null, maskCanvas: meta?.mask ? appMaskFromPsd(meta, width, height) : null, maskEnabled: meta?.mask?.disabled !== true, ctx: canvas.getContext('2d', { willReadFrequently: true }), visible: meta?.hidden !== true, opacity: Math.max(0, Math.min(1, Number(meta?.opacity ?? 1))), blendMode: PSD_BLEND_TO_APP[meta?.blendMode || 'normal'] || 'source-over', adjustments: defaultAdjustments(), undo: [], redo: [] };
      };
      if (issues.length) layers.push(createLayer('PSD 合成预览（已展平）', `psd-flat-${Date.now()}`, null, {}, psd.canvas));
      else {
        let groupIndex = 0, layerIndex = 0;
        const readNodes = async (nodes, depth = 0, parentGroup = null) => {
          for (const node of [...(nodes || [])].reverse()) {
            if (Array.isArray(node.children)) {
              const id = `psd-group-${Date.now()}-${++groupIndex}`;
              groups.push({ id, name: String(node.name || 'PSD 图层组').slice(0, 24), visible: node.hidden !== true, collapsed: node.opened === false });
              await readNodes(node.children, depth + 1, id); continue;
            }
            const layer = createLayer(node.name, `psd-layer-${Date.now()}-${++layerIndex}`, parentGroup, node, node.canvas || null);
            layers.push(layer);
          }
        };
        await readNodes(psd.children);
        if (!layers.length) layers.push(createLayer('空白图层', `psd-layer-${Date.now()}-empty`, null, {}));
      }
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
      if (state.savePromise) await state.savePromise;
      if (state.playing) stopPlayback();
      const previousLayers = state.layers;
      setBackingDimensions(width, height); previousLayers.forEach(layer => { layer.canvas.remove(); releaseRenderCanvas(layer); });
      state.layers = layers; state.groups = groups; clearHistory(); state.activeId = layers[layers.length - 1].id; state.editingMask = false;
      state.frames = []; state.frameIndex = 0; state.animLayerId = null; $('fpsSelect').value = '4';
      els.project.value = String(file.name.replace(/\.psd$/i, '') || 'PSD 导入').slice(0, 40);
      cancelSelection(); renderLayers(); renderLayerList(); updateHistoryButtons(); renderFrames(); renderOnion(); updateToolStatus();
      els.hint.classList.add('hidden'); fitToScreen.resetView = true; fitToScreen(); state.dirty = false; scheduleSave();
      const importedMasks = layers.filter(layer => layer.maskCanvas).length;
      toastStatus(issues.length ? `PSD 已按合成预览展平导入：${issues.join('、')}；源图层结构不可编辑。` : `PSD 图层已导入：${layers.length} 层、${groups.length} 组${importedMasks ? `，含 ${importedMasks} 个可编辑位图蒙版` : ''}。`, issues.length ? 10000 : 5000);
    } catch (err) { console.warn('PSD 导入失败', err); toastStatus(err.message || 'PSD 文件无法打开', 9000); }
  }
  async function importProjectFile(file) {
    if (!file) return;
    if (file.size > 80 * 1024 * 1024) { toastStatus('工程文件超过 80 MB，无法在此浏览器打开'); return; }
    try {
      const project = JSON.parse(await file.text());
      if (project.format !== 'moyu-artboard' || ![1, 2, 3, 4].includes(project.version)) throw new Error('这不是受支持的墨屿工程文件');
      const width = Number(project.width), height = Number(project.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 64 || height < 64 || width > 4096 || height > 4096) throw new Error('工程画布尺寸无效');
      if (!Array.isArray(project.layers) || !project.layers.length || project.layers.length > 40) throw new Error('工程图层数量无效（最多支持 40 层）');
      if (!Array.isArray(project.frames) || project.frames.length > 100) throw new Error('工程动画帧数量无效（最多支持 100 帧）');
      const maskCount = project.layers.filter(layer => typeof layer.mask === 'string').length;
      const renderCacheCount = project.layers.filter(layer => typeof layer.mask === 'string' && layer.maskEnabled !== false).length;
      const importedSurfaceCount = project.layers.length + project.frames.length + maskCount + renderCacheCount;
      if (!withinSurfaceBudget(width, height, importedSurfaceCount)) throw new Error('工程总像素量超过安全上限，请先减少图层、蒙版、合成缓存、动画帧或画布尺寸');
      if (!project.layers.every(layer => typeof layer.image === 'string' && layer.image.startsWith('data:image/'))) throw new Error('工程中有图层图像缺失');
      if (!project.layers.every(layer => layer.mask == null || (typeof layer.mask === 'string' && layer.mask.startsWith('data:image/')))) throw new Error('工程中的图层蒙版数据无效');
      if (!project.frames.every(frame => typeof frame.src === 'string' && frame.src.startsWith('data:image/'))) throw new Error('工程中有动画帧图像缺失');
      if (!window.confirm('打开工程会替换当前画布内容。建议先导出当前工程备份。继续打开吗？')) return;
      if (state.savePromise) await state.savePromise;
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
      const groups = Array.isArray(project.groups) ? project.groups.filter(group => group && typeof group.id === 'string').slice(0, 40).map(group => ({ id: group.id.slice(0, 80), name: String(group.name || '图层组').slice(0, 24), visible: group.visible !== false, collapsed: Boolean(group.collapsed) })) : [];
      const layers = [];
      for (const meta of project.layers) {
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        canvas.className = 'layer-canvas'; canvas.setAttribute('aria-hidden', 'true');
        await loadDataUrlToCanvas(meta.image, canvas, width, height);
        const layer = { id: String(meta.id || `layer-import-${Date.now()}-${layers.length}`), name: String(meta.name || `图层 ${layers.length + 1}`).slice(0, 24), groupId: groups.some(group => group.id === meta.groupId) ? meta.groupId : null, canvas, renderCanvas: null, maskCanvas: null, maskEnabled: meta.maskEnabled !== false, ctx: canvas.getContext('2d', { willReadFrequently: true }), visible: meta.visible !== false, opacity: Math.max(0, Math.min(1, Number(meta.opacity ?? 1))), blendMode: BLEND_MODES.includes(meta.blendMode) ? meta.blendMode : 'source-over', adjustments: normalizeAdjustments(meta.adjustments), textData: meta.textData && typeof meta.textData === 'object' ? normalizeTextData(meta.textData) : null, undo: [], redo: [] };
        if (typeof meta.mask === 'string') { layer.maskCanvas = document.createElement('canvas'); layer.maskCanvas.width = width; layer.maskCanvas.height = height; await loadDataUrlToCanvas(meta.mask, layer.maskCanvas, width, height); }
        layers.push(layer);
      }
      const previousLayers = state.layers;
      setBackingDimensions(width, height);
      layers.forEach(layer => { if (layer.textData) renderTextLayer(layer); });
      previousLayers.forEach(layer => { layer.canvas.remove(); releaseRenderCanvas(layer); }); state.layers = layers; state.groups = groups; clearHistory(); state.editingMask = false;
      state.activeId = layers.some(layer => layer.id === project.activeId) ? project.activeId : layers[layers.length - 1].id;
      state.animLayerId = layers.some(layer => layer.id === project.animLayerId) ? project.animLayerId : null;
      state.frames = project.frames.map(frame => ({ src: frame.src }));
      state.frameIndex = Math.min(Math.max(0, Number(project.frameIndex) || 0), Math.max(0, state.frames.length - 1));
      $('fpsSelect').value = ['2', '4', '6', '8', '12'].includes(String(project.fps)) ? String(project.fps) : '4';
      state.shapeStyle = ['stroke', 'fill', 'both'].includes(project.shapeStyle) ? project.shapeStyle : 'stroke'; $('shapeStyle').value = state.shapeStyle;
      state.fillTolerance = Math.max(0, Math.min(100, Number(project.fillTolerance ?? 30))); $('fillTolerance').value = String(state.fillTolerance); $('fillToleranceValue').textContent = String(state.fillTolerance);
      state.sampleAllLayers = Boolean(project.sampleAllLayers); $('sampleAllLayers').checked = state.sampleAllLayers;
      state.liquifyRadius = Math.max(4, Math.min(200, Number(project.liquifyRadius) || 64));
      state.liquifyStrength = Math.max(5, Math.min(100, Number(project.liquifyStrength) || 35)); updateLiquifyControls();
      state.symmetry = Boolean(project.symmetry); state.pixelMode = Boolean(project.pixelMode); state.brushPreset = ['soft', 'pencil', 'ink', 'airbrush', 'marker', 'pixel'].includes(project.brushPreset) ? project.brushPreset : 'soft';
      state.stabilization = Math.max(0, Math.min(100, Number(project.stabilization ?? 25)));
      state.pressureSensitivity = Math.max(0, Math.min(100, Number(project.pressureSensitivity ?? 50))); updateBrushControlReadouts();
      setSymmetry(state.symmetry); setPixelMode(state.pixelMode); setColor(/^#[0-9a-f]{6}$/i.test(project.color || '') ? project.color : '#236d60');
      state.size = Math.max(1, Math.min(500, Number(project.size) || 18)); els.size.value = String(state.size); els.sizeValue.textContent = `${state.size} px`;
      state.opacity = Math.max(.05, Math.min(1, Number(project.opacity) || .85)); els.opacity.value = String(Math.round(state.opacity * 100)); els.opacityValue.textContent = `${Math.round(state.opacity * 100)}%`;
      els.project.value = String(project.title || '未命名作品').slice(0, 40);
      if (state.animLayerId && state.frames[state.frameIndex]) await loadDataUrlToCanvas(state.frames[state.frameIndex].src, findLayer(state.animLayerId).canvas);
      cancelSelection(); renderLayers(); renderLayerList(); updateHistoryButtons(); renderFrames(); renderOnion(); updateToolStatus(); drawTextSelectionOverlay(); els.hint.classList.add('hidden');
      state.dirty = false; scheduleSave(); toastStatus('工程已打开，正在保存到本机');
    } catch (err) { console.warn('工程导入失败', err); toastStatus(err.message || '工程文件无法打开'); }
  }
  let toastTimer;
  function toastStatus(message, duration = 3000) {
    els.cursor.textContent = message; const toast = $('statusToast'); toast.textContent = message; toast.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { els.cursor.textContent = '准备创作'; toast.hidden = true; }, duration);
  }
  function importImage(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const layer = addLayer(file.name.replace(/\.[^.]+$/, '').slice(0, 20) || '导入图片');
      if (!layer) { URL.revokeObjectURL(url); return; }
      pushUndo(layer);
      const scale = Math.min((W * .88) / img.width, (H * .88) / img.height, 1); const w = img.width * scale, h = img.height * scale;
      layer.ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h); URL.revokeObjectURL(url); onContentChanged(layer); toastStatus('图片已导入为新图层');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toastStatus('无法读取这张图片'); }; img.src = url;
  }
  function clearSelectedPixels() {
    const layer = activeLayer(); if (!layer || !state.selectedRect) return;
    pushUndo(layer); clearSelectedPixelsFromLayer(layer); cancelSelection(); onContentChanged(layer);
  }
  function setPixelMode(enabled) { state.pixelMode = enabled; $('pixelBtn').classList.toggle('active', enabled); updateToolStatus(); }
  function setSymmetry(enabled) { state.symmetry = enabled; $('symmetryBtn').classList.toggle('active', enabled); els.symmetryGuide.classList.toggle('visible', enabled); }
  function renderOnion() {
    const layer = findLayer(state.animLayerId), src = state.frames[state.frameIndex - 1]?.src;
    const ctx = els.onion.getContext('2d'); ctx.clearRect(0, 0, W, H);
    if (!state.onionEnabled || !src || !layer) { els.onion.classList.remove('visible'); return; }
    const img = new Image(); img.onload = () => { ctx.clearRect(0, 0, W, H); ctx.globalAlpha = .35; ctx.drawImage(img, 0, 0, W, H); ctx.globalAlpha = 1; els.onion.classList.add('visible'); }; img.src = src;
  }
  function renderFrames() {
    els.frames.replaceChildren();
    state.frames.forEach((frame, index) => {
      const card = document.createElement('button'); card.type = 'button'; card.className = `frame-card${index === state.frameIndex ? ' active' : ''}`; card.title = `第 ${index + 1} 帧`;
      const img = document.createElement('img'); img.className = 'frame-thumb'; img.src = frame.src; img.alt = '';
      const label = document.createElement('span'); label.className = 'frame-number'; label.textContent = String(index + 1).padStart(2, '0');
      card.append(img, label); card.addEventListener('click', () => switchFrame(index)); els.frames.append(card);
    });
    if (!state.frames.length) { const empty = document.createElement('span'); empty.className = 'timeline-empty'; empty.textContent = '开始创作后，可添加并播放动画帧'; els.frames.append(empty); }
  }
  async function startTimeline() {
    if (state.frames.length) return;
    if ((maskSurfaceCount() + 1) * W * H > 40_000_000) { toastStatus('当前分辨率下无法再创建动画帧，请减小画布或减少图层/蒙版'); return; }
    state.animLayerId = activeLayer().id; state.frameIndex = 0; state.frames = [{ src: activeLayer().canvas.toDataURL('image/png') }];
    renderFrames(); renderOnion(); scheduleSave();
  }
  async function switchFrame(index, capture = true) {
    if (!state.frames.length || !state.frames[index] || state.frameBusy) return;
    if (state.selectedRect) cancelSelection();
    await startTimeline();
    if (capture) {
      const currentLayer = findLayer(state.animLayerId); if (currentLayer) state.frames[state.frameIndex].src = currentLayer.canvas.toDataURL('image/png');
    }
    const layer = findLayer(state.animLayerId); if (!layer) { toastStatus('帧动画图层已不存在'); return; }
    state.frameBusy = true; state.frameIndex = index;
    try { await loadDataUrlToCanvas(state.frames[index].src, layer.canvas); clearHistory(); setActive(layer.id); renderFrames(); renderOnion(); updateHistoryButtons(); }
    catch (err) { console.warn('切换动画帧失败', err); }
    finally { state.frameBusy = false; }
  }
  async function addFrame(duplicate = false) {
    const extraFrames = state.frames.length ? 1 : 2;
    if ((maskSurfaceCount() + extraFrames) * W * H > 40_000_000) { toastStatus('当前分辨率下动画帧数量已达内存保护上限'); return; }
    await startTimeline(); const layer = findLayer(state.animLayerId); if (!layer) return;
    state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png');
    const src = duplicate ? state.frames[state.frameIndex].src : blankCanvasDataUrl();
    state.frames.splice(state.frameIndex + 1, 0, { src }); state.frameIndex++;
    await loadDataUrlToCanvas(src, layer.canvas); clearHistory(); setActive(layer.id); renderFrames(); renderOnion(); scheduleSave();
  }
  function blankCanvasDataUrl() { const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; return canvas.toDataURL('image/png'); }
  async function removeFrame() {
    if (!state.frames.length) return;
    if (state.frames.length === 1) { state.frames[0].src = blankCanvasDataUrl(); const layer = findLayer(state.animLayerId); if (layer) layer.ctx.clearRect(0, 0, W, H); }
    else { state.frames.splice(state.frameIndex, 1); state.frameIndex = Math.min(state.frameIndex, state.frames.length - 1); }
    const layer = findLayer(state.animLayerId); if (layer) await loadDataUrlToCanvas(state.frames[state.frameIndex].src, layer.canvas);
    clearHistory(); renderFrames(); renderOnion(); scheduleSave();
  }
  function togglePlayback() {
    if (state.playing) { clearInterval(state.playTimer); state.playTimer = null; state.playing = false; els.play.textContent = '▶ 预览'; return; }
    if (!state.frames.length) { startTimeline().then(() => { if (state.frames.length) togglePlayback(); }); return; }
    if (state.frames.length < 2) { toastStatus('至少添加两帧才能预览'); return; }
    state.playing = true; els.play.textContent = 'Ⅱ 停止'; const ms = 1000 / Number($('fpsSelect').value || 4);
    state.playTimer = setInterval(() => { if (!state.frameBusy) switchFrame((state.frameIndex + 1) % state.frames.length, true); }, ms);
  }
  function stopPlayback() { if (state.playing) togglePlayback(); }
  function saveFrameCurrent() { const layer = findLayer(state.animLayerId); if (layer && state.frames[state.frameIndex]) state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png'); }

  document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => setTool(button.dataset.tool)));
  els.colorPicker.addEventListener('input', () => { setColor(els.colorPicker.value); scheduleSave(); });
  els.hex.addEventListener('change', () => { setColor(`#${els.hex.value.trim().replace(/^#/, '')}`); scheduleSave(); });
  $('paletteTheme').addEventListener('change', event => {
    const key = event.target.value;
    if (!Object.prototype.hasOwnProperty.call(paletteThemes, key)) return;
    state.paletteTheme = key; paletteColors = palettes[key]; renderPalette(); scheduleSave();
  });
  $('addSwatch').addEventListener('click', () => { if (!paletteColors.includes(state.color)) { paletteColors.unshift(state.color); paletteColors.pop(); palettes[state.paletteTheme] = paletteColors; renderPalette(); scheduleSave(); } });
  $('swapColors').addEventListener('click', () => { setColor(state.color === '#ffffff' ? '#236d60' : '#ffffff'); scheduleSave(); });
  els.size.addEventListener('input', () => { state.size = Number(els.size.value); els.sizeValue.textContent = `${state.size} px`; updateToolStatus(); scheduleSave(); });
  els.opacity.addEventListener('input', () => { state.opacity = Number(els.opacity.value) / 100; els.opacityValue.textContent = `${els.opacity.value}%`; scheduleSave(); });
  $('stabilizationSlider').addEventListener('input', () => { state.stabilization = Number($('stabilizationSlider').value); updateBrushControlReadouts(); scheduleSave(); });
  $('pressureSensitivitySlider').addEventListener('input', () => { state.pressureSensitivity = Number($('pressureSensitivitySlider').value); updateBrushControlReadouts(); scheduleSave(); });
  $('liquifyRadius').addEventListener('input', () => { state.liquifyRadius = Number($('liquifyRadius').value); updateLiquifyControls(); updateToolStatus(); if (!els.liquifyCursor.hidden && state.liquifyCursorPoint) updateLiquifyCursor(state.liquifyCursorPoint); scheduleSave(); });
  $('liquifyStrength').addEventListener('input', () => { state.liquifyStrength = Number($('liquifyStrength').value); updateLiquifyControls(); updateToolStatus(); scheduleSave(); });
  $('brushPresetBtn').addEventListener('click', () => { els.presets.hidden = !els.presets.hidden; });
  els.presets.querySelectorAll('button').forEach(button => button.addEventListener('click', () => { state.brushPreset = button.dataset.preset; setPixelMode(button.dataset.preset === 'pixel'); els.presets.hidden = true; updateToolStatus(); scheduleSave(); }));
  $('shapeStyle').addEventListener('change', event => { state.shapeStyle = event.target.value; scheduleSave(); });
  $('fillTolerance').addEventListener('input', event => { state.fillTolerance = Number(event.target.value); $('fillToleranceValue').textContent = String(state.fillTolerance); scheduleSave(); });
  $('sampleAllLayers').addEventListener('change', event => { state.sampleAllLayers = event.target.checked; scheduleSave(); });
  $('editTextContent').addEventListener('click', () => { const layer = activeLayer(); if (layer?.textData) openTextDialog(layer); });
  ['textFont', 'textSize', 'textWeight', 'textColor', 'textAlign'].forEach(id => $(id).addEventListener('change', updateTextStyle));
  const rotateText = delta => {
    const layer = activeLayer(); if (!layer?.textData) return;
    const before = { ...layer.textData }, after = { ...before, rotation: before.rotation + delta };
    layer.textData = after; renderTextLayer(layer); pushStructuralAction({ type: 'text-data', layerId: layer.id, before, after: { ...after } });
    renderLayers(); updateTextPanel(); drawTextSelectionOverlay(layer); scheduleSave();
  };
  $('rotateTextLeft').addEventListener('click', () => rotateText(-15)); $('rotateTextRight').addEventListener('click', () => rotateText(15));
  $('resetTextTransform').addEventListener('click', () => {
    const layer = activeLayer(); if (!layer?.textData) return;
    const before = { ...layer.textData }, layout = textLayout(before), after = { ...before, scaleX: 1, scaleY: 1, rotation: 0, x: Math.max(0, (W - layout.width) / 2), y: Math.max(0, (H - layout.height) / 2) };
    layer.textData = after; renderTextLayer(layer); pushStructuralAction({ type: 'text-data', layerId: layer.id, before, after: { ...after } });
    renderLayers(); updateTextPanel(); drawTextSelectionOverlay(layer); scheduleSave();
  });
  $('applyTextDialog').addEventListener('click', applyTextDialog); $('cancelTextDialog').addEventListener('click', () => $('textDialog').close()); $('closeTextDialog').addEventListener('click', () => $('textDialog').close());
  $('textDialog').addEventListener('click', event => { if (event.target === $('textDialog')) $('textDialog').close(); });
  $('textContent').addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); applyTextDialog(); } });
  $('textDialog').addEventListener('close', () => { state.pendingTextPoint = null; state.editingTextId = null; });
  $('addLayer').addEventListener('click', () => addLayer()); $('addGroup').addEventListener('click', createGroup); $('deleteLayer').addEventListener('click', deleteLayer); $('duplicateLayer').addEventListener('click', duplicateLayer); $('mergeDownLayer').addEventListener('click', mergeDownLayer);
  $('addMaskBtn').addEventListener('click', addLayerMask); $('editMaskBtn').addEventListener('click', () => setMaskEditing(!state.editingMask));
  $('maskHideBtn').addEventListener('click', () => { state.maskPaintValue = 0; updateMaskControls(); }); $('maskShowBtn').addEventListener('click', () => { state.maskPaintValue = 255; updateMaskControls(); });
  $('invertMaskBtn').addEventListener('click', invertLayerMask); $('toggleMaskBtn').addEventListener('click', toggleLayerMask); $('removeMaskBtn').addEventListener('click', removeLayerMask);
  $('applyLayerGroup').addEventListener('click', () => moveLayerToGroup(activeLayer(), $('layerGroupTarget').value));
  $('ungroupLayer').addEventListener('click', () => moveLayerToGroup(activeLayer(), null));
  els.layerOpacity.addEventListener('input', () => { const layer = activeLayer(); if (!layer) return; layer.opacity = Number(els.layerOpacity.value) / 100; els.layerOpacityValue.textContent = `${els.layerOpacity.value}%`; renderLayers(); scheduleSave(); });
  $('layerBlendMode').addEventListener('change', event => { const layer = activeLayer(); if (!layer) return; layer.blendMode = BLEND_MODES.includes(event.target.value) ? event.target.value : 'source-over'; renderLayers(); scheduleSave(); });
  document.querySelectorAll('.adjustment-controls input[type="range"]').forEach(input => input.addEventListener('input', () => {
    const layer = activeLayer(); if (!layer) return;
    const key = input.id.replace('adjust-', ''); layer.adjustments[key] = Number(input.value);
    updateLayerSettingsControls(); renderLayers(); scheduleSave();
  }));
  $('resetAdjustments').addEventListener('click', () => { const layer = activeLayer(); if (!layer) return; layer.adjustments = defaultAdjustments(); renderLayers(); scheduleSave(); });
  $('symmetryBtn').addEventListener('click', () => { setSymmetry(!state.symmetry); scheduleSave(); }); $('pixelBtn').addEventListener('click', () => { setPixelMode(!state.pixelMode); scheduleSave(); });
  els.undo.addEventListener('click', undo); els.redo.addEventListener('click', redo);
  $('zoomIn').addEventListener('click', () => setZoom(state.zoom * 1.2)); $('zoomOut').addEventListener('click', () => setZoom(state.zoom / 1.2));
  $('floatZoomIn').addEventListener('click', () => setZoom(state.zoom * 1.2)); $('floatZoomOut').addEventListener('click', () => setZoom(state.zoom / 1.2));
  $('fitBtn').addEventListener('click', () => { fitToScreen.resetView = true; fitToScreen(); });
  $('canvasSizeBtn').addEventListener('click', openCanvasSizeDialog); $('canvasSizeFromInspector').addEventListener('click', openCanvasSizeDialog);
  $('canvasPreset').addEventListener('change', event => { if (event.target.value !== 'custom') { const [width, height] = event.target.value.split('x'); $('canvasWidth').value = width; $('canvasHeight').value = height; } });
  $('canvasWidth').addEventListener('input', () => { $('canvasPreset').value = 'custom'; }); $('canvasHeight').addEventListener('input', () => { $('canvasPreset').value = 'custom'; });
  $('applyCanvasSize').addEventListener('click', () => applyCanvasDimensions(Number($('canvasWidth').value), Number($('canvasHeight').value), $('preserveArtwork').checked));
  $('saveBtn').addEventListener('click', () => saveDraft(false)); $('exportBtn').addEventListener('click', exportPng);
  $('importBtn').addEventListener('click', () => $('imageInput').click()); $('imageInput').addEventListener('change', event => { importImage(event.target.files?.[0]); event.target.value = ''; });
  $('openProjectBtn').addEventListener('click', () => $('projectInput').click()); $('exportProjectBtn').addEventListener('click', exportProject);
  $('projectInput').addEventListener('change', event => { importProjectFile(event.target.files?.[0]); event.target.value = ''; });
  $('importPsdBtn').addEventListener('click', () => $('psdInput').click()); $('exportPsdBtn').addEventListener('click', exportPsd);
  $('psdInput').addEventListener('change', event => { importPsd(event.target.files?.[0]); event.target.value = ''; });
  $('clearSelectionBtn').addEventListener('click', cancelSelection);
  $('finishPolygonBtn').addEventListener('click', finishPolygonSelection);
  $('rotateSelectionBtn').addEventListener('click', rotateSelection);
  $('deleteSelectionBtn').addEventListener('click', clearSelectedPixels);
  $('helpBtn').addEventListener('click', () => els.dialog.showModal()); els.dialog.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => els.dialog.close()));
  $('installBtn').addEventListener('click', () => els.dialog.showModal());
  $('helpFromInspector').addEventListener('click', () => { els.inspector.classList.remove('open'); els.dialog.showModal(); });
  els.dialog.addEventListener('click', event => { if (event.target === els.dialog) els.dialog.close(); });
  const canvasSizeDialog = $('canvasSizeDialog');
  canvasSizeDialog.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => canvasSizeDialog.close()));
  canvasSizeDialog.addEventListener('click', event => { if (event.target === canvasSizeDialog) canvasSizeDialog.close(); });
  $('inspectorToggle').addEventListener('click', () => els.inspector.classList.toggle('open'));
  $('closeInspector').addEventListener('click', () => els.inspector.classList.remove('open'));
  els.layerList.addEventListener('change', () => scheduleSave());
  $('addFrame').addEventListener('click', () => addFrame(false)); $('duplicateFrame').addEventListener('click', () => addFrame(true));
  $('prevFrame').addEventListener('click', () => switchFrame(Math.max(0, state.frameIndex - 1)));
  $('nextFrame').addEventListener('click', () => switchFrame(Math.min(state.frames.length - 1, state.frameIndex + 1)));
  $('deleteFrame').addEventListener('click', removeFrame); els.play.addEventListener('click', togglePlayback);
  $('exportGifBtn').addEventListener('click', exportGif);
  els.onionBtn.addEventListener('click', () => { state.onionEnabled = !state.onionEnabled; els.onionBtn.classList.toggle('active', state.onionEnabled); renderOnion(); });
  $('fpsSelect').addEventListener('change', () => { if (state.playing) { stopPlayback(); togglePlayback(); } scheduleSave(); });
  $('projectName').addEventListener('input', scheduleSave);
  document.addEventListener('keydown', event => {
    if (event.target.matches('input,textarea,select')) return;
    if (event.code === 'Space') { event.preventDefault(); state.spaceDown = true; }
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if ((event.metaKey || event.ctrlKey) && key === 'y') { event.preventDefault(); redo(); return; }
    if (!event.metaKey && !event.ctrlKey) {
      const map = {b:'brush',e:'eraser',f:'fill',r:'rect',o:'ellipse',t:'text',l:'line',m:'select',q:'lasso',p:'polygon',w:'liquify',i:'eyedrop',v:'pan'};
      if (map[key]) setTool(map[key]);
      if (key === 'delete' || key === 'backspace') clearSelectedPixels();
      if (key === 'enter' && state.polygonPoints) finishPolygonSelection();
      if (key === 'escape') cancelSelection();
    }
  });
  document.addEventListener('keyup', event => { if (event.code === 'Space') { state.spaceDown = false; if (!state.panDrag) els.viewport.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; } });
  els.viewport.addEventListener('wheel', event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); setZoom(state.zoom * (event.deltaY < 0 ? 1.08 : .92)); } }, { passive: false });
  window.addEventListener('resize', scheduleFit);
  window.addEventListener('beforeunload', () => { if (state.frames.length) saveFrameCurrent(); });

  async function init() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    const isStandalone = navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
    $('installBtn').hidden = !(isIOS && isSafari && !isStandalone);
    const first = makeLayer('图层 1'); state.layers.push(first); state.activeId = first.id;
    renderLayers(); renderLayerList(); renderPalette(); setColor(state.color);
    els.size.value = String(state.size); els.sizeValue.textContent = `${state.size} px`; els.opacity.value = String(Math.round(state.opacity * 100)); els.opacityValue.textContent = `${Math.round(state.opacity * 100)}%`;
    updateLiquifyControls(); updateBrushControlReadouts(); updateToolStatus(); updateHistoryButtons(); fitToScreen.resetView = true; fitToScreen();
    await restoreDraft(); scheduleFit();
  }
  init();
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
})();
