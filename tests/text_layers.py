import base64, io, json
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4198/'


def png_data(image):
    out = io.BytesIO(); image.save(out, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode()


def make_project(path, width=320, height=260):
    blank = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    project = {
        'format': 'moyu-artboard', 'version': 1, 'title': '文字层回归',
        'width': width, 'height': height, 'activeId': 'base',
        'layers': [{'id': 'base', 'name': '背景图层', 'opacity': 1, 'visible': True, 'image': png_data(blank)}],
        'frames': [],
    }
    Path(path).write_text(json.dumps(project, ensure_ascii=False))


def open_project(page, path, width=320, height=260):
    project = json.loads(Path(path).read_text())
    page.locator('#projectInput').set_input_files(path)
    page.wait_for_function('size => document.querySelector("#dimensionLabel").textContent.includes(size)', arg=f'{width} × {height}')
    page.wait_for_function('value => document.querySelector("#projectName").value === value', arg=project.get('title', '未命名作品'))
    page.wait_for_function('count => Number(document.querySelector("#layerCount").textContent) === count', arg=len(project['layers']))
    page.wait_for_timeout(100)


def art_xy(page, x, y, width=320, height=260):
    box = page.locator('#artboard').bounding_box()
    return box['x'] + x * box['width'] / width, box['y'] + y * box['height'] / height


def drag_canvas(page, start, end, width=320, height=260):
    page.mouse.move(*art_xy(page, *start, width, height)); page.mouse.down()
    page.mouse.move(*art_xy(page, *end, width, height), steps=7); page.mouse.up()
    page.wait_for_timeout(80)


def export_project(page):
    with page.expect_download(timeout=30000) as info:
        page.locator('#exportProjectBtn').click()
    return json.loads(Path(info.value.path()).read_text())


def text_layer(project):
    return next(layer for layer in project['layers'] if layer.get('textData'))


def geometry(page, data):
    return page.evaluate('''d => {
      const W = document.querySelector('.layer-canvas').width;
      const fonts = {
        sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif',
        serif: '"Noto Serif CJK SC", "Songti SC", "SimSun", serif',
        rounded: '"Arial Rounded MT Bold", "PingFang SC", sans-serif',
        mono: 'ui-monospace, SFMono-Regular, Menlo, monospace'
      };
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = `${d.weight} ${d.fontSize}px ${fonts[d.font]}`;
      const limit = Math.max(120, Math.min(W - 24, Number(d.maxWidth) || Math.min(720, W * .78)));
      const lines = [];
      String(d.text || '').split('\\n').forEach(p => {
        if (!p) { lines.push(''); return; }
        let line = '';
        for (const ch of p) {
          const candidate = line + ch;
          if (line && ctx.measureText(candidate).width > limit) { lines.push(line); line = ch; }
          else line = candidate;
        }
        lines.push(line);
      });
      const width = Math.max(24, ...lines.map(line => ctx.measureText(line).width)) + 8;
      const lineHeight = d.fontSize * 1.22;
      const height = Math.max(lineHeight, lines.length * lineHeight);
      const w = width * d.scaleX, h = height * d.scaleY;
      return {x:d.x,y:d.y,w,h,cx:d.x+w/2,cy:d.y+h/2};
    }''', data)


def assert_close(a, b, tolerance=2):
    assert abs(a - b) <= tolerance, f'{a} != {b} (±{tolerance})'


def run_text_suite(page, fixture):
    make_project(fixture); open_project(page, fixture)

    # Keyboard shortcut, add a new editable text layer at a canvas point.
    page.keyboard.press('t')
    assert 'active' in (page.locator('[data-tool="text"]').get_attribute('class') or ''), 'T shortcut did not select the text tool'
    page.mouse.click(*art_xy(page, 48, 44))
    page.locator('#textContent').fill('墨屿 Art')
    page.locator('#applyTextDialog').click()
    page.wait_for_selector('#textPanel:not([hidden])')
    project = export_project(page); data = text_layer(project)['textData']
    assert data['text'] == '墨屿 Art', f'new text metadata missing: {data}'
    assert_close(data['x'], 48, .1); assert_close(data['y'], 44, .1)
    assert page.locator('.layer-row.text-layer .text-layer-badge').count() == 1, 'text layer badge missing'
    alpha_count = page.locator('.layer-canvas').last.evaluate('c => { const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data; let n=0; for(let i=3;i<d.length;i+=4) if(d[i]) n++; return n; }')
    assert alpha_count > 20, 'text did not render to its editable layer canvas'

    # Text content changes are structural history actions.
    page.locator('#editTextContent').click(); page.locator('#textContent').fill('墨屿 文字')
    page.locator('#applyTextDialog').click()
    assert text_layer(export_project(page))['textData']['text'] == '墨屿 文字', 'editing text did not update its metadata'
    page.locator('#undoBtn').click()
    assert text_layer(export_project(page))['textData']['text'] == '墨屿 Art', 'text content undo failed'
    page.locator('#redoBtn').click()
    assert text_layer(export_project(page))['textData']['text'] == '墨屿 文字', 'text content redo failed'

    # Typography controls update editable metadata and raster output.
    page.locator('#textFont').select_option('serif')
    page.locator('#textSize').fill('30')
    page.locator('#textWeight').select_option('700')
    page.locator('#textColor').fill('#e34a38')
    page.locator('#textAlign').select_option('center')
    styled = text_layer(export_project(page))['textData']
    assert (styled['font'], styled['fontSize'], styled['weight'], styled['color'], styled['align']) == ('serif', 30, '700', '#e34a38', 'center'), f'typography controls did not persist: {styled}'
    red_pixels = page.locator('.layer-canvas').last.evaluate('''c => { const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data; let n=0; for(let i=0;i<d.length;i+=4) if(d[i]>150 && d[i]>d[i+1]*1.3 && d[i]>d[i+2]*1.2 && d[i+3]>0)n++; return n; }''')
    assert red_pixels > 10, f'text color was not rendered: {red_pixels}'

    # Move the text using the box interior.
    box = geometry(page, styled)
    start = (box['cx'], box['cy']); end = (start[0] + 26, start[1] + 18)
    drag_canvas(page, start, end)
    moved = text_layer(export_project(page))['textData']
    assert_close(moved['x'], styled['x'] + 26); assert_close(moved['y'], styled['y'] + 18)
    page.locator('#undoBtn').click()
    undone_move = text_layer(export_project(page))['textData']
    assert_close(undone_move['x'], styled['x']); assert_close(undone_move['y'], styled['y'])
    page.locator('#redoBtn').click()
    moved = text_layer(export_project(page))['textData']
    assert_close(moved['x'], styled['x'] + 26); assert_close(moved['y'], styled['y'] + 18)

    # Corner handle scales uniformly; history restores the original object size.
    box = geometry(page, moved)
    drag_canvas(page, (box['x'] + box['w'], box['y']), (box['x'] + box['w'] + 34, box['y'] - 20))
    scaled = text_layer(export_project(page))['textData']
    assert scaled['scaleX'] > moved['scaleX'] * 1.1 and scaled['scaleY'] > moved['scaleY'] * 1.1, f'corner handle did not scale text: {scaled}'
    page.locator('#undoBtn').click()
    restored_scale = text_layer(export_project(page))['textData']
    assert_close(restored_scale['scaleX'], moved['scaleX']); assert_close(restored_scale['scaleY'], moved['scaleY'])
    page.locator('#redoBtn').click()
    scaled = text_layer(export_project(page))['textData']

    # Top rotation handle rotates the editable object and remains undoable.
    box = geometry(page, scaled)
    radius = box['h'] / 2 + 24
    start = (box['cx'], box['cy'] - radius)
    end = (box['cx'] + radius * .5, box['cy'] - radius * 0.8660254)
    drag_canvas(page, start, end)
    rotated = text_layer(export_project(page))['textData']
    assert abs(rotated['rotation']) > 15, f'rotation handle did not rotate text: {rotated}'
    page.locator('#undoBtn').click()
    undo_rotation = text_layer(export_project(page))['textData']
    assert_close(undo_rotation['rotation'], scaled['rotation'])
    page.locator('#redoBtn').click()
    rotated = text_layer(export_project(page))['textData']

    # Layer ordering and duplication retain the editable source object.
    page.locator('#duplicateLayer').click()
    duplicate = export_project(page)
    text_layers = [layer for layer in duplicate['layers'] if layer.get('textData')]
    assert len(text_layers) == 2 and text_layers[0]['textData'] == text_layers[1]['textData'], 'duplicating a text layer lost its editable metadata'
    page.locator('.layer-row.text-layer').last.locator('button[title="下移图层"]').click()
    reordered = export_project(page)
    assert sum(bool(layer.get('textData')) for layer in reordered['layers']) == 2, 'reordering a text layer lost metadata'
    page.locator('#mergeDownLayer').click()
    assert page.locator('.layer-canvas').count() == 3, 'merge protection flattened an editable text layer'
    assert '文字可编辑性' in page.locator('#statusToast').inner_text(), 'text merge protection message missing'

    # Save, reload and verify local draft restores both text metadata and rendered output.
    page.locator('#saveBtn').click()
    page.wait_for_function("document.querySelector('#saveState').textContent.includes('已保存在本机')", timeout=10000)
    page.reload(wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
    page.wait_for_function("document.querySelectorAll('.layer-row.text-layer').length === 2", timeout=10000)
    assert page.locator('.layer-row.text-layer').count() == 2, 'IndexedDB draft did not restore text layers'
    after_draft = export_project(page)
    assert sum(bool(layer.get('textData')) for layer in after_draft['layers']) == 2, 'draft text metadata missing'

    # The .moyu v4 roundtrip preserves the editable object; resizing carries its position along.
    page.locator('#duplicateLayer').click()
    saved = export_project(page)
    saved['title'] = '文字工程往返验证'
    assert saved['version'] == 4 and all(layer.get('textData') for layer in saved['layers'] if layer['name'].startswith('文字')), 'v4 project omitted text metadata'
    open_project(page, export_project_to_temp(page, saved), 320, 260)
    before_resize = text_layer(export_project(page))['textData']
    page.locator('#canvasSizeBtn').click()
    page.locator('#canvasWidth').fill('360'); page.locator('#canvasHeight').fill('280')
    page.locator('#applyCanvasSize').click()
    page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('360 × 280')")
    after_resize = text_layer(export_project(page))['textData']
    assert_close(after_resize['x'], before_resize['x'] + 20); assert_close(after_resize['y'], before_resize['y'] + 10)
    assert after_resize['text'] == before_resize['text'] and after_resize['rotation'] == before_resize['rotation'], 'canvas resize damaged editable text metadata'

    # PNG remains a normal transparent raster export with visible text.
    with page.expect_download(timeout=30000) as info:
        page.locator('#exportBtn').click()
    image = Image.open(info.value.path()).convert('RGBA')
    assert image.size == (360, 280), f'PNG export size incorrect: {image.size}'
    pixels = image.tobytes()
    assert sum(pixels[index + 3] > 0 for index in range(0, len(pixels), 4)) > 30, 'PNG export omitted rendered text'
    assert sum(pixels[index] > 150 and pixels[index] > pixels[index + 1] * 1.2 and pixels[index + 3] > 0 for index in range(0, len(pixels), 4)) > 5, 'PNG export omitted the styled text color'


def export_project_to_temp(page, project):
    # Use a deterministic file fixture for a confirmed project import, including its textData fields.
    path = '/tmp/moyu-text-roundtrip.moyu'
    Path(path).write_text(json.dumps(project, ensure_ascii=False))
    return path


def run():
    fixture = '/tmp/moyu-text-fixture.moyu'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1280, 'height': 900}, accept_downloads=True)
        page = context.new_page(); errors = []; page.on('pageerror', lambda err: errors.append(str(err))); page.on('dialog', lambda dialog: dialog.accept())
        page.goto(BASE, wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
        run_text_suite(page, fixture)
        assert not errors, errors
        print('PASS editable text: add/edit/style/move/scale/rotate/layer order/duplicate/merge guard/undo-redo/.moyu v4/draft/resize/PNG')
        context.close(); browser.close()


if __name__ == '__main__':
    run()
