"""Run with a persistent WebKit profile; only synthetic data is used.
Optional OLD_BUNDLE path: a pre-fix 2026-12-31.4 cookbooks.js for recovery testing.
"""
import os,tempfile,zipfile,http.server,threading
from pathlib import Path
from playwright.sync_api import sync_playwright
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),Quiet)
threading.Thread(target=srv.serve_forever,daemon=True).start()
url='http://127.0.0.1:%d/#/cookbooks'%srv.server_port
with tempfile.TemporaryDirectory() as tmp,sync_playwright() as pw:
 b=pw.webkit.launch_persistent_context(user_data_dir=tmp+'/profile',executable_path=os.environ.get('WK_BIN'),viewport=dict(width=820,height=1180),has_touch=True,is_mobile=True)
 p=b.new_page()
 errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
 p.add_init_script("navigator.storage && Object.defineProperty(navigator.storage,'getDirectory',{value:undefined})")
 for legacy in ([True,False] if os.environ.get('OLD_BUNDLE') else [False]):
  if legacy:p.route('**/cookbooks.js*',lambda route:route.fulfill(path=os.environ['OLD_BUNDLE'],content_type='text/javascript'))
  p.goto(url,wait_until='domcontentloaded')
  name='Legacy' if legacy else 'Current'
  path=Path(tmp)/(name+'.epub')
  with zipfile.ZipFile(path,'w') as z:
   z.writestr('mimetype','application/epub+zip')
   z.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>')
   z.writestr('b.opf',f'<package><metadata><title>{name}</title></metadata><manifest><item id="s" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="s"/></spine></package>')
   z.writestr('pic.bin',bytes(18*1024*1024))
   z.writestr('one.xhtml',f'<html><body><h1>{name} recipe</h1></body></html>')
  p.locator('#screenCookbooks input[type=file]').set_input_files(str(path))
  p.wait_for_function("document.querySelector('.cb-status').textContent.includes('added.')",timeout=45000)
  if legacy:
   p.reload(wait_until='domcontentloaded')
   p.wait_for_function("document.querySelector('.cb-book .cb-state:not([data-state=wait])')")
   print('Before recovery:',p.locator('.cb-health').inner_text(),p.locator('.cb-why').all_inner_texts())
   p.unroute('**/cookbooks.js*')
  for attempt in range(2):
   p.reload(wait_until='domcontentloaded')
   p.wait_for_function("document.querySelector('.cb-book .cb-state[data-state=ok]') && !document.querySelector('.cb-book .cb-state:not([data-state=ok])')",timeout=25000)
   p.locator('.cb-open').filter(has_text=name).first.click()
   p.get_by_text(name+' recipe',exact=True).first.wait_for(timeout=12000)
   print('Read after reload:',name,attempt+1)
  with p.expect_download(timeout=15000) as info:p.get_by_label('Save complete book').click()
  dest=Path(tmp)/(name+'-copy.epub');info.value.save_as(dest)
  assert dest.read_bytes()==path.read_bytes()
  print('PASS',name,'export identical')
  p.get_by_role('button',name='‹ Books').click()
 assert not errors,errors
 b.close()
