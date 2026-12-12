import base64,io,json,random
from pathlib import Path
from PIL import Image,ImageDraw
from playwright.sync_api import sync_playwright
random.seed(22)
def du(im):
 f=io.BytesIO();im.save(f,'PNG');return 'data:image/png;base64,'+base64.b64encode(f.getvalue()).decode()
def make(a,b):
 return {'format':'moyu-artboard','version':1,'title':'测试','width':128,'height':128,'activeId':'a','animLayerId':'a','frameIndex':0,'layers':[{'id':'a','name':'画','opacity':1,'visible':True,'image':du(a)}], 'frames':[{'src':du(a)},{'src':du(b)}]}
noise=Image.new('RGBA',(128,128));noise.putdata([(random.randrange(256),random.randrange(256),random.randrange(256),255) for _ in range(128*128)])
blank=Image.new('RGBA',(128,128)); a=blank.copy(); ImageDraw.Draw(a).rectangle((20,20,59,39),fill=(255,0,0,255)); b=blank.copy();ImageDraw.Draw(b).rectangle((70,70,99,99),fill=(0,255,0,255))
Path('/tmp/moyu-transparent.moyu').write_text(json.dumps(make(a,b)));Path('/tmp/moyu-noise-big.moyu').write_text(json.dumps(make(noise,noise)))
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 context=browser.new_context(viewport={'width':375,'height':812},has_touch=True,is_mobile=True,accept_downloads=True)
 page=context.new_page();page.on('dialog',lambda d:d.accept());page.goto('http://127.0.0.1:4198/',wait_until='networkidle')
 def load(path):
  page.locator('#projectInput').set_input_files(path);page.wait_for_timeout(700)
 load('/tmp/moyu-noise-big.moyu')
 with page.expect_download() as dl:page.locator('#exportGifBtn').click()
 gif=Image.open(dl.value.path());gif.seek(1);img=gif.convert('RGBA')
 for x,y in [(0,0),(15,20),(127,127),(70,40)]:
  r,g,bl,_=noise.getpixel((x,y));q=min(((r>>5)<<5)|((g>>5)<<2)|(bl>>6),254);exp=(255,255,255,255) if q==254 else (round(((q>>5)&7)*255/7),round(((q>>2)&7)*255/7),round((q&3)*255/3),255);assert img.getpixel((x,y))==exp
 print('PASS long random GIF decodes across dictionary resets')
 load('/tmp/moyu-transparent.moyu')
 with page.expect_download() as dl:page.locator('#exportGifBtn').click()
 gif=Image.open(dl.value.path());gif.seek(0);assert gif.convert('RGBA').getpixel((30,30))[3]>0;gif.seek(1);assert gif.convert('RGBA').getpixel((30,30))[3]==0;assert gif.convert('RGBA').getpixel((80,80))[1]>200
 print('PASS transparent GIF clears previous frame')
 page.locator('[data-tool=select]').click();r=page.locator('#artboard').bounding_box();cdp=context.new_cdp_session(page)
 def touchdrag(a,b):
  def pt(x,y):return {'x':r['x']+x*r['width']/128,'y':r['y']+y*r['height']/128,'radiusX':2,'radiusY':2,'force':1,'id':1}
  x1,y1=a;x2,y2=b;cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[pt(x1,y1)]})
  for k in range(1,9):cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[pt(x1+(x2-x1)*k/8,y1+(y2-y1)*k/8)]})
  cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
 touchdrag((15,15),(65,45));touchdrag((40,30),(50,50))
 rgba=lambda x,y:page.locator('.layer-canvas').last.evaluate('(c,p)=>Array.from(c.getContext("2d").getImageData(...p,1,1).data)',[x,y])
 assert rgba(22,22)[3]==0 and rgba(45,50)[0]>200,(rgba(22,22),rgba(45,50))
 page.locator('#rotateSelectionBtn').click();assert page.locator('#undoBtn').is_enabled()
 assert page.locator('#rotateSelectionBtn').bounding_box()['x']>=0
 print('PASS mobile touch selection, drag and rotate')
 browser.close()
