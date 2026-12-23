"""Browser smoke test. Needs: pip install playwright && playwright install chromium; server running on BASE (default http://localhost:3000)."""
import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:3000')
with sync_playwright() as p:
    page = p.chromium.launch().new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: (errors.append(d.message), d.accept()))
    page.set_default_timeout(8000)
    page.goto(BASE)
    page.fill('[name=email]', f'e2e{os.getpid()}@x.co'); page.fill('[name=password]', 'longenough'); page.click('text=Create account')
    page.locator('main >> text=Menu').first.click()
    page.locator('main >> text="Add"').first.click(); page.wait_for_selector('text=Cart (1)')
    page.click('#count'); page.click('text=Checkout'); page.click('text=Confirm order'); page.wait_for_selector('text=Order placed')
    page.click('aside >> text=Close'); page.click('nav >> text=History'); page.wait_for_selector('text=● PLACED')
    page.locator('main >> text=Details').first.click(); page.wait_for_selector('text=Order details'); page.click('nav >> text=Notifications'); page.wait_for_selector('text=Order placed')
    for name in ['Dashboard', 'Genie', 'Explore', 'Categories', 'Restaurants', 'Favourites', 'Recipes', 'Bills', 'Support', 'Settings']:
        page.click(f'nav >> text={name}'); page.wait_for_selector('main h1')
    page.click('nav >> text=Explore'); page.wait_for_selector('main .grid'); page.set_viewport_size({'width': 390, 'height': 700})
    page.evaluate('scrollTo(0,600)'); page.wait_for_timeout(400); shown_down = not page.evaluate("document.querySelector('#top').classList.contains('hide')")
    page.evaluate('scrollTo(0,300)'); page.wait_for_timeout(400); hidden_up = page.evaluate("document.querySelector('#top').classList.contains('hide')")
    overflow = page.evaluate('document.documentElement.scrollWidth>innerWidth')
    page.click('nav >> text=Settings'); page.click('text=Log out'); page.wait_for_selector('text=Create account')
    ok = shown_down and hidden_up and not overflow and not errors
    print('PASS' if ok else f'FAIL down={shown_down} up={hidden_up} overflow={overflow} errors={errors}')
    sys.exit(0 if ok else 1)
