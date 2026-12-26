"""Phone-size browser regression: imports, existing books, categories, custom shelf, persistence."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import zipfile,tempfile
def make(path,title,subject,author):
 with zipfile.ZipFile(path,'w') as z:
  z.writestr('mimetype','application/epub+zip')
  z.writestr('META-INF/container.xml','<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>')
  z.writestr('OEBPS/book.opf',f'<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{title}</dc:title><dc:creator>{author}</dc:creator><dc:subject>{subject}</dc:subject></metadata><manifest><item id="s" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="s"/></spine></package>')
  z.writestr('OEBPS/one.xhtml','<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Test recipe</h1><p>Ingredients and instructions.</p></body></html>')
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
 paths=[]
 for i,(title,subject,author) in enumerate([('Blackstone Cooking','Cooking','A Author'),('Biscuits','Cooking','C Author'),('A Collection','Thai cooking','B Author')]):
  f=Path(tmp)/f'book-{i}.epub';make(f,title,subject,author);paths.append(str(f))
 b=pw.chromium.launch(executable_path='/tmp/chromium',args=['--no-sandbox','--enable-webgl','--use-gl=angle','--use-angle=swiftshader'])
 page=b.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('http://127.0.0.1:8766/#/cookbooks',wait_until='domcontentloaded')
 page.locator('#screenCookbooks input[type=file]').set_input_files(paths)
 page.get_by_text('3 books added.',exact=False).wait_for(timeout=60000)
 assert page.locator('.cb-rail-head h2').all_text_contents()==['Asian & hibachi','Baking & breads','Griddle & Blackstone']
 page.get_by_label('Filter by category').select_option('Asian & hibachi')
 assert page.locator('.cb-open strong').all_text_contents()==['A Collection']
 page.get_by_label('Filter by category').select_option('')
 page.get_by_label('Change category for Blackstone Cooking').click()
 page.get_by_label('Book category',exact=True).select_option('__custom__')
 page.get_by_label('New category name').fill('Weekend cooking')
 page.get_by_role('button',name='Save category').click()
 assert 'Weekend cooking' in page.locator('.cb-rail-head h2').all_text_contents()
 page.get_by_label('Shelf layout').select_option('all')
 page.get_by_label('Sort books').select_option('title')
 assert page.locator('.cb-open strong').all_text_contents()==['A Collection','Biscuits','Blackstone Cooking']
 page.get_by_role('button',name='Grid',exact=True).click()
 page.reload(wait_until='domcontentloaded')
 page.locator('.cb-open').first.wait_for()
 assert page.get_by_label('Sort books').input_value()=='title'
 assert page.get_by_label('Shelf layout').input_value()=='all'
 assert page.locator('.cb-grid-view').count()==1
 assert page.locator('.cb-open strong').all_text_contents()==['A Collection','Biscuits','Blackstone Cooking']
 page.get_by_label('Filter by category').select_option('Weekend cooking')
 page.locator('.cb-open').click()
 page.locator('.cb-pages').get_by_text('Test recipe').wait_for(timeout=20000)
 page.get_by_role('button',name='‹ Books').click()
 page.get_by_label('Filter by category').select_option('')
 page.get_by_label('Shelf layout').select_option('categories')
 page.get_by_role('button',name='Sliders',exact=True).click()
 page.screenshot(path='/tmp/rb-category-shelves.png',full_page=True)
 assert not errors,errors
 print('PASS: three real EPUB imports, subject classification, filters, custom category, persisted sorting/grid and reading.')
 b.close()
