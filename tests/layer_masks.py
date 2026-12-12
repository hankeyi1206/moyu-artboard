import base64, io, json, os
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

BASE = os.environ.get('MOYU_BASE_URL', 'http://127.0.0.1:4198/')


def data_url(image):
    out = io.BytesIO(); image.save(out, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode()


def project_file(path, animated=False):
    red = Image.new('RGBA', (64, 64), (235, 42, 32, 255))
    blue = Image.new('RGBA', (64, 64), (28, 95, 225, 255))
    green = Image.new('RGBA', (64, 64), (20, 190, 95, 255))
    project = {
        'format': 'moyu-artboard', 'version': 2, 'title': '蒙版端到端回归', 'width': 64, 'height': 64,
        'activeId': 'paint', 'animLayerId': 'paint' if animated else None, 'frameIndex': 0,
        'layers': [{'id': 'paint', 'name': '测试绘画', 'opacity': 1, 'visible': True,
                    'blendMode': 'source-over', 'image': data_url(red)}],
        'frames': [{'src': data_url(red)}, {'src': data_url(green if animated else blue)}] if animated else [],
    }
    Path(path).write_text(json.dumps(project))


def open_project(page, path):
    project = json.loads(Path(path).read_text())
    page.locator('#projectInput').set_input_files(path)
    page.wait_for_function("size=>document.querySelector('#dimensionLabel').textContent.includes(size)", arg=f"{project['width']} × {project['height']}")
    page.wait_for_timeout(250)


def art_xy(page, x, y, width=64, height=64):
    box = page.locator('#artboard').bounding_box()
    return box['x'] + x * box['width'] / width, box['y'] + y * box['height'] / height


def drag(page, points, width=64, height=64):
    x, y = art_xy(page, *points[0], width, height)
    page.mouse.move(x, y); page.mouse.down()
    for px, py in points[1:]: page.mouse.move(*art_xy(page, px, py, width, height), steps=5)
    page.mouse.up()


def rgba(page, x, y):
    return page.locator('.layer-canvas').last.evaluate('(c,p)=>Array.from(c.getContext("2d").getImageData(p[0],p[1],1,1).data)', [x, y])


def png_download(page):
    with page.expect_download(timeout=30000) as info: page.locator('#exportBtn').click()
    return Image.open(info.value.path()).convert('RGBA')


def open_inspector(page, width):
    if width < 821 and not page.locator('#inspector').evaluate("e=>e.classList.contains('open')"):
        page.locator('#inspectorToggle').click()


def close_inspector(page, width):
    if width < 821 and page.locator('#inspector').evaluate("e=>e.classList.contains('open')"):
        page.locator('#closeInspector').click()


def mask_stroke(page, engine, width, mobile_touch=False):
    if mobile_touch and engine == 'chromium':
        box = page.locator('#artboard').bounding_box(); cdp = page.context.new_cdp_session(page)
        def pt(x, y): return {'x': box['x'] + x * box['width'] / 64, 'y': box['y'] + y * box['height'] / 64, 'radiusX': 2, 'radiusY': 2, 'force': 1, 'id': 7}
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [pt(17, 32)]})
        for i in range(1, 9): cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [pt(17 + 29 * i / 8, 32)]})
        assert rgba(page, 32, 32)[3] == 0, 'touch mask stroke was not visible before pointer release'
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); cdp.detach()
    else:
        start = art_xy(page, 17, 32); end = art_xy(page, 46, 32)
        page.mouse.move(*start); page.mouse.down(); page.mouse.move(*end, steps=8)
        assert rgba(page, 32, 32)[3] == 0, 'mask stroke was not visible before pointer release'
        page.mouse.up()
    page.wait_for_function("[...document.querySelectorAll('.layer-canvas')].at(-1)?.getContext('2d').getImageData(32,32,1,1).data[3] === 0")


