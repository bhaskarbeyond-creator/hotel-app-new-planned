"""Optional developer smoke test with Playwright and Chromium."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from shutil import which
if not __debug__:raise SystemExit('Disable optimization')
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('BROWSER_BIN') or which('chromium'))
 for width in (375,1280):
  page=b.new_page(viewport={'width':width,'height':850})
  errors=[]
  page.on('pageerror',lambda x:errors.append(str(x)))
  page.goto((Path(__file__).resolve().parents[1]/'START-HERE.html').as_uri())
  assert page.locator('section[id^=c]').count()>=64
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  page.locator('nav a[href="#c63"]').click(timeout=3000)
  assert page.url.endswith('#c63')
  page.locator('nav a[href="Practice.html"]').click(timeout=3000)
  page.wait_for_url('**/Practice.html',timeout=3000)
  def click(label): page.get_by_role('button',name=label,exact=True).click(timeout=2000)
  def check(sel,val):assert val in page.locator(sel).inner_text(),page.locator(sel).inner_text()
  check('#result','4.67%')
  click('₹2,000 overrun')
  check('#result','-113.90')
  click('24 recoveries')
  check('#result','36.11%')
  for name in ['Add booking','Cancel','Add booking','Admin','Record agency assignment','Worker','Acknowledge shift','Admin','Witness completed attendance','Operator','Submit report','Hotel','Accept report','Finance']:click(name)
  check('#counts','2/12 slots consumed · 1 accepted · Tier 1 illustration ₹34.00')
  click('Hotel')
  for _ in range(10):click('Add booking')
  assert page.locator('#add').is_disabled()
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
  click('Reset rehearsal')
  check('#counts','0/12')
  assert not errors,errors
  print('Chromium',b.version,width,'PASS')
  page.close()
 b.close()
