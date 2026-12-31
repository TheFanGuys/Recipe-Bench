"""Run from repo root: python tests/test-cookbook-recheck.py. Synthetic files, isolated browser profiles."""
import tempfile,zipfile,threading,os,http.server
from pathlib import Path
from playwright.sync_api import sync_playwright
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),Quiet)
threading.Thread(target=srv.serve_forever,daemon=True).start()
def make(path,n):
 with zipfile.ZipFile(path,'w') as z:
  z.writestr('mimetype','application/epub+zip')
  z.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>')
  z.writestr('b.opf',f'<package><metadata><title>Volume {n:02}</title><subject>{"Thai cooking" if n<3 else "pizza dough"}</subject></metadata><manifest><item id="s" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="s"/></spine></package>')
  z.writestr('one.xhtml',f'<html><body><h1>Recipe {n:02}</h1></body></html>')
def test(b,tmp,chunks):
 p=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 errors=[];p.on('pageerror',lambda err:errors.append(str(err)))
 if chunks:p.add_init_script("Object.defineProperty(navigator.storage,'getDirectory',{value:undefined})")
 p.goto('http://127.0.0.1:%d/#/cookbooks'%srv.server_port,wait_until='domcontentloaded')
 def until(expr):p.wait_for_function(expr,timeout=60000)
 def put(files):
  p.locator('#screenCookbooks input[type=file]').set_input_files(files)
  until("!document.querySelector('.cb-primary').disabled && !document.querySelector('.cb-batch').hidden")
 def ready(n):
  until("document.querySelector('.cb-health span').textContent.startsWith('%s of %s ready')"% (n,n))
 paths=[]
 for n in range(23):
  path=tmp/f'book-{n:02}.epub';make(path,n);paths.append(str(path))
 put(paths[:3]);ready(3)
 p.get_by_label('Filter by category').select_option('Asian & hibachi')
 put(paths[3:]);ready(23)
 assert p.locator('.cb-open').count()==23
 assert p.locator('.cb-result').count()==20
 p.reload(wait_until='domcontentloaded');ready(23)
 # Remove only synthetic book payloads, keeping the test catalog intact.
 assert p.evaluate("""async chunks=>{
 const db=await new Promise(r=>{const x=indexedDB.open('recipe-bench-cookbooks-v1');x.onsuccess=()=>r(x.result)});
 const books=await new Promise(r=>{const x=db.transaction('books').objectStore('books').getAll();x.onsuccess=()=>r(x.result)});
 const target=books.filter(m=>+m.title.split(' ')[1]>=3);
 if(chunks){const tx=db.transaction('chunks','readwrite');for(const m of target)tx.objectStore('chunks').delete(m.id+':0');await new Promise(r=>tx.oncomplete=r)}
 else{const d=await (await navigator.storage.getDirectory()).getDirectoryHandle('recipe-bench-cookbooks');for(const m of target)await d.removeEntry(m.id+'.epub')}
 db.close();return target.length}""",chunks)==20
 p.get_by_role('button',name='Recheck books').click()
 until("document.querySelectorAll('.cb-book .cb-state[data-state=bad]').length===20 && !document.querySelector('.cb-book .cb-state[data-state=wait]')")
 assert p.locator('.cb-book .cb-state[data-state=ok]').count()==3
 put(paths);ready(23)
 assert p.locator('.cb-result .cb-state').all_text_contents().count('Repaired')==20
 assert p.locator('.cb-result .cb-state').all_text_contents().count('Already saved')==3
 p.reload(wait_until='domcontentloaded');ready(23)
 assert p.locator('.cb-open').count()==23
 p.get_by_label('Search cookbooks').fill('Volume 22')
 p.locator('.cb-open').first.click()
 p.locator('.cb-pages').get_by_text('Recipe 22').wait_for()
 p.get_by_role('button',name='‹ Books').click()
 bad=tmp/'invalid.epub';bad.write_bytes(b'not an epub')
 put([str(bad),paths[0]])
 until("document.querySelector('.cb-result .cb-state[data-state=bad]')")
 assert p.locator('.cb-result .cb-state').all_text_contents()==['Needs attention','Already saved']
 assert p.locator('.cb-open:not(.cb-recent-card .cb-open)').count()==23
 assert not errors,errors
 print('PASS', 'chunks' if chunks else 'OPFS', '23 books incl. 20 repaired; duplicate, invalid, filter, reload & reader')
 p.close()
with tempfile.TemporaryDirectory() as t,sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox','--enable-unsafe-swiftshader'])
 for chunks in [False,True]:test(b,Path(t),chunks)
 b.close()
