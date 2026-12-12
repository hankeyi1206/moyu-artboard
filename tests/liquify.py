import base64, io, json
from pathlib import Path
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4198/'


def make_project(path):
    image = Image.new('RGBA', (128, 128), (0, 0, 0, 0))
    ImageDraw.Draw(image).rectangle((47, 38, 52, 90), fill=(32, 98, 190, 255))
    output = io.BytesIO(); image.save(output, 'PNG')
    data = 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode()
    project = {'format': 'moyu-artboard', 'version': 2, 'title': '液化测试', 'width': 128, 'height': 128,
               'activeId': 'test-layer', 'layers': [{'id': 'test-layer', 'name': '蓝色标记', 'opacity': 1,
               'visible': True, 'image': data}], 'groups': [], 'frames': []}
    Path(path).write_text(json.dumps(project))


def image_bytes(page):
    return page.locator('.layer-canvas').last.evaluate('(c)=>Array.from(c.getContext("2d").getImageData(0,0,c.width,c.height).data)')


def drag_desktop(page):
    box = page.locator('#artboard').bounding_box()
    def point(x, y): return box['x'] + x * box['width'] / 128, box['y'] + y * box['height'] / 128
    page.mouse.move(*point(30, 64)); page.mouse.down()
    page.mouse.move(*point(92, 64), steps=12); page.mouse.up()


def drag_touch(page):
    page.evaluate("""() => {
      const board=document.querySelector('#artboard'), viewport=document.querySelector('#viewport'), r=board.getBoundingClientRect();
      const point=(x,y)=>({clientX:r.left+x*r.width/128,clientY:r.top+y*r.height/128});
      const send=(type,id,x)=>{const p=point(x,64);viewport.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:id,pointerType:'touch',pressure:.5,button:0,buttons:type==='pointerup'?0:1,isPrimary:true,...p}));};
      send('pointerdown',71,30); for(let x=35;x<=90;x+=5) send('pointermove',71,x); send('pointerup',71,92);
    }""")


def run():
    path = '/tmp/moyu-liquify.moyu'; make_project(path)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width, height in [(1440, 900), (375, 812)]:
            context = browser.new_context(viewport={'width': width, 'height': height}, accept_downloads=True)
            page = context.new_page(); errors = []
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(BASE, wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
            page.locator('#projectInput').set_input_files(path)
            page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('128 × 128')")
            page.wait_for_timeout(250)
            if width < 821: page.locator('#inspectorToggle').click()
            page.locator('#liquifyRadius').evaluate("e=>{e.value='18';e.dispatchEvent(new Event('input',{bubbles:true}))}")
            page.locator('#liquifyStrength').evaluate("e=>{e.value='100';e.dispatchEvent(new Event('input',{bubbles:true}))}")
            assert page.locator('#liquifyRadiusValue').inner_text() == '18 px'
            assert page.locator('#liquifyStrengthValue').inner_text() == '100%'
            if width < 821: page.locator('#closeInspector').click()
            page.locator('[data-tool=liquify]').click()
            before = image_bytes(page)
            if width < 821: drag_touch(page)
            else: drag_desktop(page)
            after = image_bytes(page)
            assert before != after, 'liquify stroke did not deform canvas pixels'
            assert page.locator('#undoBtn').is_enabled(), 'liquify did not create an undo action'
            page.locator('#undoBtn').click(); assert image_bytes(page) == before, 'liquify undo did not restore source pixels'
            page.locator('#redoBtn').click(); assert image_bytes(page) == after, 'liquify redo did not restore deformed pixels'
            if width < 821: page.locator('#inspectorToggle').click()
            with page.expect_download() as download: page.locator('#exportProjectBtn').click()
            exported = json.loads(Path(download.value.path()).read_text())
            assert exported['liquifyRadius'] == 18 and exported['liquifyStrength'] == 100, 'liquify settings did not roundtrip in project'
            page.wait_for_timeout(1800)
            page.reload(wait_until='networkidle')
            page.wait_for_function("document.querySelector('#projectName').value === '液化测试'")
            if width < 821: page.locator('#inspectorToggle').click()
            assert page.locator('#liquifyRadius').input_value() == '18', 'liquify radius was not restored from local draft'
            assert page.locator('#liquifyStrength').input_value() == '100', 'liquify strength was not restored from local draft'
            assert image_bytes(page) == after, 'deformed pixels did not survive local draft restore'
            if width == 1440:
                page.locator('#canvasSizeBtn').click()
                page.locator('#canvasWidth').fill('2500'); page.locator('#canvasHeight').fill('2048')
                page.locator('#applyCanvasSize').click()
                page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('2500 × 2048')")
                page.locator('[data-tool=liquify]').click()
                board = page.locator('#artboard').bounding_box()
                page.mouse.click(board['x'] + board['width'] / 2, board['y'] + board['height'] / 2)
                page.wait_for_function("document.querySelector('#statusToast').textContent.includes('超过 500 万像素')")
                assert page.locator('#undoBtn').is_disabled(), 'large-canvas guard unexpectedly started an edit'
            assert not errors, errors
            print('PASS', width, 'liquify displacement, undo/redo,', 'touch input,' if width < 821 else 'mouse input and high-res guard,', 'project/draft settings')
            context.close()
        browser.close()


if __name__ == '__main__': run()
