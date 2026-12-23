"""Two-browser group order check. Server must be running on BASE (default http://localhost:3000)."""
import os, time
BASE = os.environ.get("BASE", "http://localhost:3000")
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
  b=p.chromium.launch(); errs=[]
  def page(email):
    pg=b.new_context().new_page(); pg.set_default_timeout(25000); pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('dialog',lambda d:(errs.append(d.message),d.accept())); return pg
  h=page('h'); h.goto(BASE); h.fill('[name=email]',f'g{os.getpid()}h@x.co'); h.fill('[name=password]','longenough'); h.click('text=Create account'); h.wait_for_selector('nav')
  h.click('nav >> text=Group'); h.fill('[placeholder="Your name"]','Asha'); h.click('text=Create group'); h.wait_for_selector('text=Invite link')
  link=h.locator('text=/#join/').inner_text(); print('invite',link[:40])
  f=page('f'); f.goto(BASE); f.fill('[name=email]',f'g{os.getpid()}f@x.co'); f.fill('[name=password]','longenough'); f.click('text=Create account'); f.wait_for_selector('nav')
  f.goto(link); f.wait_for_selector('text=Join group order'); f.fill('[placeholder="Your name"]','Ravi'); f.click('button:text-is("Join")'); f.wait_for_selector('text=Ravi (you)')
  f.locator('main >> text="Add"').first.click(); f.wait_for_selector('text=owes')
  h.reload(); h.wait_for_selector('text=Ravi'); h.locator('main >> text="Add"').first.click(); h.wait_for_timeout(1500)
  h.click('text=Review and order'); h.click('text=Confirm group order'); h.wait_for_selector('text=Order placed')
  print('group order placed via UI; errors',errs)
