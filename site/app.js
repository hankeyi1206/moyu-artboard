(() => {
  'use strict';
  const W = 1200, H = 900, HISTORY_LIMIT = 8, GRID = 10;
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
    timeline: $('timeline'), frames: $('framesList'), play: $('playBtn'), onionBtn: $('onionBtn'), dialog: $('helpDialog'),
    inspector: $('inspector'),
  };
  const state = {
    tool: 'brush', color: '#236d60', size: 18, opacity: .85, brushPreset: 'soft', pixelMode: false,
    symmetry: false, zoom: 1, panX: 0, panY: 0, baseW: 700, baseH: 525,
    layers: [], activeId: null, selectedRect: null, drawing: null, panDrag: null, pointers: new Map(),
    gesture: null, spaceDown: false, dirty: false, saveTimer: null, db: null, savePromise: null,
    frames: [], frameIndex: 0, animLayerId: null, playing: false, playTimer: null, frameBusy: false,
    onionEnabled: false,
  };
  let nextLayerId = 1;
  const paletteColors = ['#236d60','#1d3f3a','#71917d','#a8b999','#d6a679','#e28c71','#d96e62','#f0c96c','#f5e6c8','#d5e5df','#8eb2c7','#647fa0','#404d5c','#d8cbd0','#9b786d','#f8f8f2'];

  function makeLayer(name) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H; canvas.className = 'layer-canvas'; canvas.setAttribute('aria-hidden', 'true');
    const layer = { id: `layer-${Date.now()}-${nextLayerId++}`, name, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), visible: true, opacity: 1, undo: [], redo: [] };
    return layer;
  }
  const activeLayer = () => state.layers.find(layer => layer.id === state.activeId) || state.layers[state.layers.length - 1];
  const findLayer = (id) => state.layers.find(layer => layer.id === id);
  function setActive(id) {
    const layer = findLayer(id); if (!layer) return;
    state.activeId = id;
    renderLayers(); renderLayerList(); updateHistoryButtons();
  }
  function renderLayers() {
    state.layers.forEach((layer, index) => {
      layer.canvas.style.zIndex = String(index + 1);
      layer.canvas.style.opacity = String(layer.opacity);
      layer.canvas.style.display = layer.visible ? 'block' : 'none';
      if (layer.canvas.parentElement !== els.artboard) els.artboard.insertBefore(layer.canvas, els.onion);
      else els.artboard.insertBefore(layer.canvas, els.onion);
    });
    const animIndex = Math.max(0, state.layers.findIndex(layer => layer.id === state.animLayerId));
    els.onion.style.zIndex = String(animIndex + 0.5);
    els.overlay.style.zIndex = '30';
    els.layerCount.textContent = String(state.layers.length);
    updateLayerOpacityControl();
  }
  function renderLayerList() {
    els.layerList.replaceChildren();
    [...state.layers].reverse().forEach((layer) => {
      const row = document.createElement('div');
      row.className = `layer-row${layer.id === state.activeId ? ' active' : ''}${layer.visible ? '' : ' hidden-layer'}`;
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
      order.append(up, down); row.append(eye, name, order); els.layerList.append(row);
    });
  }
  function moveLayer(id, delta) {
    const index = state.layers.findIndex(item => item.id === id), target = index + delta;
    if (index < 0 || target < 0 || target >= state.layers.length) return;
    const [layer] = state.layers.splice(index, 1); state.layers.splice(target, 0, layer);
    renderLayers(); renderLayerList(); scheduleSave();
  }
  function updateLayerOpacityControl() {
    const layer = activeLayer(); if (!layer) return;
    els.layerOpacity.value = String(Math.round(layer.opacity * 100));
    els.layerOpacityValue.textContent = `${Math.round(layer.opacity * 100)}%`;
  }
  function renderPalette() {
    els.palette.replaceChildren();
    paletteColors.forEach(color => {
      const swatch = document.createElement('button'); swatch.type = 'button'; swatch.className = `swatch${state.color.toLowerCase() === color.toLowerCase() ? ' active' : ''}`;
      swatch.style.background = color; swatch.title = color; swatch.setAttribute('aria-label', `选择颜色 ${color}`);
      swatch.addEventListener('click', () => setColor(color)); els.palette.append(swatch);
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
    const label = {soft:'柔边圆头',pencil:'铅笔',marker:'马克笔',pixel:'像素笔'}[state.brushPreset] || '柔边圆头';
    els.brushPreviewLabel.textContent = label;
  }
  function updateToolStatus() {
    const toolNames = {brush:'画笔',eraser:'橡皮擦',line:'直线',rect:'矩形',ellipse:'椭圆',fill:'油漆桶',select:'矩形选区',eyedrop:'吸管',pan:'移动画布'};
    const presetNames = {soft:'柔边',pencil:'铅笔',marker:'马克笔',pixel:'像素笔'};
    els.toolStatus.textContent = `${state.tool === 'brush' ? (presetNames[state.brushPreset] || '画笔') : (toolNames[state.tool] || '画笔')} · ${state.size} px`;
    updateBrushPreview();
  }
  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll('[data-tool]').forEach(button => button.classList.toggle('active', button.dataset.tool === tool));
    els.viewport.style.cursor = tool === 'pan' ? 'grab' : tool === 'eyedrop' ? 'crosshair' : 'crosshair';
    updateToolStatus();
  }
  function updateHistoryButtons() {
    const layer = activeLayer();
    els.undo.disabled = !layer || layer.undo.length === 0;
    els.redo.disabled = !layer || layer.redo.length === 0;
  }
  function pushUndo(layer = activeLayer()) {
    if (!layer) return;
    try {
      layer.undo.push(layer.ctx.getImageData(0, 0, W, H));
      if (layer.undo.length > HISTORY_LIMIT) layer.undo.shift();
      layer.redo.length = 0;
      updateHistoryButtons();
    } catch (err) { console.warn('无法创建撤销快照', err); }
  }
  function undo() {
    const layer = activeLayer(); if (!layer || !layer.undo.length) return;
    layer.redo.push(layer.ctx.getImageData(0, 0, W, H));
    layer.ctx.putImageData(layer.undo.pop(), 0, 0); onContentChanged(layer);
    updateHistoryButtons();
  }
  function redo() {
    const layer = activeLayer(); if (!layer || !layer.redo.length) return;
    layer.undo.push(layer.ctx.getImageData(0, 0, W, H));
    layer.ctx.putImageData(layer.redo.pop(), 0, 0); onContentChanged(layer);
    updateHistoryButtons();
  }
  function addLayer(name = `图层 ${state.layers.length + 1}`) {
    const layer = makeLayer(name); state.layers.push(layer); state.activeId = layer.id;
    renderLayers(); renderLayerList(); updateHistoryButtons(); scheduleSave(); return layer;
  }
  function deleteLayer() {
    if (state.layers.length <= 1) { toastStatus('至少保留一个图层'); return; }
    const layer = activeLayer(); if (!layer) return;
    if (layer.id === state.animLayerId && state.frames.length) { toastStatus('动画图层正在使用，不能删除'); return; }
    state.layers = state.layers.filter(item => item !== layer); layer.canvas.remove();
    state.activeId = state.layers[state.layers.length - 1].id; renderLayers(); renderLayerList(); updateHistoryButtons(); onContentChanged(activeLayer());
  }
  function duplicateLayer() {
    const source = activeLayer(); if (!source) return;
    const copy = makeLayer(`${source.name} 副本`); copy.ctx.drawImage(source.canvas, 0, 0); copy.opacity = source.opacity; copy.visible = source.visible;
    state.layers.splice(state.layers.indexOf(source) + 1, 0, copy); state.activeId = copy.id;
    renderLayers(); renderLayerList(); updateHistoryButtons(); scheduleSave();
  }
  function markDirty() {
    state.dirty = true; els.saveState.textContent = '有未保存更改'; els.hint.classList.add('hidden');
    if (state.animLayerId && activeLayer()?.id === state.animLayerId && state.frames.length) {
      state.frames[state.frameIndex].src = activeLayer().canvas.toDataURL('image/png');
      renderFrames(); renderOnion();
    }
    scheduleSave();
  }
  function onContentChanged(layer = activeLayer()) { markDirty(); if (layer) updateFrameFromLayer(layer); }
  function updateFrameFromLayer(layer) {
    if (state.frames.length && layer.id === state.animLayerId && state.frames[state.frameIndex]) {
      state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png'); renderFrames(); renderOnion();
    }
  }
  function scheduleSave() {
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => saveDraft(true), 1600);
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
  function canvasBlob(canvas) { return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成画布快照')), 'image/png')); }
  async function saveDraft(quiet = false) {
    if (state.savePromise) return state.savePromise;
    state.savePromise = (async () => {
      try {
        if (!state.db) state.db = await openDatabase();
        if (!quiet) setStatus('正在保存…');
        const layers = [];
        for (const layer of state.layers) layers.push({ id: layer.id, name: layer.name, opacity: layer.opacity, visible: layer.visible, blob: await canvasBlob(layer.canvas) });
        const record = { id: 'active-work', title: els.project.value || '未命名作品', layers, activeId: state.activeId, frames: state.frames, frameIndex: state.frameIndex, animLayerId: state.animLayerId, color: state.color, size: state.size, opacity: state.opacity, updated: Date.now() };
        await new Promise((resolve, reject) => { const tx = state.db.transaction('works', 'readwrite'); tx.objectStore('works').put(record); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
        state.dirty = false; setStatus('已保存在本机', true);
      } catch (err) {
        console.warn('本机保存失败', err); setStatus('本机保存失败');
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
  function loadDataUrlToCanvas(src, canvas) {
    return new Promise((resolve, reject) => {
      const img = new Image(); img.onload = () => { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, W, H); ctx.drawImage(img, 0, 0, W, H); resolve(); }; img.onerror = reject; img.src = src;
    });
  }
  async function restoreDraft() {
    try {
      state.db = await openDatabase();
      const record = await new Promise((resolve, reject) => { const req = state.db.transaction('works', 'readonly').objectStore('works').get('active-work'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      if (!record || !record.layers?.length) return;
      state.layers.forEach(layer => layer.canvas.remove()); state.layers = [];
      for (const meta of record.layers) {
        const layer = makeLayer(meta.name || '图层'); layer.id = meta.id; layer.opacity = meta.opacity ?? 1; layer.visible = meta.visible !== false;
        await loadBlobToCanvas(meta.blob, layer.canvas); state.layers.push(layer);
      }
      state.activeId = state.layers.some(layer => layer.id === record.activeId) ? record.activeId : state.layers[state.layers.length - 1].id;
      els.project.value = record.title || '未命名作品'; state.frames = Array.isArray(record.frames) ? record.frames : [];
      state.frameIndex = Math.min(record.frameIndex || 0, Math.max(0, state.frames.length - 1)); state.animLayerId = record.animLayerId || null;
      if (record.color) setColor(record.color); if (record.size) { state.size = record.size; els.size.value = String(state.size); els.sizeValue.textContent = `${state.size} px`; }
      if (record.opacity) { state.opacity = record.opacity; els.opacity.value = String(Math.round(state.opacity * 100)); els.opacityValue.textContent = `${Math.round(state.opacity * 100)}%`; }
      renderLayers(); renderLayerList(); updateHistoryButtons(); renderFrames(); renderOnion(); els.hint.classList.add('hidden'); setStatus('已载入本机草稿');
    } catch (err) { console.warn('载入草稿失败', err); setStatus('新建画布'); }
  }
  function scheduleFit() { requestAnimationFrame(fitToScreen); }
  function fitToScreen() {
    const vw = Math.max(100, els.viewport.clientWidth), vh = Math.max(100, els.viewport.clientHeight);
    state.baseW = Math.max(240, Math.min(vw - 40, (vh - 50) * W / H, 960)); state.baseH = state.baseW * H / W;
    els.artboard.style.width = `${state.baseW}px`; els.artboard.style.height = `${state.baseH}px`;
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
  function cssPoint(event) { return { x: event.clientX, y: event.clientY }; }
  function drawSegment(ctx, a, b, tool) {
    const pixel = state.pixelMode || state.brushPreset === 'pixel';
    let width = state.size;
    if (state.brushPreset === 'pencil') width *= .72;
    if (state.brushPreset === 'marker') width *= 1.25;
    if (pixel) width = Math.max(GRID, Math.round(width / GRID) * GRID);
    const snap = point => pixel ? { x: Math.floor(point.x / GRID) * GRID + GRID / 2, y: Math.floor(point.y / GRID) * GRID + GRID / 2 } : point;
    a = snap(a); b = snap(b);
    ctx.save(); ctx.globalAlpha = tool === 'eraser' ? state.opacity : state.opacity * (state.brushPreset === 'pencil' ? .62 : state.brushPreset === 'marker' ? .72 : 1);
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = state.color; ctx.fillStyle = state.color; ctx.lineWidth = width; ctx.lineCap = pixel ? 'square' : 'round'; ctx.lineJoin = pixel ? 'bevel' : 'round';
    if (state.brushPreset === 'soft' && !pixel && tool !== 'eraser') { ctx.shadowColor = state.color; ctx.shadowBlur = Math.min(width * .14, 14); }
    if (a.x === b.x && a.y === b.y && pixel) { ctx.fillRect(a.x - width / 2, a.y - width / 2, width, width); }
    else if (a.x === b.x && a.y === b.y) { ctx.beginPath(); ctx.arc(a.x, a.y, Math.max(.5, width / 2), 0, Math.PI * 2); ctx.fill(); }
    else { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    ctx.restore();
  }
  function withSymmetry(ctx, draw) {
    draw();
    if (state.symmetry) { ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); draw(); ctx.restore(); }
  }
  function drawShape(ctx, tool, start, end, preview = false) {
    const draw = () => {
      ctx.save(); ctx.globalAlpha = state.opacity; ctx.strokeStyle = state.color; ctx.lineWidth = state.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (preview) ctx.setLineDash([8, 6]);
      ctx.beginPath();
      if (tool === 'line') { ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y); }
      if (tool === 'rect') ctx.rect(start.x, start.y, end.x - start.x, end.y - start.y);
      if (tool === 'ellipse') ctx.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(end.x - start.x) / 2, Math.abs(end.y - start.y) / 2, 0, 0, Math.PI * 2);
      ctx.stroke(); ctx.restore();
    };
    withSymmetry(ctx, draw);
  }
  function clearOverlay() { els.overlay.getContext('2d').clearRect(0, 0, W, H); }
  function paintSelection(start, end) {
    const ctx = els.overlay.getContext('2d'); clearOverlay();
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y), w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    ctx.fillStyle = 'rgba(62,125,103,.08)'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = '#478d72'; ctx.lineWidth = 2; ctx.setLineDash([8, 5]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
    state.selectedRect = { x, y, w, h }; $('clearSelectionBtn').hidden = false; $('deleteSelectionBtn').hidden = false;
  }
  function cancelSelection() { state.selectedRect = null; clearOverlay(); $('clearSelectionBtn').hidden = true; $('deleteSelectionBtn').hidden = true; }
  function floodFill(x, y) {
    const layer = activeLayer(); if (!layer) return;
    const ix = Math.floor(x), iy = Math.floor(y); if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
    const image = layer.ctx.getImageData(0, 0, W, H), data = image.data, start = (iy * W + ix) * 4;
    const target = [data[start], data[start + 1], data[start + 2], data[start + 3]];
    const color = [parseInt(state.color.slice(1, 3), 16), parseInt(state.color.slice(3, 5), 16), parseInt(state.color.slice(5, 7), 16), Math.round(state.opacity * 255)];
    if (target[3] === color[3] && target[0] === color[0] && target[1] === color[1] && target[2] === color[2]) return;
    const tol = 30, visited = new Uint8Array(W * H), stack = new Int32Array(W * H); let top = 0;
    const matches = (offset) => data[offset + 3] === target[3] && Math.abs(data[offset] - target[0]) <= tol && Math.abs(data[offset + 1] - target[1]) <= tol && Math.abs(data[offset + 2] - target[2]) <= tol;
    const enqueue = pixel => {
      if (pixel < 0 || pixel >= W * H || visited[pixel]) return;
      visited[pixel] = 1;
      if (matches(pixel * 4)) stack[top++] = pixel;
    };
    enqueue(iy * W + ix);
    while (top) {
      const pixel = stack[--top], o = pixel * 4;
      data[o] = color[0]; data[o + 1] = color[1]; data[o + 2] = color[2]; data[o + 3] = color[3];
      const px = pixel % W, py = (pixel / W) | 0;
      if (px) enqueue(pixel - 1); if (px < W - 1) enqueue(pixel + 1); if (py) enqueue(pixel - W); if (py < H - 1) enqueue(pixel + W);
    }
    layer.ctx.putImageData(image, 0, 0); onContentChanged(layer);
  }
  function sampleColor(x, y) {
    const composite = document.createElement('canvas'); composite.width = W; composite.height = H; const ctx = composite.getContext('2d', { willReadFrequently: true });
    state.layers.forEach(layer => { if (layer.visible) { ctx.globalAlpha = layer.opacity; ctx.drawImage(layer.canvas, 0, 0); } });
    const d = ctx.getImageData(Math.max(0, Math.min(W - 1, Math.floor(x))), Math.max(0, Math.min(H - 1, Math.floor(y))), 1, 1).data;
    if (d[3]) setColor(`#${[d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`);
  }
  function beginOperation(event) {
    const point = pointFromEvent(event), layer = activeLayer();
    els.cursor.textContent = `${Math.round(point.x)} × ${Math.round(point.y)} px`;
    if (state.tool === 'pan' || state.spaceDown || event.button === 1) { state.panDrag = { id: event.pointerId, start: cssPoint(event), panX: state.panX, panY: state.panY }; els.viewport.style.cursor = 'grabbing'; return; }
    if (state.tool === 'eyedrop') { sampleColor(point.x, point.y); return; }
    if (state.tool === 'fill') { pushUndo(layer); floodFill(point.x, point.y); return; }
    if (state.tool === 'select') { state.drawing = { id: event.pointerId, start: point, tool: 'select' }; paintSelection(point, point); return; }
    if (['line', 'rect', 'ellipse'].includes(state.tool)) { pushUndo(layer); state.drawing = { id: event.pointerId, start: point, current: point, tool: state.tool }; drawShape(els.overlay.getContext('2d'), state.tool, point, point, true); return; }
    pushUndo(layer); state.drawing = { id: event.pointerId, current: point, tool: state.tool };
    withSymmetry(layer.ctx, () => drawSegment(layer.ctx, point, point, state.tool));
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
    const drawing = state.drawing; if (!drawing || drawing.id !== event.pointerId) return;
    if (drawing.tool === 'select') { paintSelection(drawing.start, point); return; }
    if (['line', 'rect', 'ellipse'].includes(drawing.tool)) { drawing.current = point; clearOverlay(); drawShape(els.overlay.getContext('2d'), drawing.tool, drawing.start, point, true); return; }
    const layer = activeLayer(); if (!layer) return;
    withSymmetry(layer.ctx, () => drawSegment(layer.ctx, drawing.current, point, drawing.tool)); drawing.current = point;
  }
  function finishOperation(event) {
    if (state.pointers.size >= 2) { state.gesture = null; state.pointers.delete(event.pointerId); return; }
    if (state.panDrag?.id === event.pointerId) { state.panDrag = null; els.viewport.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; return; }
    const drawing = state.drawing; if (!drawing || drawing.id !== event.pointerId) { state.pointers.delete(event.pointerId); return; }
    const point = pointFromEvent(event), layer = activeLayer();
    if (['line', 'rect', 'ellipse'].includes(drawing.tool)) { clearOverlay(); drawShape(layer.ctx, drawing.tool, drawing.start, point, false); onContentChanged(layer); }
    else if (drawing.tool === 'select') { if (!state.selectedRect || state.selectedRect.w < 2 || state.selectedRect.h < 2) cancelSelection(); }
    else onContentChanged(layer);
    state.drawing = null; state.pointers.delete(event.pointerId);
  }
  els.viewport.addEventListener('pointerdown', event => {
    if (event.button === 2 || event.target.closest('button')) return; event.preventDefault();
    state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { els.viewport.setPointerCapture(event.pointerId); } catch (_) {}
    if (state.pointers.size === 2) {
      state.drawing = null; clearOverlay();
      const pts = [...state.pointers.values()]; state.gesture = { distance: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), centerX: (pts[0].x + pts[1].x) / 2, centerY: (pts[0].y + pts[1].y) / 2, zoom: state.zoom, panX: state.panX, panY: state.panY };
      return;
    }
    if (state.pointers.size === 1) beginOperation(event);
  });
  els.viewport.addEventListener('pointermove', event => { if (state.pointers.has(event.pointerId)) state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY }); moveOperation(event); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(type => els.viewport.addEventListener(type, finishOperation));
  els.viewport.addEventListener('contextmenu', event => event.preventDefault());

  function compositeCanvas() {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const ctx = canvas.getContext('2d');
    state.layers.forEach(layer => { if (layer.visible) { ctx.globalAlpha = layer.opacity; ctx.drawImage(layer.canvas, 0, 0); } }); ctx.globalAlpha = 1; return canvas;
  }
  function exportPng() {
    compositeCanvas().toBlob(blob => {
      if (!blob) return toastStatus('导出失败');
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${(els.project.value || '墨屿作品').replace(/[\\/:*?"<>|]/g, '_')}.png`; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1500); toastStatus('PNG 已导出');
    }, 'image/png');
  }
  function toastStatus(message) { els.cursor.textContent = message; setTimeout(() => { els.cursor.textContent = '准备创作'; }, 2200); }
  function importImage(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const layer = addLayer(file.name.replace(/\.[^.]+$/, '').slice(0, 20) || '导入图片'); pushUndo(layer);
      const scale = Math.min((W * .88) / img.width, (H * .88) / img.height, 1); const w = img.width * scale, h = img.height * scale;
      layer.ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h); URL.revokeObjectURL(url); onContentChanged(layer); toastStatus('图片已导入为新图层');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toastStatus('无法读取这张图片'); }; img.src = url;
  }
  function clearSelectedPixels() {
    const layer = activeLayer(); if (!layer || !state.selectedRect) return;
    pushUndo(layer); const r = state.selectedRect; layer.ctx.clearRect(r.x, r.y, r.w, r.h); cancelSelection(); onContentChanged(layer);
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
    state.animLayerId = activeLayer().id; state.frameIndex = 0; state.frames = [{ src: activeLayer().canvas.toDataURL('image/png') }];
    renderFrames(); renderOnion(); scheduleSave();
  }
  async function switchFrame(index, capture = true) {
    if (!state.frames.length || !state.frames[index] || state.frameBusy) return;
    await startTimeline();
    if (capture) {
      const currentLayer = findLayer(state.animLayerId); if (currentLayer) state.frames[state.frameIndex].src = currentLayer.canvas.toDataURL('image/png');
    }
    const layer = findLayer(state.animLayerId); if (!layer) { toastStatus('帧动画图层已不存在'); return; }
    state.frameBusy = true; state.frameIndex = index;
    try { await loadDataUrlToCanvas(state.frames[index].src, layer.canvas); layer.undo.length = 0; layer.redo.length = 0; setActive(layer.id); renderFrames(); renderOnion(); updateHistoryButtons(); }
    catch (err) { console.warn('切换动画帧失败', err); }
    finally { state.frameBusy = false; }
  }
  async function addFrame(duplicate = false) {
    await startTimeline(); const layer = findLayer(state.animLayerId); if (!layer) return;
    state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png');
    const src = duplicate ? state.frames[state.frameIndex].src : blankCanvasDataUrl();
    state.frames.splice(state.frameIndex + 1, 0, { src }); state.frameIndex++;
    await loadDataUrlToCanvas(src, layer.canvas); setActive(layer.id); renderFrames(); renderOnion(); scheduleSave();
  }
  function blankCanvasDataUrl() { const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; return canvas.toDataURL('image/png'); }
  async function removeFrame() {
    if (!state.frames.length) return;
    if (state.frames.length === 1) { state.frames[0].src = blankCanvasDataUrl(); const layer = findLayer(state.animLayerId); if (layer) layer.ctx.clearRect(0, 0, W, H); }
    else { state.frames.splice(state.frameIndex, 1); state.frameIndex = Math.min(state.frameIndex, state.frames.length - 1); }
    const layer = findLayer(state.animLayerId); if (layer) await loadDataUrlToCanvas(state.frames[state.frameIndex].src, layer.canvas);
    renderFrames(); renderOnion(); scheduleSave();
  }
  function togglePlayback() {
    if (state.playing) { clearInterval(state.playTimer); state.playTimer = null; state.playing = false; els.play.textContent = '▶ 预览'; return; }
    if (!state.frames.length) { startTimeline().then(() => togglePlayback()); return; }
    if (state.frames.length < 2) { toastStatus('至少添加两帧才能预览'); return; }
    state.playing = true; els.play.textContent = 'Ⅱ 停止'; const ms = 1000 / Number($('fpsSelect').value || 4);
    state.playTimer = setInterval(() => { if (!state.frameBusy) switchFrame((state.frameIndex + 1) % state.frames.length, true); }, ms);
  }
  function stopPlayback() { if (state.playing) togglePlayback(); }
  function saveFrameCurrent() { const layer = findLayer(state.animLayerId); if (layer && state.frames[state.frameIndex]) state.frames[state.frameIndex].src = layer.canvas.toDataURL('image/png'); }

  document.querySelectorAll('[data-tool]').forEach(button => button.addEventListener('click', () => setTool(button.dataset.tool)));
  els.colorPicker.addEventListener('input', () => setColor(els.colorPicker.value));
  els.hex.addEventListener('change', () => setColor(`#${els.hex.value.trim().replace(/^#/, '')}`));
  $('addSwatch').addEventListener('click', () => { if (!paletteColors.includes(state.color)) { paletteColors.unshift(state.color); paletteColors.pop(); renderPalette(); } });
  $('swapColors').addEventListener('click', () => setColor(state.color === '#ffffff' ? '#236d60' : '#ffffff'));
  els.size.addEventListener('input', () => { state.size = Number(els.size.value); els.sizeValue.textContent = `${state.size} px`; updateToolStatus(); });
  els.opacity.addEventListener('input', () => { state.opacity = Number(els.opacity.value) / 100; els.opacityValue.textContent = `${els.opacity.value}%`; });
  $('brushPresetBtn').addEventListener('click', () => { els.presets.hidden = !els.presets.hidden; });
  els.presets.querySelectorAll('button').forEach(button => button.addEventListener('click', () => { state.brushPreset = button.dataset.preset; setPixelMode(button.dataset.preset === 'pixel'); els.presets.hidden = true; updateToolStatus(); }));
  $('addLayer').addEventListener('click', () => addLayer()); $('deleteLayer').addEventListener('click', deleteLayer); $('duplicateLayer').addEventListener('click', duplicateLayer);
  els.layerOpacity.addEventListener('input', () => { const layer = activeLayer(); if (!layer) return; layer.opacity = Number(els.layerOpacity.value) / 100; els.layerOpacityValue.textContent = `${els.layerOpacity.value}%`; renderLayers(); scheduleSave(); });
  $('symmetryBtn').addEventListener('click', () => setSymmetry(!state.symmetry)); $('pixelBtn').addEventListener('click', () => setPixelMode(!state.pixelMode));
  els.undo.addEventListener('click', undo); els.redo.addEventListener('click', redo);
  $('zoomIn').addEventListener('click', () => setZoom(state.zoom * 1.2)); $('zoomOut').addEventListener('click', () => setZoom(state.zoom / 1.2));
  $('floatZoomIn').addEventListener('click', () => setZoom(state.zoom * 1.2)); $('floatZoomOut').addEventListener('click', () => setZoom(state.zoom / 1.2));
  $('fitBtn').addEventListener('click', () => { fitToScreen.resetView = true; fitToScreen(); });
  $('saveBtn').addEventListener('click', () => saveDraft(false)); $('exportBtn').addEventListener('click', exportPng);
  $('importBtn').addEventListener('click', () => $('imageInput').click()); $('imageInput').addEventListener('change', event => { importImage(event.target.files?.[0]); event.target.value = ''; });
  $('clearSelectionBtn').addEventListener('click', cancelSelection);
  $('deleteSelectionBtn').addEventListener('click', clearSelectedPixels);
  $('helpBtn').addEventListener('click', () => els.dialog.showModal()); els.dialog.querySelectorAll('[data-close-dialog]').forEach(button => button.addEventListener('click', () => els.dialog.close()));
  els.dialog.addEventListener('click', event => { if (event.target === els.dialog) els.dialog.close(); });
  $('inspectorToggle').addEventListener('click', () => els.inspector.classList.toggle('open'));
  $('closeInspector').addEventListener('click', () => els.inspector.classList.remove('open'));
  els.layerList.addEventListener('change', () => scheduleSave());
  $('addFrame').addEventListener('click', () => addFrame(false)); $('duplicateFrame').addEventListener('click', () => addFrame(true));
  $('prevFrame').addEventListener('click', () => switchFrame(Math.max(0, state.frameIndex - 1)));
  $('nextFrame').addEventListener('click', () => switchFrame(Math.min(state.frames.length - 1, state.frameIndex + 1)));
  $('deleteFrame').addEventListener('click', removeFrame); els.play.addEventListener('click', togglePlayback);
  els.onionBtn.addEventListener('click', () => { state.onionEnabled = !state.onionEnabled; els.onionBtn.classList.toggle('active', state.onionEnabled); renderOnion(); });
  $('fpsSelect').addEventListener('change', () => { if (state.playing) { stopPlayback(); togglePlayback(); } });
  $('projectName').addEventListener('input', scheduleSave);
  document.addEventListener('keydown', event => {
    if (event.target.matches('input,textarea,select')) return;
    if (event.code === 'Space') { event.preventDefault(); state.spaceDown = true; }
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if ((event.metaKey || event.ctrlKey) && key === 'y') { event.preventDefault(); redo(); return; }
    if (!event.metaKey && !event.ctrlKey) {
      const map = {b:'brush',e:'eraser',f:'fill',r:'rect',o:'ellipse',l:'line',m:'select',i:'eyedrop',v:'pan'};
      if (map[key]) setTool(map[key]);
      if (key === 'delete' || key === 'backspace') clearSelectedPixels();
      if (key === 'escape') cancelSelection();
    }
  });
  document.addEventListener('keyup', event => { if (event.code === 'Space') { state.spaceDown = false; if (!state.panDrag) els.viewport.style.cursor = state.tool === 'pan' ? 'grab' : 'crosshair'; } });
  els.viewport.addEventListener('wheel', event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); setZoom(state.zoom * (event.deltaY < 0 ? 1.08 : .92)); } }, { passive: false });
  window.addEventListener('resize', scheduleFit);
  window.addEventListener('beforeunload', () => { if (state.frames.length) saveFrameCurrent(); });

  async function init() {
    const first = makeLayer('图层 1'); state.layers.push(first); state.activeId = first.id;
    renderLayers(); renderLayerList(); renderPalette(); setColor(state.color);
    els.size.value = String(state.size); els.sizeValue.textContent = `${state.size} px`; els.opacity.value = String(Math.round(state.opacity * 100)); els.opacityValue.textContent = `${Math.round(state.opacity * 100)}%`;
    updateToolStatus(); updateHistoryButtons(); fitToScreen.resetView = true; fitToScreen();
    await restoreDraft(); scheduleFit();
  }
  init();
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
})();
