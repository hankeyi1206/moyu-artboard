import base64,io,json,random
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
random.seed(812)
def data_url(image):
 b=io.BytesIO(); image.save(b,'PNG'); return 'data:image/png;base64,'+base64.b64encode(b.getvalue()).decode()
a=Image.new('RGBA',(64,64)); b=Image.new('RGBA',(64,64))
a.putdata([(random.randrange(256),random.randrange(256),random.randrange(256),255) for _ in range(4096)])
b.putdata([(random.randrange(256),random.randrange(256),random.randrange(256),255) for _ in range(4096)])
a.putpixel((0,0),(255,255,255,255)); b.putpixel((0,0),(255,255,255,255))
proj={'format':'moyu-artboard','version':1,'title':'随机动画','width':64,'height':64,'activeId':'a','animLayerId':'a','frameIndex':0,'layers':[{'id':'a','name':'画','image':data_url(a),'opacity':1,'visible':True}],'frames':[{'src':data_url(a)},{'src':data_url(b)}]}
Path('/tmp/moyu-noise.moyu').write_text(json.dumps(proj))
def run():
 with sync_playwright() as p:
  browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  for fallback in [False,True]:
   ctx=browser.new_context(accept_downloads=True,viewport={'width':1440,'height':900})
   if fallback: ctx.add_init_script('delete CanvasRenderingContext2D.prototype.filter')
   page=ctx.new_page(); errors=[]; page.on('pageerror',lambda e: errors.append(str(e))); page.on('dialog',lambda d:d.accept())
   page.goto('http://127.0.0.1:4198/',wait_until='networkidle'); page.locator('#projectInput').set_input_files('/tmp/moyu-noise.moyu'); page.wait_for_function("document.querySelector('#dimensionLabel').textContent.includes('64 × 64')"); page.wait_for_timeout(500)
   with page.expect_download(timeout=30000) as dl: page.locator('#exportGifBtn').click()
   gif=Image.open(dl.value.path()); assert gif.n_frames==2
   for n,source in enumerate([a,b]):
    gif.seek(n); got=gif.convert('RGBA')
    for x,y in [(0,0),(1,1),(22,32),(63,63),(40,8)]:
     r,g,bb,_=source.getpixel((x,y)); q=((r>>5)<<5)|((g>>5)<<2)|(bb>>6); q=min(q,254)
     expected=(255,255,255,255) if q==254 else (round(((q>>5)&7)*255/7),round(((q>>2)&7)*255/7),round((q&3)*255/3),255)
     assert got.getpixel((x,y))==expected,(fallback,n,x,y,got.getpixel((x,y)),expected)
   page.locator('#adjustmentPanel summary').click(); page.locator('#adjust-saturation').fill('0'); page.locator('#adjust-brightness').fill('50')
   with page.expect_download(timeout=30000) as dl: page.locator('#exportBtn').click()
   png=Image.open(dl.value.path()).convert('RGBA')
   for x,y in [(1,1),(22,32),(63,63)]:
    r,g,bb,alpha=png.getpixel((x,y)); assert max(r,g,bb)-min(r,g,bb)<=2, ('not grayscale',fallback,x,y,(r,g,bb,alpha))
   page.locator('#adjust-blur').fill('2')
   with page.expect_download(timeout=30000) as dl: page.locator('#exportBtn').click()
   blurry=Image.open(dl.value.path()).convert('RGBA'); assert blurry.getpixel((22,32))!=png.getpixel((22,32)),('blur did not change export',fallback)
   assert not errors,errors
   print('PASS', 'software fallback' if fallback else 'native canvas', 'GIF random pixels decode, grayscale, brightness and blur PNG')
   ctx.close()
  browser.close()
run()
