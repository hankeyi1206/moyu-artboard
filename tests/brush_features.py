import base64, io, json
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4198/'
FIXTURE = Path('/tmp/moyu-brush-features.moyu')


def blank_project(path=FIXTURE, width=160, height=160):
    image = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    out = io.BytesIO(); image.save(out, 'PNG')
    data = 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode()
    project = {'format': 'moyu-artboard', 'version': 1, 'title': '笔刷功能回归', 'width': width, 'height': height,
               'activeId': 'blank', 'layers': [{'id': 'blank', 'name': '空白', 'opacity': 1, 'visible': True, 'image': data}], 'frames': []}
    Path(path).write_text(json.dumps(project))
    return path


def open_project(page, path=FIXTURE, width=160, height=160):
    page.locator('#projectInput').set_input_files(str(path))
    page.wait_for_function(f"document.querySelector('#dimensionLabel').textContent.includes('{width} × {height}')")
    page.wait_for_timeout(250)


def stroke(page, pointer_id, pointer_type, points, pressure=0.5):
    page.evaluate('''({pointerId, pointerType, points, pressure}) => {
      const viewport = document.querySelector('#viewport'), board = document.querySelector('#artboard');
      const r = board.getBoundingClientRect(), w = Number(document.querySelector('#dimensionLabel').textContent.split(' × ')[0]);
      const h = Number(document.querySelector('#dimensionLabel').textContent.split(' × ')[1].split(' ')[0]);
      const send = (type, p) => viewport.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId, pointerType, pressure, button: 0, buttons: type === 'pointerup' ? 0 : 1,
        isPrimary: true, clientX: r.left + p[0] * r.width / w, clientY: r.top + p[1] * r.height / h
      }));
      send('pointerdown', points[0]);
      for (const point of points.slice(1)) send('pointermove', point);
      send('pointerup', points[points.length - 1]);
    }''', {'pointerId': pointer_id, 'pointerType': pointer_type, 'points': points, 'pressure': pressure})


def column_width(page, x, center_y, threshold=18):
    return page.locator('.layer-canvas').last.evaluate('''(canvas, args) => {
      const [x, center, threshold] = args, data = canvas.getContext('2d').getImageData(x, 0, 1, canvas.height).data, rows = [];
      for (let y = 0; y < canvas.height; y++) if (Math.abs(y - center) <= 14 && data[y * 4 + 3] > threshold) rows.push(y);
      return rows.length ? rows[rows.length - 1] - rows[0] + 1 : 0;
    }''', [x, center_y, threshold])


def path_span(page, x0, x1):
    return page.locator('.layer-canvas').last.evaluate('''(canvas, args) => {
      const [x0, x1] = args, data = canvas.getContext('2d').getImageData(x0, 0, x1 - x0, canvas.height).data, rows = new Set();
      for (let x = 0; x < x1 - x0; x++) for (let y = 0; y < canvas.height; y++) {
        if (data[(y * (x1 - x0) + x) * 4 + 3] > 18) rows.add(y);
      }
      return rows.size ? Math.max(...rows) - Math.min(...rows) + 1 : 0;
    }''', [x0, x1])


def soft_extent(page, x, center_y):
    return page.locator('.layer-canvas').last.evaluate('''(canvas, args) => {
      const [x, center] = args, data = canvas.getContext('2d').getImageData(x, 0, 1, canvas.height).data, rows = [];
      for (let y = 0; y < canvas.height; y++) if (Math.abs(y - center) <= 48 && data[y * 4 + 3] > 8) rows.push(y);
      return rows.length ? rows[rows.length - 1] - rows[0] + 1 : 0;
    }''', [x, center_y])


def ensure_panel(page, width):
    if width < 821:
        page.locator('#inspectorToggle').click()


def configure_page(page, width):
    page.set_viewport_size({'width': width, 'height': 900 if width > 821 else 812})
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_selector('.layer-canvas')
    ensure_panel(page, width)


