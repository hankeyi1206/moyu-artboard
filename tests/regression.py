import base64, io, json, os, time
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

BASE='http://127.0.0.1:4198/'
def image_data(color, box=None):
    img=Image.new('RGBA',(64,64),(0,0,0,0));
    if box:
        from PIL import ImageDraw
        ImageDraw.Draw(img).rectangle(box,fill=color)
    else: img.paste(color,(0,0,64,64))
    o=io.BytesIO(); img.save(o,'PNG'); return 'data:image/png;base64,'+base64.b64encode(o.getvalue()).decode()
red=image_data((255,0,0,255),(10,10,29,29))
green=image_data((0,255,0,255),(35,35,54,54))
blue=image_data((0,0,255,255))
project={'format':'moyu-artboard','version':1,'title':'测试','width':64,'height':64,'activeId':'top','animLayerId':'top','frameIndex':0,'layers':[{'id':'back','name':'背景','opacity':1,'visible':True,'image':blue},{'id':'top','name':'前景','opacity':1,'visible':True,'image':red}],'frames':[{'src':red},{'src':green}]}
Path('/tmp/moyu-old.moyu').write_text(json.dumps(project))

def px(page,x,y):
    return page.locator('.layer-canvas').last.evaluate('(c,p)=>Array.from(c.getContext("2d").getImageData(p[0],p[1],1,1).data)',[x,y])
def drag(page,x1,y1,x2,y2):
    b=page.locator('#artboard').bounding_box()
    def xy(x,y): return b['x']+x*b['width']/64,b['y']+y*b['height']/64
    a=xy(x1,y1); z=xy(x2,y2)
    page.mouse.move(*a); page.mouse.down(); page.mouse.move(*z,steps=8); page.mouse.up()
def run():
  with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',headless=True,args=['--no-sandbox'])
    for width,height in [(1440,900),(375,812)]:
      context=browser.new_context(viewport={'width':width,'height':height},accept_downloads=True)
      page=context.new_page(); errors=[]
      page.on('pageerror',lambda err: errors.append(str(err)))
      page.on('dialog',lambda d:d.accept())
      page.goto(BASE,wait_until='networkidle'); page.wait_for_selector('.layer-canvas')
      page.locator('#projectInput').set_input_files('/tmp/moyu-old.moyu')
      page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('64 × 64')")
      page.wait_for_timeout(500)
      assert page.locator('#layerBlendMode').input_value()=='source-over'
      assert page.locator('#adjust-saturation').input_value()=='100'
      # Selection + move + resize, including full undo after each operation.
      page.locator('[data-tool=select]').click(); drag(page,8,8,32,32)
      assert page.locator('#rotateSelectionBtn').is_visible()
      drag(page,20,20,30,30)
      assert px(page,12,12)[3]==0, ('source not cleared',width,px(page,12,12))
      assert px(page,35,35)[0]>200, ('move failed',width,px(page,35,35))
      page.locator('#undoBtn').click(); assert px(page,12,12)[0]>200, ('undo failed',width)
      page.locator('#clearSelectionBtn').click(); drag(page,8,8,32,32)
      drag(page,32,32,42,42)
      assert px(page,37,37)[0]>200, ('scale failed',width,px(page,37,37))
      page.locator('#undoBtn').click(); assert px(page,12,12)[0]>200
      page.locator('#clearSelectionBtn').click(); drag(page,8,8,32,32)
      page.locator('#rotateSelectionBtn').click(); assert px(page,12,12)[0]>200
      # Select blend mode and verify non-destructive adjustment can roundtrip in project export.
      if width<821: page.locator('#inspectorToggle').click()
      page.locator('#layerBlendMode').select_option('multiply')
      page.locator('#adjustmentPanel summary').click()
      page.locator('#adjust-saturation').fill('0')
      assert page.locator('#adjust-saturation-value').inner_text()=='0%'
      with page.expect_download() as info: page.locator('#exportProjectBtn').click()
      out=info.value.path(); exported=json.loads(Path(out).read_text())
      assert exported['layers'][1]['blendMode']=='multiply' and exported['layers'][1]['adjustments']['saturation']==0
      if width<821: page.locator('#closeInspector').click()
      page.wait_for_timeout(2500)
      page.reload(wait_until='networkidle'); page.wait_for_timeout(2500)
      if width<821: page.locator('#inspectorToggle').click()
      assert page.locator('#layerBlendMode').input_value()=='multiply'
      assert page.locator('#adjust-saturation').input_value()=='0'
      if width<821: page.locator('#closeInspector').click()
      # GIF outputs valid multiframe data with actual distinct pixel content.
      with page.expect_download(timeout=30000) as info: page.locator('#exportGifBtn').click()
      gifpath=info.value.path(); img=Image.open(gifpath)
      assert img.n_frames==2, img.n_frames
      frames=[]
      for i in range(img.n_frames):
        img.seek(i); frames.append(img.convert('RGBA').copy())
      assert frames[0].getpixel((15,15)) != frames[1].getpixel((15,15)), ('GIF frames identical',width,frames[0].getpixel((15,15)),frames[1].getpixel((15,15)))
      # Layout: key controls remain within viewport, without global overflow.
      assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),('horizontal overflow',width)
      for sel in ['#exportBtn','#undoBtn','#inspectorToggle','#exportGifBtn']:
        loc=page.locator(sel)
        if loc.is_visible():
          b=loc.bounding_box(); assert b and b['x']>=-1 and b['x']+b['width']<=width+1, ('offscreen',width,sel,b)
      assert not errors,errors
      print('PASS',width,'selection move/scale/rotate + undo, old project, settings roundtrip, GIF decoded, responsive controls')
      context.close()
    browser.close()
if __name__=='__main__': run()
