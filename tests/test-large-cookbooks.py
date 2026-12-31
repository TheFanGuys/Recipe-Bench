"""Synthetic, sparse input files. Run from repo root. Full test needs ~5 GB free."""
from pathlib import Path
import http.server,threading,os,tempfile,zipfile,io
from playwright.sync_api import sync_playwright
LIMIT=2_000_000_000
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
def epub(path,size):
 # Keep reading data at the end, beyond the old cap.
 with zipfile.ZipFile(path,'w') as z:
  z.writestr('mimetype','application/epub+zip')
  z.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>')
  z.writestr('b.opf','<package><metadata><title>Large cookbook</title></metadata><manifest><item id="s" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="s"/></spine></package>')
  n=0
  while z.start_dir<size-32*1024*1024:
   name=f'image-{n}.bin';n+=1
   with z.open(name,'w') as out:
    # Store a sparse zero-filled asset with a real CRC, without allocating it.
    out._fileobj.seek(16*1024*1024,1);out._file_size=out._compress_size=16*1024*1024;out._crc=zero_crc
  z.writestr('one.xhtml','<html><body><h1>Recipe near the end</h1></body></html>')
 # Move the central directory to the requested offset with a legal ZIP comment-free tail.
 with path.open('r+b') as f:
  f.seek(-22,2);end=f.read();old=int.from_bytes(end[16:20],'little');f.seek(old);tail=f.read()
  new=size-len(tail);f.seek(new);f.write(tail[:-6]+new.to_bytes(4,'little')+tail[-2:])
 assert path.stat().st_size==size
 with zipfile.ZipFile(path) as z:assert b'Recipe near the end' in z.read('one.xhtml')
def pdf(path,size):
 with path.open('wb') as f:
  offsets=[]
  def obj(data):
   offsets.append(f.tell());f.write(('%d 0 obj\n'%len(offsets)).encode()+data+b'\nendobj\n')
  f.write(b'%PDF-1.7\n')
  obj(b'<< /Type /Catalog /Pages 2 0 R >>')
  obj(b'<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>')
  for n in [5,7]:obj(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 700] /Resources << >> /Contents %d 0 R >>'%n)
  def content(col):
   data=col+b' rg 10 10 400 600 re f'
   obj(b'<< /Length %d >>\nstream\n'%len(data)+data+b'\nendstream')
  content(b'1 0 0')
  offsets.append(f.tell());gap=size-1600
  f.write(b'6 0 obj\n<< /Length %d >>\nstream\n'%gap);f.seek(gap,1);f.write(b'\nendstream\nendobj\n')
  content(b'0 0 1')
  pos=size-300;f.write(b' '*(pos-f.tell()))
  f.write(b'xref\n0 8\n0000000000 65535 f \n')
  for off in offsets:f.write(b'%010d 00000 n \n'%off)
  tail=b'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n'%pos
  f.write(b' '*(size-f.tell()-len(tail)));f.write(tail)
 assert path.stat().st_size==size
import zlib
zero_crc=zlib.crc32(bytes(16*1024*1024))
def test(kind,size):
 with tempfile.TemporaryDirectory(dir='.') as t,sync_playwright() as pw:
  path=(Path(t)/('Large.'+kind)).resolve()
  (epub if kind=='epub' else pdf)(path,size)
  b=pw.chromium.launch_persistent_context(user_data_dir=str((Path(t)/'profile').resolve()),viewport={'width':390,'height':844},is_mobile=True,has_touch=True,executable_path=os.environ.get('CHROME_BIN'),args=['--no-sandbox','--enable-unsafe-swiftshader','--disable-dev-shm-usage'])
  p=b.new_page()
  errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  p.add_init_script("""const original=Blob.prototype.arrayBuffer;window.largest=0;Blob.prototype.arrayBuffer=function(){window.largest=Math.max(window.largest,this.size);if(this.size>32*1024*1024)throw Error('oversized read');return original.call(this)}""")
  p.goto(url,wait_until='domcontentloaded')
  print(kind,size,p.evaluate('navigator.storage.estimate()'))
  picker=p.locator('#screenCookbooks input[type=file]')
  picker.set_input_files(str(path),timeout=120000)
  for i in range(120):
   p.wait_for_timeout(1000)
   state=p.locator('.cb-status').inner_text()
   if i%5==0:print(kind,state)
   if 'added.' in state:break
  print('result',state,errors,p.locator('.cb-batch').text_content())
  assert '1 book added.' in state
  p.reload(wait_until='domcontentloaded')
  p.wait_for_function("document.querySelector('.cb-health span')?.textContent==='1 of 1 ready'",timeout=90000)
  p.locator('.cb-open').first.click()
  if kind=='pdf':
   p.locator('.cb-pages img').first.wait_for(timeout=30000)
   p.get_by_label('Choose book section').select_option('1')
   p.locator('.cb-pages img[alt="Original PDF page 2"]').wait_for(timeout=25000)
  else:p.locator('.cb-pages').get_by_text('Recipe near the end').wait_for(timeout=30000)
  print('read after reload',kind,size,'largest app read',p.evaluate('largest'),errors)
  assert not errors
  p.get_by_role('button',name='‹ Books').click()
  with path.open('r+b') as f:f.truncate(LIMIT+1)
  picker.set_input_files(str(path))
  p.wait_for_function("document.querySelector('.cb-batch').textContent.includes('up to 2 GB')")
  print('PASS',kind,'oversize rejected')
  b.close()
if __name__=='__main__':
 srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),Quiet)
 threading.Thread(target=srv.serve_forever,daemon=True).start()
 url='http://127.0.0.1:%d/#/cookbooks'%srv.server_port
 for kind in os.getenv('FORMATS','pdf epub').split():test(kind,int(os.getenv('TEST_BYTES',str(LIMIT))))
