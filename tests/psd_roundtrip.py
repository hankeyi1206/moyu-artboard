import base64, io, json, os
from pathlib import Path
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

BASE = os.environ.get('MOYU_BASE_URL', 'http://127.0.0.1:4198/')

def data_url(image):
    out = io.BytesIO(); image.save(out, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode()

def make_fixture(path):
    paper = Image.new('RGBA', (64, 64), (38, 94, 74, 255))
    ink = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
    for y in range(10, 44):
        for x in range(8, 48): ink.putpixel((x, y), (230, 103, 65, 255))
    alt = Image.new('RGBA', (64, 64), (0, 0, 0, 0)); alt.putpixel((0, 0), (255, 255, 255, 255))
    project = {
        'format': 'moyu-artboard', 'version': 2, 'title': 'PSD 回归', 'width': 64, 'height': 64,
        'activeId': 'ink', 'animLayerId': 'ink', 'frameIndex': 0,
        'groups': [{'id': 'grp', 'name': '风景组', 'visible': True, 'collapsed': False}],
        'layers': [
            {'id': 'paper', 'name': '底纸', 'groupId': 'grp', 'opacity': 1, 'visible': True, 'blendMode': 'source-over', 'image': data_url(paper)},
            {'id': 'ink', 'name': '暖色笔触', 'groupId': None, 'opacity': .72, 'visible': True, 'blendMode': 'multiply', 'adjustments': {'brightness': 112, 'contrast': 100, 'saturation': 100, 'hue': 0, 'blur': 0}, 'image': data_url(ink)},
        ],
        'frames': [{'src': data_url(ink)}, {'src': data_url(alt)}],
    }
    Path(path).write_text(json.dumps(project))

def advanced_psd_base64(page):
    return page.evaluate("""() => {
      const make=(color)=>{const c=document.createElement('canvas');c.width=80;c.height=72;const x=c.getContext('2d');x.fillStyle=color;x.fillRect(6,7,30,24);return c;};
      const image=make('#d44362'), merged=make('#d44362');
      const out=new Uint8Array(window.agPsd.writePsd({width:80,height:72,bitsPerChannel:8,colorMode:3,children:[{name:'色相混合图层',canvas:image,blendMode:'hue'}],canvas:merged}));
      let binary=''; for(let i=0;i<out.length;i++) binary+=String.fromCharCode(out[i]); return btoa(binary);
    }""")

def open_inspector(page, width):
    if width < 821: page.locator('#inspectorToggle').click()

def run():
    fixture = '/tmp/moyu-psd-roundtrip.moyu'; make_fixture(fixture)
    with sync_playwright() as p:
        engine = os.environ.get('MOYU_BROWSER', 'chromium').lower()
        browser = p.webkit.launch(headless=True) if engine == 'webkit' else p.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
        for width, height in [(1440, 900), (375, 812)]:
            context = browser.new_context(viewport={'width': width, 'height': height}, accept_downloads=True)
            page = context.new_page(); errors = []
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('dialog', lambda dialog: dialog.accept())
            page.goto(BASE, wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
            assert page.evaluate("typeof window.agPsd?.readPsd === 'function'"), 'local PSD library did not load'
            page.locator('#projectInput').set_input_files(fixture)
            page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('64 × 64')")
            page.wait_for_timeout(300)
            before_path = None
            with page.expect_download(timeout=30000) as download:
                page.locator('#exportBtn').click()
            before_path = download.value.path()
            open_inspector(page, width)
            with page.expect_download(timeout=30000) as download:
                page.locator('#exportPsdBtn').click()
            psd_path = download.value.path()
            page.wait_for_function("document.querySelector('#statusToast').textContent.includes('隐藏的合成预览备份层')")
            export_notice = page.locator('#statusToast').inner_text()
            assert '动画' in export_notice and '栅格化' in export_notice, export_notice
            assert Path(psd_path).read_bytes()[:4] == b'8BPS', 'download is not a PSD file'
            page.locator('#psdInput').set_input_files(psd_path)
            page.wait_for_function("document.querySelector('#layerCount').textContent === '3'")
            assert page.locator('.layer-group-row .group-name').input_value() == '风景组'
            layer_names = page.locator('.layer-row .layer-name').evaluate_all('(fields)=>fields.map(field=>field.value)')
            assert set(layer_names) == {'底纸', '暖色笔触', '合成预览 · 外观备份（默认隐藏）'}, layer_names
            backup_hidden = page.locator('.layer-row').evaluate_all("rows=>rows.some(row=>row.querySelector('.layer-name')?.value==='合成预览 · 外观备份（默认隐藏）' && row.classList.contains('hidden-layer'))")
            assert backup_hidden, 'composite backup should import as hidden'
            assert page.locator('.layer-row.group-child .layer-name').evaluate_all('(fields)=>fields.map(field=>field.value)') == ['底纸']
            page.locator('.layer-row').evaluate_all("rows=>rows.find(row=>row.querySelector('.layer-name')?.value==='暖色笔触')?.click()")
            assert page.locator('#adjust-brightness').input_value() == '100', 'PSD should rasterize rather than preserve unsupported live adjustments'
            assert page.locator('.frame-card').count() == 0, 'PSD should not claim to preserve animation frames'
            after_path = None
            with page.expect_download(timeout=30000) as download:
                page.locator('#exportBtn').click()
            after_path = download.value.path()
            before = Image.open(before_path).convert('RGBA'); after = Image.open(after_path).convert('RGBA')
            assert ImageChops.difference(before, after).getbbox() is None, 'PSD roundtrip changed the visible composite'

            advanced = '/tmp/moyu-psd-advanced.psd'
            Path(advanced).write_bytes(base64.b64decode(advanced_psd_base64(page)))
            page.locator('#psdInput').set_input_files(advanced)
            page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('80 × 72')")
            assert '展平导入' in page.locator('#statusToast').inner_text(), page.locator('#statusToast').inner_text()
            assert page.locator('#layerCount').inner_text() == '1', 'unsupported blend mode should import as one composite layer'
            assert page.locator('.layer-row .layer-name').input_value() == 'PSD 合成预览（已展平）'
            pixel = page.locator('.layer-canvas').evaluate('(c)=>Array.from(c.getContext("2d").getImageData(10,10,1,1).data)')
            assert pixel[0] > 180 and pixel[3] == 255, ('flattened composite pixel missing', pixel)
            page.evaluate("window.agPsd.writePsd = () => { throw new Error('回归测试模拟 PSD 写入失败'); }; true")
            with page.expect_download(timeout=30000) as download:
                page.locator('#exportPsdBtn').click()
            fallback_path = download.value.path()
            fallback = Image.open(fallback_path).convert('RGBA')
            assert fallback.size == (80, 72) and fallback.getpixel((10, 10))[0] > 180, 'PSD write failure did not produce the composite PNG fallback'
            assert '已导出合成 PNG' in page.locator('#statusToast').inner_text()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), ('horizontal overflow', width)
            assert not errors, errors
            print('PASS', width, 'PSD layer/group/opacity/blend roundtrip, hidden composite fallback, unsupported blend flatten import')
            context.close()
        if engine != 'webkit':
            context = browser.new_context(viewport={'width': 390, 'height': 844})
            page = context.new_page(); page.goto(BASE, wait_until='networkidle')
            page.wait_for_function("async()=>{const r=await navigator.serviceWorker?.getRegistration();if(!r?.active)return false;const c=await caches.open('moyu-artboard-shell-v7');return Boolean(await c.match('./vendor/ag-psd-34.2.6.bundle.js'))}", timeout=15000)
            context.set_offline(True); page.reload(wait_until='networkidle', timeout=15000)
            assert page.evaluate("typeof window.agPsd?.readPsd === 'function'"), 'PSD library did not load offline from the app cache'
            print('PASS offline service-worker cache includes the local PSD reader/writer')
            context.close()
        browser.close()

if __name__ == '__main__': run()