def test_desktop(page):
    configure_page(page, 1440)
    assert page.locator('#stabilizationSlider').input_value() == '25'
    assert page.locator('#pressureSensitivitySlider').input_value() == '50'
    page.locator('#stabilizationSlider').fill('68')
    page.locator('#pressureSensitivitySlider').fill('75')
    page.locator('#brushPresetBtn').click()
    page.locator('[data-preset="ink"]').click()
    assert page.locator('#brushPreviewLabel').inner_text() == '钢笔墨线'
    assert page.locator('#brushPresets button').count() == 6

    with page.expect_download() as info:
        page.locator('#exportProjectBtn').click()
    exported = json.loads(Path(info.value.path()).read_text())
    assert exported['stabilization'] == 68 and exported['pressureSensitivity'] == 75
    assert exported['brushPreset'] == 'ink'

    page.locator('#stabilizationSlider').fill('0')
    page.locator('#pressureSensitivitySlider').fill('0')
    page.locator('#projectInput').set_input_files(info.value.path())
    page.wait_for_function("document.querySelector('#stabilizationSlider').value === '68' && document.querySelector('#pressureSensitivitySlider').value === '75'")
    assert page.locator('#brushPreviewLabel').inner_text() == '钢笔墨线'
    page.wait_for_function("document.querySelector('#saveState').textContent === '已保存在本机'", timeout=8000)
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(1200)
    assert page.locator('#stabilizationSlider').input_value() == '68'
    assert page.locator('#pressureSensitivitySlider').input_value() == '75'
    assert page.locator('#brushPreviewLabel').inner_text() == '钢笔墨线'

    blank_project()
    open_project(page)
    page.locator('#sizeSlider').fill('24')
    page.locator('#opacitySlider').fill('100')
    page.locator('#stabilizationSlider').fill('0')
    page.locator('#brushPresetBtn').click()
    page.locator('[data-preset="ink"]').click()
    page.locator('#pressureSensitivitySlider').fill('0')
    stroke(page, 81, 'pen', [(20, 25), (140, 25)], .2)
    stroke(page, 82, 'pen', [(20, 60), (140, 60)], .9)
    stroke(page, 83, 'mouse', [(20, 120), (140, 120)], .1)
    low = column_width(page, 80, 25)
    high = column_width(page, 80, 60)
    mouse_low = column_width(page, 80, 120)
    assert high > low * 1.7, f'pen pressure did not increase width: low={low}, high={high}'
    page.locator('#pressureSensitivitySlider').fill('100')
    stroke(page, 84, 'pen', [(20, 95), (140, 95)], .2)
    stroke(page, 85, 'mouse', [(20, 150), (140, 150)], .8)
    sensitive = column_width(page, 80, 95)
    mouse_high = column_width(page, 80, 150)
    assert sensitive > low * 1.45, f'pressure sensitivity did not change light-pressure response: {low} -> {sensitive}'
    assert abs(mouse_low - mouse_high) <= 1, f'mouse width changed with stylus pressure setting: {mouse_low} vs {mouse_high}'

    blank_project()
    open_project(page)
    page.locator('#sizeSlider').fill('24')
    page.locator('#opacitySlider').fill('100')
    page.locator('#stabilizationSlider').fill('0')
    page.locator('#pressureSensitivitySlider').fill('50')
    page.locator('#brushPresetBtn').click()
    page.locator('[data-preset="ink"]').click()
    stroke(page, 86, 'mouse', [(20, 48), (140, 48)], .5)
    ink_extent = soft_extent(page, 80, 48)
    page.locator('#brushPresetBtn').click()
    page.locator('[data-preset="airbrush"]').click()
    stroke(page, 87, 'mouse', [(20, 112), (140, 112)], .5)
    airbrush_extent = soft_extent(page, 80, 112)
    assert airbrush_extent > ink_extent * 1.35, f'airbrush preset did not create a softer, broader mark: {ink_extent} -> {airbrush_extent}'

    blank_project()
    open_project(page)
    page.locator('#sizeSlider').fill('4')
    page.locator('#opacitySlider').fill('100')
    page.locator('#stabilizationSlider').fill('0')
    zigzag = [(10, 80)] + [(x, 60 if i % 2 == 0 else 100) for i, x in enumerate(range(20, 151, 10))]
    stroke(page, 91, 'mouse', zigzag, .5)
    raw_span = path_span(page, 65, 95)
    blank_project()
    open_project(page)
    page.locator('#sizeSlider').fill('4')
    page.locator('#opacitySlider').fill('100')
    page.locator('#stabilizationSlider').fill('100')
    stroke(page, 92, 'mouse', zigzag, .5)
    smooth_span = path_span(page, 65, 95)
    assert smooth_span < raw_span * .8, f'stabilizer did not reduce jitter span: {raw_span} -> {smooth_span}'
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'desktop layout overflows horizontally'


def test_compact_browser(browser_type, name):
    browser = browser_type.launch(headless=True) if name == 'WebKit' else browser_type.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 390, 'height': 844}, accept_downloads=True)
    page = context.new_page(); errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    configure_page(page, 390)
    assert page.locator('#stabilizationSlider').is_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'{name} narrow layout overflows'
    page.locator('#stabilizationSlider').fill('80')
    page.locator('#sizeSlider').fill('6')
    stroke(page, 101, 'touch', [(24, 40), (65, 45), (105, 38)], .9)
    assert page.locator('#undoBtn').is_enabled(), f'{name} touch-like PointerEvent drawing did not create undo history'
    assert not errors, f'{name} page errors: {errors}'
    context.close(); browser.close()


def run():
    blank_project()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        page = context.new_page(); page.on('dialog', lambda dialog: dialog.accept())
        errors = []; page.on('pageerror', lambda error: errors.append(str(error)))
        test_desktop(page)
        assert not errors, f'Chromium page errors: {errors}'
        context.close(); browser.close()
        test_compact_browser(playwright.chromium, 'Chromium')
        test_compact_browser(playwright.webkit, 'WebKit')
    print('PASS brush stabilization, pressure response/fallback, presets, .moyu/local-draft persistence, Chromium/WebKit compact input')


if __name__ == '__main__':
    run()