def run_visual_history_roundtrip(page, width, engine):
    fixture = '/tmp/moyu-mask-roundtrip.moyu'; project_file(fixture)
    open_project(page, fixture); open_inspector(page, width)
    assert page.locator('#layerStack canvas').count() == 1, 'a layer without a mask allocated an unnecessary render cache'
    page.locator('#addMaskBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 1, 'mask thumbnail was not created'
    assert page.locator('#layerStack canvas').count() == 2, 'enabled mask did not create its render cache on demand'
    page.locator('#undoBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 0 and rgba(page, 32, 32)[0] > 200, 'adding a mask was not undoable'
    page.locator('#redoBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 1, 'adding a mask was not redoable'
    page.locator('#sizeSlider').fill('20'); page.locator('#opacitySlider').fill('100'); page.locator('#maskHideBtn').click()
    close_inspector(page, width)
    assert rgba(page, 32, 32)[0] > 200, 'unmasked display pixels should remain visible'
    mask_stroke(page, engine, width, mobile_touch=width < 821)
    screen = rgba(page, 32, 32)
    assert screen[3] == 0, ('mask did not update the visible layer composite', screen, width, engine)
    assert rgba(page, 7, 7)[0] > 200, 'mask stroke changed pixels outside its path'
    png = png_download(page)
    assert png.getpixel((32, 32))[3] == 0 and png.getpixel((7, 7))[0] > 200, 'PNG export does not match the masked preview'

    open_inspector(page, width); page.locator('#maskShowBtn').click(); close_inspector(page, width)
    page.mouse.click(*art_xy(page, 32, 32))
    assert rgba(page, 32, 32)[3] > 240, 'white mask brush did not restore the layer'
    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] == 0, 'white mask brush undo failed'
    page.locator('#redoBtn').click()
    assert rgba(page, 32, 32)[3] > 240, 'white mask brush redo failed'
    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] == 0, 'restoring the hidden region before inversion failed'

    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] > 240, 'mask stroke undo failed'
    page.locator('#redoBtn').click()
    assert rgba(page, 32, 32)[3] == 0, 'mask stroke redo failed'
    open_inspector(page, width)
    page.locator('#invertMaskBtn').click()
    assert rgba(page, 32, 32)[3] > 240 and rgba(page, 7, 7)[3] == 0, 'mask inversion did not reverse visible/hidden regions'
    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] == 0 and rgba(page, 7, 7)[0] > 200, 'mask inversion undo failed'
    page.locator('#redoBtn').click()
    assert rgba(page, 32, 32)[3] > 240 and rgba(page, 7, 7)[3] == 0, 'mask inversion redo failed'
    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] == 0 and rgba(page, 7, 7)[0] > 200, 'restoring the original mask after inversion failed'
    page.locator('#toggleMaskBtn').click()
    assert rgba(page, 32, 32)[0] > 200, 'disabling a mask did not restore the layer'
    assert page.locator('#layerStack canvas').count() == 1, 'disabling a mask did not release its render cache'
    page.locator('#undoBtn').click()
    assert rgba(page, 32, 32)[3] == 0, 'mask enable/disable undo failed'
    assert page.locator('#layerStack canvas').count() == 2, 'undo did not rebuild the enabled mask cache'
    page.locator('#redoBtn').click()
    assert rgba(page, 32, 32)[0] > 200, 'mask enable/disable redo failed'
    assert page.locator('#layerStack canvas').count() == 1, 'redo did not release the disabled mask cache'
    page.locator('#toggleMaskBtn').click()
    assert page.locator('#layerStack canvas').count() == 2, 'reenabling a mask did not allocate its cache again'
    page.locator('#removeMaskBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 0 and rgba(page, 32, 32)[0] > 200, 'mask deletion failed'
    assert page.locator('#layerStack canvas').count() == 1, 'removing a mask did not release its render cache'
    page.locator('#undoBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 1 and rgba(page, 32, 32)[3] == 0, 'mask deletion undo failed'
    page.locator('#redoBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 0, 'mask deletion redo failed'
    page.locator('#undoBtn').click()
    assert page.locator('.layer-mask-thumb').count() == 1, 'mask restoration after redo failed'
    close_inspector(page, width)

    open_inspector(page, width)
    page.locator('#canvasSizeFromInspector').click()
    page.locator('#canvasWidth').fill('96'); page.locator('#canvasHeight').fill('80')
    page.locator('#applyCanvasSize').click()
    page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('96 × 80')")
    assert rgba(page, 48, 40)[3] == 0 and rgba(page, 23, 16)[0] > 200, 'canvas resize did not preserve centered artwork and mask'

    with page.expect_download(timeout=30000) as info: page.locator('#exportProjectBtn').click()
    project_path = info.value.path(); exported = json.loads(Path(project_path).read_text())
    assert exported['version'] == 3 and isinstance(exported['layers'][0]['mask'], str), 'v3 .moyu export omitted the editable mask'
    open_project(page, project_path)
    assert page.locator('.layer-mask-thumb').count() == 1, '.moyu import did not restore the mask control'
    assert rgba(page, 48, 40)[3] == 0, '.moyu roundtrip changed mask rendering'

    page.evaluate("document.querySelector('#saveBtn').click()"); page.wait_for_timeout(1800)
    page.reload(wait_until='networkidle'); page.wait_for_timeout(900); open_inspector(page, width)
    assert page.locator('.layer-mask-thumb').count() == 1, 'IndexedDB draft did not restore the mask'
    assert rgba(page, 48, 40)[3] == 0 and rgba(page, 23, 16)[0] > 200, 'draft roundtrip changed artwork or mask'

    with page.expect_download(timeout=30000) as info: page.locator('#exportPsdBtn').click()
    psd_path = info.value.path()
    assert Path(psd_path).read_bytes()[:4] == b'8BPS', 'mask PSD export did not produce a PSD file'
    notice = page.locator('#statusToast').inner_text()
    assert '可编辑的 PSD 位图蒙版' in notice, ('PSD editable mask notice missing', notice)
    before = png_download(page)
    page.locator('#psdInput').set_input_files(psd_path)
    page.wait_for_function("document.querySelector('#layerCount').textContent === '1'")
    assert page.locator('.layer-mask-thumb').count() == 1, 'PSD roundtrip did not restore an editable layer mask'
    assert '可编辑位图蒙版' in page.locator('#statusToast').inner_text(), 'PSD import did not confirm its editable mask'
    after = png_download(page)
    assert ImageChopsDifference(before, after), 'PSD editable mask roundtrip changed visible output'
    pixels = page.locator('.layer-canvas').last.evaluate('(c)=>({hidden:Array.from(c.getContext("2d").getImageData(48,40,1,1).data), visible:Array.from(c.getContext("2d").getImageData(23,16,1,1).data)})')
    assert pixels['hidden'][3] == 0 and pixels['visible'][3] > 240, ('PSD roundtrip changed editable mask pixels', pixels)

    page.evaluate("() => { const original = window.agPsd.writePsd; window.__originalWritePsd = original; window.agPsd.writePsd = (psd, options) => { if (psd.children.some(node => node.mask || node.children?.some(child => child.mask))) throw new Error('simulated mask channel writer failure'); return original(psd, options); }; }")
    with page.expect_download(timeout=30000) as info: page.locator('#exportPsdBtn').click()
    fallback_psd = info.value.path()
    assert Path(fallback_psd).read_bytes()[:4] == b'8BPS', 'mask writer failure did not create a PSD fallback'
    fallback_notice = page.locator('#statusToast').inner_text()
    assert '警告' in fallback_notice and '隐藏合成备份' in fallback_notice and '.moyu' in fallback_notice, ('mask fallback warning/backup missing', fallback_notice)
    page.evaluate('window.agPsd.writePsd = window.__originalWritePsd; delete window.__originalWritePsd')
    page.locator('#psdInput').set_input_files(fallback_psd)
    page.wait_for_function("document.querySelector('#layerCount').textContent === '2'")
    assert page.locator('.layer-mask-thumb').count() == 0, 'rasterized PSD fallback falsely claims to preserve its mask'
    backup_rows = page.locator('.layer-row').evaluate_all("rows=>rows.filter(row=>row.querySelector('.layer-name')?.value.includes('合成预览')).map(row=>({name:row.querySelector('.layer-name').value, hidden:row.classList.contains('hidden-layer')}))")
    assert len(backup_rows) == 1 and backup_rows[0]['hidden'], 'PSD mask fallback composite backup is not hidden'
    fallback_after = png_download(page)
    assert ImageChopsDifference(before, fallback_after), 'PSD raster fallback changed visible composite'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), ('mobile horizontal overflow', width)


def ImageChopsDifference(a, b):
    from PIL import ImageChops
    return ImageChops.difference(a, b).getbbox() is None


def run_gif_mask(page, width):
    fixture = '/tmp/moyu-mask-gif.moyu'; project_file(fixture, animated=True)
    open_project(page, fixture); open_inspector(page, width)
    page.locator('#addMaskBtn').click(); page.locator('#sizeSlider').fill('20'); page.locator('#opacitySlider').fill('100'); page.locator('#maskHideBtn').click()
    close_inspector(page, width); mask_stroke(page, 'chromium', width)
    with page.expect_download(timeout=30000) as info: page.locator('#exportGifBtn').click()
    gif = Image.open(info.value.path()); assert gif.n_frames == 2, 'masked GIF frame count changed'
    for i in range(gif.n_frames):
        gif.seek(i); frame = gif.convert('RGBA')
        assert frame.getpixel((32, 32))[3] == 0, ('GIF did not apply the layer mask', i, frame.getpixel((32, 32)))
    assert rgba(page, 32, 32)[3] == 0 and rgba(page, 7, 7)[0] > 200, 'GIF export left the on-screen mask cache on a different frame'


def run_merge_mask(page):
    blue = Image.new('RGBA', (64, 64), (25, 90, 220, 255))
    red = Image.new('RGBA', (64, 64), (235, 42, 32, 255))
    project = {'format': 'moyu-artboard', 'version': 2, 'title': '蒙版合并回归', 'width': 64, 'height': 64,
               'activeId': 'top', 'layers': [
                   {'id': 'bottom', 'name': '蓝底', 'opacity': 1, 'visible': True, 'image': data_url(blue)},
                   {'id': 'top', 'name': '红层', 'opacity': 1, 'visible': True, 'image': data_url(red)}], 'frames': []}
    fixture = '/tmp/moyu-mask-merge.moyu'; Path(fixture).write_text(json.dumps(project)); open_project(page, fixture)
    page.locator('#addMaskBtn').click(); page.locator('#sizeSlider').fill('20'); page.locator('#opacitySlider').fill('100'); page.locator('#maskHideBtn').click()
    mask_stroke(page, 'chromium', 1440); before = png_download(page)
    page.locator('#mergeDownLayer').click()
    assert page.locator('#layerCount').inner_text() == '1', 'masked merge did not collapse the two layers'
    assert page.locator('#layerStack canvas').count() == 1, 'masked merge retained the removed layer render cache'
    merged = png_download(page); assert ImageChopsDifference(before, merged), 'mask merge changed the visible composite'
    page.locator('#undoBtn').click()
    assert page.locator('#layerCount').inner_text() == '2' and page.locator('.layer-mask-thumb').count() == 1, 'merge undo did not restore the source mask'
    assert page.locator('#layerStack canvas').count() == 2, 'merge undo did not rebuild the restored mask render cache'
    undone = png_download(page); assert ImageChopsDifference(before, undone), 'mask merge undo changed the composite'
    page.locator('#redoBtn').click()
    assert page.locator('#layerCount').inner_text() == '1', 'mask merge redo failed'
    assert page.locator('#layerStack canvas').count() == 1, 'merge redo did not release the removed layer render cache'
    redone = png_download(page); assert ImageChopsDifference(before, redone), 'mask merge redo changed the composite'


def run():
    engine = os.environ.get('MOYU_BROWSER', 'chromium').lower()
    widths = [(375, 812)] if engine == 'webkit' else [(1440, 900), (375, 812)]
    with sync_playwright() as p:
        browser = p.webkit.launch(headless=True) if engine == 'webkit' else p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width, height in widths:
            context = browser.new_context(viewport={'width': width, 'height': height}, has_touch=width < 821, is_mobile=width < 821, accept_downloads=True)
            page = context.new_page(); errors = []; page.on('pageerror', lambda err: errors.append(str(err))); page.on('dialog', lambda dialog: dialog.accept())
            page.goto(BASE, wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
            run_visual_history_roundtrip(page, width, engine)
            if engine == 'chromium' and width == 1440:
                run_gif_mask(page, width); run_merge_mask(page)
            assert not errors, errors
            print('PASS', engine, width, 'mask preview/export/history/inversion/toggle/delete/resize, .moyu v3, IndexedDB draft, PSD editable mask roundtrip + writer-failure hidden-composite fallback' + (' and masked GIF/merge undo-redo' if engine == 'chromium' and width == 1440 else ''))
            context.close()
        browser.close()


if __name__ == '__main__': run()
