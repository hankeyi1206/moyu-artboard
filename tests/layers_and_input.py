import base64, io, json
from pathlib import Path
from PIL import Image, ImageDraw, ImageChops
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:4198/'

def data_url(image):
    out = io.BytesIO(); image.save(out, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode()

def project_file(path, layers, width=128, height=128, title='新功能回归'):
    value = {'format':'moyu-artboard','version':1,'title':title,'width':width,'height':height,
             'activeId':layers[-1]['id'],'layers':layers,'frames':[]}
    Path(path).write_text(json.dumps(value))

def filled_layer(name, color, box=None, size=128, **extra):
    image = Image.new('RGBA', (size, size), (0,0,0,0))
    if box:
        ImageDraw.Draw(image).rectangle(box, fill=color)
    else:
        image.paste(color, (0,0,size,size))
    return {'id':name.lower(),'name':name,'opacity':extra.pop('opacity',1),'visible':extra.pop('visible',True),
            'image':data_url(image), **extra}

def open_project(page, path):
    page.locator('#projectInput').set_input_files(path)
    page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('128 × 128')")
    page.wait_for_timeout(350)

def art_xy(page, x, y, width=128, height=128):
    box = page.locator('#artboard').bounding_box()
    return box['x'] + x * box['width'] / width, box['y'] + y * box['height'] / height

def drag_path(page, points, width=128, height=128):
    first = art_xy(page, *points[0], width, height)
    page.mouse.move(*first); page.mouse.down()
    for x, y in points[1:]: page.mouse.move(*art_xy(page, x, y, width, height), steps=4)
    page.mouse.up()

def rgba(page, x, y):
    return page.locator('.layer-canvas').last.evaluate('(c,p)=>Array.from(c.getContext("2d").getImageData(p[0],p[1],1,1).data)', [x,y])

def download_png(page):
    with page.expect_download(timeout=30000) as info: page.locator('#exportBtn').click()
    return Image.open(info.value.path()).convert('RGBA')

def name_layer_row(page, name):
    for index, field in enumerate(page.locator('.layer-row .layer-name').all()):
        if field.input_value() == name:
            page.locator('.layer-row').nth(index).evaluate('(row) => row.click()')
            return
    raise AssertionError(f'layer not found: {name}')

def test_merge(page, path):
    base = filled_layer('底色', (20,150,105,180), (8,8,92,92), opacity=.72)
    top = filled_layer('前景', (220,55,35,150), (30,25,112,104), opacity=.64)
    project_file(path, [base,top])
    open_project(page, path)
    page.locator('#layerBlendMode').select_option('source-over')
    page.locator('#adjustmentPanel summary').click()
    page.locator('#adjust-brightness').fill('112')
    page.locator('#adjustmentPanel summary').click()
    before = download_png(page)
    page.locator('#mergeDownLayer').click()
    page.wait_for_timeout(100)
    assert page.locator('.layer-canvas').count() == 1, 'merge did not remove upper layer'
    after = download_png(page)
    diff = ImageChops.difference(before, after).getbbox()
    assert diff is None, f'merge changed the visible composite: {diff}'
    page.locator('#undoBtn').click()
    assert page.locator('.layer-canvas').count() == 2, 'merge undo did not restore both layers'
    undone = download_png(page)
    assert ImageChops.difference(before, undone).getbbox() is None, 'merge undo changed composite'
    page.locator('#redoBtn').click()
    page.wait_for_timeout(150)
    assert page.locator('.layer-canvas').count() == 1, 'merge redo failed'
    redone = download_png(page)
    assert ImageChops.difference(after, redone).getbbox() is None, 'merge redo changed composite'
    page.locator('#undoBtn').click()
    # Legacy v1 project loading remains supported and the merge control reports a safe bottom-layer boundary.
    open_project(page, path)
    name_layer_row(page, '底色')
    page.locator('#mergeDownLayer').click()
    assert page.locator('.layer-canvas').count() == 2, 'bottom-layer merge should be a no-op'


def test_delete_history(page, path):
    project_file(path, [filled_layer('底层', (30,90,150,255), size=128), filled_layer('待删除', (0,0,0,0), size=128)])
    open_project(page, path)
    mobile_panel = page.locator('#inspectorToggle').is_visible()
    if mobile_panel: page.locator('#closeInspector').click()
    drag_path(page, [(20,20),(42,42)])
    assert page.locator('#undoBtn').is_enabled(), 'paint action should be undoable before layer deletion'
    if mobile_panel: page.locator('#inspectorToggle').click()
    page.locator('#deleteLayer').click()
    assert page.locator('#layerCount').inner_text() == '1', 'edited layer was not deleted'
    assert page.locator('#undoBtn').is_disabled(), 'history retained an action for a deleted layer'


def test_groups(page, path):
    project_file(path, [filled_layer('背景', (40,100,180,255), size=128), filled_layer('线稿', (20,20,20,255), (12,12,80,80), size=128)])
    open_project(page, path)
    page.locator('#addGroup').click()
    assert page.locator('.layer-group-row').count() == 1
    name_layer_row(page, '背景')
    page.locator('#layerGroupTarget').select_option(label='图层组 1')
    page.locator('#applyLayerGroup').click()
    assert page.locator('.layer-row.group-child').count() == 2, 'moving layer into group failed'
    group_eye = page.locator('.layer-group-row .group-eye')
    group_eye.click()
    assert page.locator('.layer-canvas').evaluate_all("cs=>cs.every(c=>c.style.display==='none')"), 'group hide did not hide children'
    group_eye.click()
    page.locator('.layer-group-row .group-collapse').click()
    assert page.locator('.layer-row.group-child').count() == 0, 'collapse did not hide children in list'
    page.locator('.layer-group-row .group-collapse').click()
    page.evaluate("document.querySelector('#saveBtn').click()"); page.wait_for_timeout(500)
    with page.expect_download(timeout=30000) as info: page.locator('#exportProjectBtn').click()
    export = json.loads(Path(info.value.path()).read_text())
    assert export['version'] == 3 and len(export['groups']) == 1
    assert all(layer['groupId'] == export['groups'][0]['id'] for layer in export['layers']), 'group membership absent from project'
    open_project(page, info.value.path())
    assert page.locator('.layer-group-row').count() == 1 and page.locator('.layer-row.group-child').count() == 2, 'project group roundtrip failed'
    page.wait_for_timeout(1900); page.reload(wait_until='networkidle'); page.wait_for_timeout(900)
    assert page.locator('.layer-group-row').count() == 1 and page.locator('.layer-row.group-child').count() == 2, 'draft group roundtrip failed'
    if page.locator('#inspectorToggle').is_visible(): page.locator('#inspectorToggle').click()
    name_layer_row(page, '背景'); page.locator('#ungroupLayer').click()
    assert page.locator('.layer-row.group-child').count() == 1, 'ungroup active layer failed'
    page.locator('.layer-group-row .group-ungroup').click()
    assert page.locator('.layer-group-row').count() == 0 and page.locator('.layer-row').count() == 2, 'ungrouping group deleted its layers'
    name_layer_row(page, '背景'); page.locator('#addGroup').click()
    name_layer_row(page, '线稿'); page.locator('#addGroup').click()
    group_names = lambda: page.locator('.layer-group-row .group-name').evaluate_all('(fields) => fields.map(field => field.value)')
    assert group_names() == ['图层组 2', '图层组 1'], f'initial group stack order mismatch: {group_names()}'
    group_one_index = page.locator('.layer-group-row').evaluate_all("rows => rows.findIndex(row => row.querySelector('.group-name').value === '图层组 1')")
    page.locator('.layer-group-row').nth(group_one_index).locator('button[title="上移图层组"]').click()
    assert group_names() == ['图层组 1', '图层组 2'], f'group reorder failed: {group_names()}'
    name_layer_row(page, '背景'); page.locator('#addLayer').click()
    page.locator('#layerGroupTarget').select_option(label='未分组'); page.locator('#applyLayerGroup').click()
    group_one_index = page.locator('.layer-group-row').evaluate_all("rows => rows.findIndex(row => row.querySelector('.group-name').value === '图层组 1')")
    page.locator('.layer-group-row').nth(group_one_index).locator('button[title="上移图层组"]').click()
    assert group_names() == ['图层组 1', '图层组 2'], 'group reorder around an ungrouped layer failed'
    expected_order = ['线稿', '图层 3', '背景']
    with page.expect_download(timeout=30000) as info: page.locator('#exportProjectBtn').click()
    sorted_export = json.loads(Path(info.value.path()).read_text())
    assert [layer['name'] for layer in sorted_export['layers']] == expected_order, 'group reorder did not preserve stacked layer order'
    open_project(page, info.value.path())
    assert group_names() == ['图层组 1', '图层组 2'], 'group order changed after project import'
    page.evaluate("document.querySelector('#saveBtn').click()"); page.wait_for_timeout(1900); page.reload(wait_until='networkidle'); page.wait_for_timeout(900)
    if page.locator('#inspectorToggle').is_visible(): page.locator('#inspectorToggle').click()
    assert group_names() == ['图层组 1', '图层组 2'], 'group order changed after local draft restore'


def test_lasso(page, path):
    image = Image.new('RGBA',(128,128),(0,0,0,0)); ImageDraw.Draw(image).rectangle((15,15,95,95),fill=(235,45,35,255))
    project_file(path,[{'id':'paint','name':'绘画','opacity':1,'visible':True,'image':data_url(image)}])
    open_project(page,path)
    page.locator('[data-tool=lasso]').click()
    drag_path(page,[(15,15),(75,15),(15,75),(15,15)])
    assert page.locator('#deleteSelectionBtn').is_visible(), 'freehand lasso did not close selection'
    page.locator('#deleteSelectionBtn').click()
    assert rgba(page,30,30)[3] == 0, 'freehand lasso did not delete inside its path'
    assert rgba(page,65,65)[3] > 200, 'freehand lasso deleted pixels outside its path'
    page.locator('#undoBtn').click()
    assert rgba(page,30,30)[3] > 200, 'lasso deletion undo failed'
    page.locator('[data-tool=polygon]').click()
    for point in [(15,15),(75,15),(15,75)]: page.mouse.click(*art_xy(page,*point))
    assert page.locator('#finishPolygonBtn').is_visible(), 'polygon close control not shown'
    page.locator('#finishPolygonBtn').click()
    page.locator('#deleteSelectionBtn').click()
    assert rgba(page,30,30)[3] == 0, 'polygon lasso did not delete inside its path'
    assert rgba(page,65,65)[3] > 200, 'polygon lasso deleted pixels outside its path'
    page.locator('#undoBtn').click()
    # A lasso transform moves only masked pixels; pixels in the bounding-box corners stay put.
    page.locator('[data-tool=lasso]').click(); drag_path(page,[(15,15),(75,15),(15,75),(15,15)])
    page.locator('[data-tool=select]').click()
    drag_path(page,[(30,30),(48,48)])
    assert rgba(page,30,30)[3] == 0, 'lasso move left selected source pixels behind'
    assert rgba(page,65,65)[3] > 200, 'lasso move erased an unselected pixel inside its bounds'
    assert rgba(page,48,48)[3] > 200, 'lasso move did not move selected content'
    page.locator('#undoBtn').click()
    assert rgba(page,30,30)[3] > 200, 'lasso move undo did not restore selected content'
    page.locator('[data-tool=lasso]').click(); drag_path(page,[(15,15),(75,15),(15,75),(15,15)])
    page.locator('[data-tool=select]').click()
    assert page.locator('#deleteSelectionBtn').is_visible(), 'switching from lasso to selection tool cleared the path mask'
    drag_path(page,[(75,75),(60,60)])
    assert page.locator('#deleteSelectionBtn').is_visible(), 'lasso resize gesture cancelled the selection'
    resize_pixels = {point: rgba(page, *point)[3] for point in [(26,26),(68,18),(65,65)]}
    assert resize_pixels[(68,18)] == 0 and resize_pixels[(26,26)] > 200, f'lasso resize did not transform masked pixels: {resize_pixels}'
    assert rgba(page,65,65)[3] > 200, 'lasso resize erased unselected pixels inside its bounds'
    page.locator('#undoBtn').click()
    assert rgba(page,30,30)[3] > 200, 'lasso resize undo did not restore original content'
    page.locator('[data-tool=lasso]').click(); drag_path(page,[(15,15),(75,15),(15,75),(15,15)])
    page.locator('[data-tool=select]').click(); page.locator('#rotateSelectionBtn').click()
    assert rgba(page,20,50)[3] == 0 and rgba(page,40,20)[3] > 200, 'lasso rotation did not rotate masked pixels'
    assert rgba(page,60,75)[3] > 200, 'lasso rotation erased unselected pixels inside its bounds'
    page.locator('#undoBtn').click()
    assert rgba(page,30,30)[3] > 200, 'lasso rotation undo did not restore original content'


def test_pressure(page, path):
    project_file(path,[filled_layer('空白', (0,0,0,0), size=128)])
    open_project(page,path)
    page.locator('#sizeSlider').fill('24'); page.locator('#opacitySlider').fill('100')
    page.locator('[data-tool=brush]').click()
    page.evaluate("""() => {
      const board=document.querySelector('#artboard'), viewport=document.querySelector('#viewport'), r=board.getBoundingClientRect(), W=128, H=128;
      function stroke(id,type,y,pressure) {
        const point=(x)=>({clientX:r.left+x*r.width/W,clientY:r.top+y*r.height/H});
        const send=(kind,x)=>{const p=point(x);viewport.dispatchEvent(new PointerEvent(kind,{bubbles:true,pointerId:id,pointerType:type,pressure,button:0,buttons:kind==='pointerup'?0:1,isPrimary:true,...p}));};
        send('pointerdown',15);send('pointermove',70);send('pointerup',70);
      }
      stroke(41,'pen',25,.12);stroke(42,'pen',58,.9);stroke(43,'mouse',96,.12);
    }""")
    canvas = page.locator('.layer-canvas').last
    extent = canvas.evaluate("""c => {
      const d=c.getContext('2d').getImageData(30,0,1,c.height).data, rows=[];
      for(let y=0;y<c.height;y++)if(d[y*4+3]>24)rows.push(y);
      return rows.length ? rows[rows.length-1]-rows[0]+1 : 0;
    }""")
    # Sample each of the three separate stroke rows and compare their widths.
    extents = canvas.evaluate("""c => [[25,10],[58,14],[96,14]].map(([y0,span])=>{
      const d=c.getContext('2d').getImageData(30,0,1,c.height).data, rows=[];
      for(let y=Math.max(0,y0-span);y<Math.min(c.height,y0+span+1);y++)if(d[y*4+3]>24)rows.push(y);
      return rows.length ? rows[rows.length-1]-rows[0]+1 : 0;
    })""")
    assert extents[1] > extents[0] * 1.7, f'pen pressure did not increase brush width: {extents}'
    assert extents[2] > extents[0] * 1.7, f'mouse fixed-width fallback was not preserved: {extents}'
    assert not page.evaluate("document.querySelector('#undoBtn').disabled"), 'pressure strokes are not undoable'
    assert extent > 0


def run():
    paths=['/tmp/moyu-merge.moyu','/tmp/moyu-groups.moyu','/tmp/moyu-lasso.moyu','/tmp/moyu-pressure.moyu','/tmp/moyu-delete-history.moyu']
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
        for width,height in [(1440,900),(375,812)]:
            context=browser.new_context(viewport={'width':width,'height':height},accept_downloads=True)
            page=context.new_page(); errors=[]; page.on('pageerror',lambda err:errors.append(str(err))); page.on('dialog',lambda dialog:dialog.accept())
            page.goto(BASE,wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
            if width < 821: page.locator('#inspectorToggle').click()
            test_merge(page,paths[0]); test_delete_history(page,paths[4]); test_groups(page,paths[1])
            if width < 821: page.locator('#closeInspector').click()
            test_lasso(page,paths[2])
            if width == 1440: test_pressure(page,paths[3])
            assert not errors, errors
            print('PASS',width,'merge appearance + undo/redo, group save/load, freehand/polygon mask and selection bounds', 'pressure' if width==1440 else '')
            context.close()
        browser.close()

if __name__=='__main__': run()
