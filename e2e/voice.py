"""Voice UI check with a fake speech engine (it cannot test a real microphone; see docs/VOICE_TEST_CHECKLIST.md).
Start the fake server first: PORT=3992 node --experimental-strip-types e2e/fake-server.ts   then: BASE=http://localhost:3992 python3 e2e/voice.py"""
import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE', 'http://localhost:3992')
FAKE = """
window.__spoken = []; window.__mode = 'ok';
window.SpeechRecognition = class { start() { setTimeout(() => { if (window.__mode === 'deny') { this.onerror({error: 'not-allowed'}); this.onend(); return; }
  this.onresult({results: [[{transcript: 'bhai ek paneer pizza add kar do'}]]}); this.onend(); }, 30); } stop() { this.onend && this.onend(); } };
window.SpeechSynthesisUtterance = function (t) { this.text = t; };
Object.defineProperty(window, 'speechSynthesis', { value: { speak: u => window.__spoken.push(u.text), cancel() {} }, configurable: true });
"""
results = []
def check(name, ok): results.append(ok); print(('PASS ' if ok else 'FAIL ') + name)

def signup(page, tag):
    page.goto(BASE); page.fill('[name=email]', f'v{tag}{os.getpid()}@x.co'); page.fill('[name=password]', 'longenough'); page.click('text=Create account')
    page.wait_for_selector('nav'); page.click('nav >> text=Genie'); page.wait_for_selector('#mic')

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_context().new_page(); page.set_default_timeout(10000); page.add_init_script(FAKE)
    signup(page, 'a')
    page.click('#mic'); page.wait_for_selector('text=Check the text')
    check('transcript fills the box', page.input_value('main input[maxlength="1000"]') == 'bhai ek paneer pizza add kar do')
    page.wait_for_timeout(300)
    check('nothing is sent automatically', page.locator('.msg.me').count() == 0)
    page.fill('main input[maxlength="1000"]', 'ek paneer pizza'); page.check('#aloud'); page.click('button:text-is("Ask Genie")'); page.wait_for_selector('.msg:has-text("Your cart is empty.")')
    page.wait_for_timeout(300)
    check('edited text is what gets sent', page.locator('.msg.me').first.inner_text() == 'ek paneer pizza')
    spoken = page.evaluate('window.__spoken'); print('spoken:', spoken)
    check('reply is spoken once reading aloud is on', spoken == ['Your cart is empty.'])
    page.evaluate("window.__mode = 'deny'"); page.fill('main input[maxlength="1000"]', ''); page.click('#mic')
    page.wait_for_selector('text=Microphone permission was denied')
    check('permission denial explained, box stays empty', page.input_value('main input[maxlength="1000"]') == '' and page.locator('#mic').is_enabled())
    page2 = b.new_context().new_page(); page2.set_default_timeout(10000); page2.add_init_script('delete window.SpeechRecognition; delete window.webkitSpeechRecognition;')
    signup(page2, 'b')
    check('unsupported browser: mic disabled, typing works', page2.locator('#mic').is_disabled() and 'not supported' in page2.inner_text('#voice-note'))
    page2.fill('main input[maxlength="1000"]', 'hello'); page2.click('button:text-is("Ask Genie")'); page2.wait_for_selector('.msg:has-text("Your cart is empty.")')
    check('typing still works without voice', True)
    b.close()
sys.exit(0 if all(results) else 1)
