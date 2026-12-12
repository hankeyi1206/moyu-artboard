from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:4198/'
IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    context = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, user_agent=IPHONE_SAFARI)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(URL, wait_until='networkidle')
    assert page.locator('meta[name="apple-mobile-web-app-capable"]').get_attribute('content') == 'yes'
    assert page.locator('link[rel="manifest"]').get_attribute('href') == 'manifest.webmanifest'
    assert page.locator('#installBtn').is_visible(), 'Safari should show the add-to-home-screen entry'
    page.locator('#installBtn').click()
    assert page.locator('#helpDialog').evaluate('(d) => d.open')
    assert '添加到主屏幕' in page.locator('#helpDialog').inner_text()
    page.locator('#helpDialog .dialog-close').click()

    page.locator('#inspectorToggle').click()
    page.locator('#paletteTheme').select_option('sakura')
    assert page.locator('#palette .swatch').count() == 16
    page.locator('#hexInput').fill('12ab34')
    page.locator('#hexInput').dispatch_event('change')
    page.locator('#addSwatch').click()
    assert page.locator('#palette .swatch[title="#12ab34"]').count() == 1
    page.wait_for_function("document.querySelector('#saveState').textContent.includes('已保存在本机')", timeout=8000)
    page.reload(wait_until='networkidle')
    page.locator('#inspectorToggle').click()
    assert page.locator('#paletteTheme').input_value() == 'sakura'
    assert page.locator('#palette .swatch[title="#12ab34"]').count() == 1
    print('PASS iPhone Safari install guidance and six-palette local persistence')

    page.set_viewport_size({'width': 844, 'height': 390})
    assert page.locator('.workspace').evaluate('(e) => getComputedStyle(e).display') == 'flex'
    assert page.locator('.tool-rail').evaluate('(e) => getComputedStyle(e).flexDirection') == 'row'
    print('PASS compact landscape touch layout at 844×390')

    standalone = context.new_page()
    standalone.add_init_script("Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true })")
    standalone.goto(URL, wait_until='networkidle')
    assert standalone.locator('#installBtn').evaluate('(e) => e.hidden'), 'installed app should not show its install prompt'
    assert not errors, errors
    print('PASS standalone iOS mode hides redundant install entry')
    browser.close()
