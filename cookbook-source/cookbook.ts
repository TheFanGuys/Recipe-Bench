import {createBook} from '../reader-engine/book-view.js';
import {strFromU8} from 'fflate';
import {openArchive,MB,BOOK_MAX,SIZE_ERROR} from './epub-archive';
import * as office from './office-shelf';
import * as local from './local-shelf';
import {DEFAULT_CATEGORIES,suggestCategory} from './categories';
type Meta=office.SavedEpub;
type Entry={meta:Meta,shelf:'office'|'local'};
const el=(tag:string,cls='',text='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;};
const button=(label:string,fn:()=>any,cls='cb-btn')=>{const b=el('button',cls,label) as HTMLButtonElement;b.type='button';b.onclick=fn;return b;};
const byId=(id:string)=>document.getElementById(id)!;
const XML=(bytes:Uint8Array|undefined)=>{if(!bytes)throw Error('Missing EPUB content');const d=new DOMParser().parseFromString(strFromU8(bytes),'application/xml');if(d.querySelector('parsererror'))throw Error('Invalid EPUB XML');return d;};
const tags=(d:Document|Element,t:string)=>Array.from(d.getElementsByTagNameNS('*',t));
function resolve(base:string,href:string){href=href.trim();let raw=href.split(/[?#]/)[0];if(!raw)return base;if(/^[a-z][\w+.-]*:|^\/\/|^\\/i.test(raw))return '';try{raw=decodeURIComponent(raw)}catch{}const absolute=raw.startsWith('/');const parts=absolute?[]:base.split('/').slice(0,-1);for(const p of raw.split('/')){if(!p||p==='.')continue;if(p==='..'){if(!parts.length)return '';parts.pop()}else if(p.includes('\\'))return '';else parts.push(p)}return parts.join('/')}
type PDFBook={pdf:any,title:string,author:string,sections:string[],labels:Map<string,string>,cover:string,image:(p:string)=>Promise<Blob|null>,archive?:never};
let pdfLib:any;
async function pdfPage(pdf:any,n:number,scaleFactor:number){const page=await pdf.getPage(n),viewport=page.getViewport({scale:1}),scale=Math.min(2.4,scaleFactor/Math.max(viewport.width,viewport.height)),v=page.getViewport({scale});const canvas=document.createElement('canvas');canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise;const b=await new Promise<Blob|null>(r=>canvas.toBlob(r,'image/png'));canvas.width=canvas.height=0;page.cleanup();return b}
async function readPDF(file:Blob):Promise<PDFBook>{
 if(file.size>BOOK_MAX)throw Error(SIZE_ERROR);
 if(!pdfLib){
  pdfLib=await import(new URL('reader-engine/pdf.min.mjs',document.baseURI).href);
  pdfLib.GlobalWorkerOptions.workerSrc=new URL('reader-engine/pdf.worker.min.mjs',document.baseURI).href;
 }
 const options={isEvalSupported:false,disableFontFace:false,useSystemFonts:true};
 // Large PDFs: supply file ranges to the existing local PDF.js worker. Do
 // not materialize a full-file ArrayBuffer on the UI thread or prefetch
 // the entire book just to draw the cover. PDF.js still needs worker memory.
 const block=256*1024;
 let task:any;
 if(file.size<=8*MB){
  task=pdfLib.getDocument({...options,data:new Uint8Array(await file.arrayBuffer())});
 }else{
  const first=new Uint8Array(await file.slice(0,block).arrayBuffer());
  const range=new pdfLib.PDFDataRangeTransport(file.size,first,true);
  let stopped=false;
  range.abort=()=>{stopped=true};
  range.requestDataRange=async(begin:number,end:number)=>{
   try{
    const bytes=await file.slice(begin,end).arrayBuffer();
    if(stopped)return;
    if(bytes.byteLength!==end-begin)throw Error('Incomplete PDF range.');
    range.onDataRange(begin,new Uint8Array(bytes));
   }catch{
    if(!stopped){stopped=true;void task.destroy().catch(()=>{})}
   }
  };
  task=pdfLib.getDocument({...options,range,length:file.size,rangeChunkSize:block,disableAutoFetch:true,disableStream:true});
 }
 try{
  const pdf=await task.promise;
  const m=await pdf.getMetadata().catch(()=>({info:{}}));
  const title=m.info?.Title||((file as File).name||'Cookbook').replace(/\.pdf$/i,''),author=m.info?.Author||'';
  const sections=Array.from({length:pdf.numPages},(_,i)=>String(i+1));
  return {pdf,title,author,sections,labels:new Map(),cover:'1',image:async n=>pdfPage(pdf,+n,520)};
 }catch(err){await task.destroy().catch(()=>{});throw err}
}
async function parseFile(file:File){return /\.pdf$/i.test(file.name)||file.type==='application/pdf'?readPDF(file):readBook(file)}
async function readBook(file:Blob){
 const archive=await openArchive(file);const mt=await archive.get('mimetype');if(!mt||strFromU8(mt).trim()!=='application/epub+zip')throw Error('Not a valid EPUB.');
 if(archive.has('META-INF/encryption.xml')){const d=XML(await archive.get('META-INF/encryption.xml'));if(tags(d,'EncryptedData').some(e=>!['http://www.idpf.org/2008/embedding','http://ns.adobe.com/pdf/enc#RC'].includes(tags(e,'EncryptionMethod')[0]?.getAttribute('Algorithm')||'')))throw Error('This EPUB cannot be decoded.')}
 const root=tags(XML(await archive.get('META-INF/container.xml')),'rootfile')[0]?.getAttribute('full-path');if(!root)throw Error('Missing EPUB package.');
 const d=XML(await archive.get(root)),title=tags(d,'title')[0]?.textContent?.trim()||(file as File).name?.replace(/\.epub$/i,'')||'Untitled cookbook',author=tags(d,'creator')[0]?.textContent?.trim()||'';
 const items=tags(d,'item'),manifest=new Map(items.map(i=>[i.getAttribute('id'),i])),byPath=new Map(items.map(i=>[resolve(root,i.getAttribute('href')||''),i]));
 const sections=tags(d,'itemref').map(ref=>{const i=manifest.get(ref.getAttribute('idref'));return i?resolve(root,i.getAttribute('href')||''):''});if(!sections.length||sections.length>2000||sections.some(p=>!p||!archive.has(p)))throw Error('EPUB reading order is incomplete or exceeds 2,000 sections.');
 const nav=items.find(i=>(i.getAttribute('properties')||'').split(/\s+/).includes('nav')),ncx=items.find(i=>i.getAttribute('media-type')==='application/x-dtbncx+xml');
 const labels=new Map<string,string>();
 try{
  if(nav){const p=resolve(root,nav.getAttribute('href')||'');const navDoc=XML(await archive.get(p));const toc=tags(navDoc,'nav').find(n=>Array.from(n.attributes).some(a=>a.localName==='type'&&a.value.includes('toc')))||navDoc.documentElement;for(const l of tags(toc,'a')){const h=resolve(p,l.getAttribute('href')||'');if(h&&!labels.has(h))labels.set(h,l.textContent?.trim()||'');}}
  else if(ncx){const p=resolve(root,ncx.getAttribute('href')||'');for(const n of tags(XML(await archive.get(p)),'navPoint')){const h=resolve(p,tags(n,'content')[0]?.getAttribute('src')||'');if(h&&!labels.has(h))labels.set(h,tags(n,'text')[0]?.textContent?.trim()||'');}}
 }catch{}
 const coverItem=items.find(i=>(i.getAttribute('properties')||'').split(/\s+/).includes('cover-image'))||manifest.get(tags(d,'meta').find(m=>m.getAttribute('name')==='cover')?.getAttribute('content')||'');
 const cover=coverItem?resolve(root,coverItem.getAttribute('href')||''):resolve(root,items.find(i=>/(^|[/-])cover[_.-]/i.test(i.getAttribute('href')||'')&&/^image\//.test(i.getAttribute('media-type')||''))?.getAttribute('href')||'');
 const names=archive.names(),folded=new Map<string,string|null>();for(const n of names){const lower=n.toLowerCase();folded.set(lower,folded.has(lower)?null:n)}
 function locate(p:string){if(!p)return '';if(archive.has(p))return p;const encoded=p.split('/').map(encodeURIComponent).join('/');if(archive.has(encoded))return encoded;return folded.get(p.toLowerCase())||''}
 const imageMime=(p:string)=>{const m=(byPath.get(p)?.getAttribute('media-type')||'').toLowerCase().split(';')[0];return /^image\/(jpeg|jpg|png|gif|webp|svg\+xml|avif|bmp|heic|heif|tiff)$/.test(m)?m.replace('image/jpg','image/jpeg'):({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',avif:'image/avif',bmp:'image/bmp',heic:'image/heic',heif:'image/heif',tif:'image/tiff',tiff:'image/tiff'} as Record<string,string>)[p.split('.').pop()?.toLowerCase()||'']};
 function dataImage(ref:string){const m=/^data:(image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml));base64,([a-z0-9+/=\s]+)$/i.exec(ref);if(!m||m[2].length>44*MB)return null;const raw=atob(m[2].replace(/\s/g,''));return new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:m[1]})}
 async function sourceImage(base:string,ref:string){if(/^data:/i.test(ref))return dataImage(ref);return image(resolve(base,ref))}

 async function image(p:string){p=locate(p);const mime=imageMime(p);if(!mime||!p)return null;const bytes=await archive.get(p);return bytes?new Blob([bytes],{type:mime}):null}
 async function svgImage(svg:Element,base:string){const clone=svg.cloneNode(true) as Element;for(const n of Array.from(clone.querySelectorAll('script,foreignObject,iframe,object,embed,style,link')))n.remove();
 for(const n of [clone,...Array.from(clone.querySelectorAll('*'))])for(const a of Array.from(n.attributes)){if(/^on/i.test(a.name)||a.localName==='style'||/url\s*\(/i.test(a.value))n.removeAttributeNode(a);else if(a.localName==='href'){if(a.value.startsWith('#'))continue;const b=await sourceImage(base,a.value).catch(()=>null);if(b&&b.type!=='image/svg+xml'){const data=await new Promise<string>((ok,no)=>{const f=new FileReader();f.onload=()=>ok(String(f.result));f.onerror=no;f.readAsDataURL(b)});n.setAttributeNS(a.namespaceURI,a.name,data)}else n.removeAttributeNode(a)}}
 if(!clone.getAttribute('xmlns'))clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
 return new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml'})}

 return {archive,title,author,subjects:tags(d,'subject').map(x=>x.textContent?.trim()||'').filter(Boolean),sections,labels,cover,image,sourceImage,svgImage};
}
let entries:Entry[]=[],active:Entry|null=null,book:Awaited<ReturnType<typeof readBook>>|PDFBook|null=null,current=0,renderToken=0,urls:string[]=[];
function clearUrls(){for(const u of urls)URL.revokeObjectURL(u);urls=[];}
function blobURL(b:Blob){const u=URL.createObjectURL(b);urls.push(u);return u;}
const screen=el('div','screen');screen.id='screenCookbooks';screen.style.display='none';
const top=el('div','topbar');top.append(button('‹',()=>{if(active){showShelf()}else location.hash='#/';},'backbtn'),el('div','wordmark','Cookbooks'));screen.append(top);top.querySelector('button')!.setAttribute('aria-label','Back to cookbook shelf');
const status=el('p','cb-status');status.setAttribute('role','status');
const shelf=el('section','cb-shelf'),reader=el('section','cb-reader');screen.append(status,shelf,reader);document.querySelector('main')!.append(screen);
const hero=el('div','cb-hero');hero.append(el('div','cb-kicker','THE COOKBOOK COLLECTION'),el('h1','','The cookbook shelf'),el('p','','EPUB and PDF · Up to 2 GB per book. Keep this page open while saving.'));
const controls=el('div','cb-controls');const search=el('input','cb-search') as HTMLInputElement;search.type='search';search.placeholder='Find a cookbook or author';search.setAttribute('aria-label','Search cookbooks');search.oninput=drawList;
const picker=el('input') as HTMLInputElement;picker.type='file';picker.accept='.epub,.pdf,application/epub+zip,application/pdf';picker.multiple=true;picker.hidden=true;picker.onchange=()=>{const files=Array.from(picker.files||[]);picker.value='';void importBooks(files)};
const list=el('div','cb-collection'),help=el('p','cb-help','Books saved in Office appear here automatically when both apps share the same browser storage. If your Office home-screen app has separate storage, open Office → EPUB & ebooks → saved book → Export EPUB, save to Files, then use Add books. Use Keep in Recipe Bench for an independent local copy.'); 
const add=button('＋ Add books',()=>picker.click(),'cb-btn cb-primary'),refresh=button('Refresh Office shelf',()=>void showShelf(true));controls.append(add,refresh,picker);
shelf.append(hero,search,controls,list,help);
const readerMain=el('div','r-main'),stage=el('div','b-stage'),pageWin=el('div','b-window'),flow=el('div','b-flow'),head=el('section','r-head'),body=el('article','r-text cb-pages');head.hidden=true;flow.append(head,body);pageWin.append(flow);stage.append(pageWin);readerMain.append(stage);reader.append(readerMain);
const bookTitle=el('div','r-name'),bookAuthor=el('span'),chapterSelect=el('select') as HTMLSelectElement,readInfo=el('span'),sectionStatus=el('small');
chapterSelect.setAttribute('aria-label','Choose book section');chapterSelect.onchange=()=>void readChapter(+chapterSelect.value);
const rTop=el('header','r-top'),rRow=el('div','r-row'),leftPill=el('div','r-pill'),rightPill=el('div','r-pill');
leftPill.append(button('‹ Books',()=>void showShelf(),'cb-back'));
const lampOpen=button('☀ 80%',()=>{},'cb-lamp-button');lampOpen.setAttribute('aria-label','Lamp, desk and zoom');const textBtn=button('Aa',()=>{},'cb-textbtn');textBtn.setAttribute('aria-label','Text size and colors');
const exportBtn=button('↓',async()=>{if(!active)return;try{const f=await (active.shelf==='office'?office:local).reopenEpub(active.meta);const u=URL.createObjectURL(f),a=document.createElement('a');a.href=u;a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}catch(e){status.textContent=String((e as Error).message)}},'cb-export');exportBtn.setAttribute('aria-label','Save complete book');
rightPill.append(lampOpen,textBtn,exportBtn);rRow.append(leftPill,bookTitle,rightPill);rTop.append(rRow);reader.append(rTop);
const footer=el('nav','r-bar'),dock=el('div','r-dock'),pick=el('label','r-pick'),label=el('span');pick.append(label,chapterSelect);label.append(readInfo,sectionStatus);
const prev=button('‹ Previous',()=>view.turn(-1)),next=button('Next ›',()=>view.turn(1));dock.append(prev,pick,next);footer.append(dock);reader.append(footer);
const Marks=(window as any).ReaderMarks;
let settings={lamp:{b:80,w:55,x:43,style:'bronze'},zoom:.88,font:17,paper:'aged'};
try{const x=JSON.parse(localStorage.getItem('rb-cookbook-reader-v2')||'null');if(x){settings={...settings,...x};settings.zoom=Math.max(.36,Math.min(2.6,Number(settings.zoom)||.88));settings.font=Math.max(14,Math.min(28,Number(settings.font)||17));if(!['aged','white','night'].includes(settings.paper))settings.paper='aged'}}catch{}
function saveSettings(){try{localStorage.setItem('rb-cookbook-reader-v2',JSON.stringify(settings))}catch{}}
const panel=el('div','cb-real-panel'),typePanel=el('div','cb-real-panel cb-typemenu');reader.append(panel,typePanel);const setLamp=Marks.createLamp(readerMain);
let view:any;let loading=false,loaded=false;let requestedSection=-1;
function updatePage({leaf,last,leaves,spot}:any){if(loading)return;readInfo.textContent=leaves>1?'Page '+(leaf+1)+(last>leaf+1?'–'+last:'')+' / '+leaves:'Page '+(current+1);sectionStatus.textContent=book?'Section '+(current+1)+' / '+book.sections.length:'';prev.disabled=!view?.can(-1);next.disabled=!view?.can(1);if(active){try{localStorage.setItem('rb-cookbook:'+active.shelf+':'+active.meta.id,String(current));localStorage.setItem('rb-cookbook-spot:'+active.shelf+':'+active.meta.id+':'+current,String(spot||0))}catch{}}}
view=createBook({main:readerMain,stage,body,head,go:(n:number)=>void readChapter(n-1),onLeaf:updatePage,canTurn:()=>!loading&&loaded,art:'reader-art/',onZoom:(z:number)=>{settings.zoom=z;saveSettings();lampBox.showZoom?.()},folio:(i:number)=>String(i+1)});
const lit=(v:any)=>{setLamp(v);lampOpen.textContent='☀ '+Math.round(v.b)+'%';settings.lamp=v;saveSettings()};
const lampBox=Marks.lampPanel(settings.lamp,lit,{get:()=>view.zoom,set:(z:number)=>view.zoomTo(z)});panel.append(lampBox);Marks.popover(lampOpen,panel);setLamp.touch(lampBox);lit(lampBox.value);
const typeLabel=el('label','','Text size'),fontSlider=el('input') as HTMLInputElement;fontSlider.type='range';fontSlider.min='14';fontSlider.max='28';fontSlider.value=String(settings.font);fontSlider.setAttribute('aria-label','Text size');typeLabel.append(fontSlider);typePanel.append(typeLabel);
const papers=el('div','cb-papers');for(const [v,name] of [['aged','Cream'],['white','White'],['night','Night']]){const b=button(name,()=>{settings.paper=v;applyType()},'cb-btn');b.dataset.paper=v;papers.append(b)}typePanel.append(papers);fontSlider.oninput=()=>{settings.font=+fontSlider.value;applyType()};Marks.popover(textBtn,typePanel);
function applyType(){document.documentElement.dataset.paper=settings.paper;readerMain.style.setProperty('--fs',settings.font+'px');for(const b of papers.children)b.setAttribute('aria-pressed',String((b as HTMLElement).dataset.paper===settings.paper));fontSlider.value=String(settings.font);saveSettings();if(view.on&&!loading)view.refresh()}
function stopReader(){loading=false;loaded=false;requestedSection=-1;view.use(false);screen.classList.remove('cb-reading');chapterSelect.disabled=false;delete document.documentElement.dataset.paper;panel.hidden=true;typePanel.hidden=true;body.replaceChildren()}
function startReader(){screen.classList.add('cb-reading');applyType();view.use(true);view.zoomTo(innerWidth<600&&settings.zoom<.74?Math.min(settings.zoom,.46):settings.zoom,true);lampBox.showZoom?.();lit(lampBox.value)}
document.addEventListener('keydown',e=>{if(!view.on||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.target instanceof HTMLButtonElement)return;if(e.key==='ArrowRight'){e.preventDefault();view.turn(1)}else if(e.key==='ArrowLeft'){e.preventDefault();view.turn(-1)}});
const covers=new Map<string,Blob>();
const seenRead=()=>{try{return JSON.parse(localStorage.getItem('rb-cookbook-recent')||'[]') as string[]}catch{return []}};
const entryKey=(e:Entry)=>e.shelf+':'+e.meta.id;
const touched=(e:Entry)=>{try{localStorage.setItem('rb-cookbook-recent',JSON.stringify([entryKey(e),...seenRead().filter(x=>x!==entryKey(e))].slice(0,30)))}catch{}};
const shelfMode=button('Grid',()=>{const on=list.classList.toggle('cb-grid-view');shelfMode.textContent=on?'Sliders':'Grid';shelfMode.setAttribute('aria-pressed',String(on))},'cb-btn cb-view-toggle');controls.append(shelfMode);
function makeRail(title:string,subtitle:string,count:number){const section=el('section','cb-rail-section'),head=el('div','cb-rail-head'),labels=el('div');labels.append(el('h2','',title),el('p','',subtitle));const rail=el('div','cb-grid cb-rail');rail.tabIndex=0;rail.setAttribute('aria-label',title);const nav=el('div','cb-arrows');nav.append(button('‹',()=>rail.scrollBy({left:-Math.max(140,rail.clientWidth*.72),behavior:'smooth'}),'cb-arrow'),button('›',()=>rail.scrollBy({left:Math.max(140,rail.clientWidth*.72),behavior:'smooth'}),'cb-arrow'));nav.children[0].setAttribute('aria-label','Scroll '+title+' left');nav.children[1].setAttribute('aria-label','Scroll '+title+' right');head.append(labels);if(count>1)head.append(nav);section.append(head,rail);list.append(section);return rail}
// Stable identity across Office/local copies; no database migration required.
const categoryStorage='rb-cookbook-categories-v1';
let assigned:Record<string,string>={};
try{const data=JSON.parse(localStorage.getItem(categoryStorage)||'{}');if(data&&typeof data==='object'&&!Array.isArray(data))assigned=Object.assign(Object.create(null),data)}catch{}
const categoryKey=(meta:Meta)=>JSON.stringify([meta.name,meta.size]);
// Removing a Recipe Bench book must never delete an Office source.
// A hidden-source list prevents a duplicate Office copy from reappearing.
const hideKey='rb-cookbook-hidden-office-v1';
let hiddenOffice=new Set<string>(),officeBooks:Meta[]=[],localBooks:Meta[]=[];
try{const value=JSON.parse(localStorage.getItem(hideKey)||'[]');if(Array.isArray(value))hiddenOffice=new Set(value.filter(x=>typeof x==='string'))}catch{}
function setOfficeHidden(key:string,hide:boolean){
 const next=new Set(hiddenOffice);if(hide)next.add(key);else next.delete(key);
 try{localStorage.setItem(hideKey,JSON.stringify([...next]));hiddenOffice=next;return true}
 catch{status.textContent='Could not save this change. Check device storage.';return false}
}
const restore=button('Hidden Office books',()=>showHidden(),'cb-btn cb-restore');restore.hidden=true;controls.append(restore);
function showHidden(){
 const editor=el('div','cb-edit-backdrop'),dialog=el('section','cb-category-dialog');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-label','Hidden Office books');dialog.setAttribute('aria-modal','true');
 dialog.append(el('h2','','Hidden Office books'),el('p','cb-muted','These books are still in Office. Restore any book to Recipe Bench.'));
 const hidden=officeBooks.filter(m=>hiddenOffice.has(categoryKey(m)));
 for(const m of hidden){const row=el('div','cb-restore-row');row.append(el('span','',m.title),button('Restore',async()=>{if(setOfficeHidden(categoryKey(m),false)){editor.remove();await showShelf()}},'cb-btn'));dialog.append(row)}
 if(!hidden.length)dialog.append(el('p','cb-muted','No hidden Office books available.'));
 const close=()=>editor.remove();dialog.append(button('Done',close));editor.append(dialog);editor.onclick=ev=>{if(ev.target===editor)close()};document.body.append(editor);dialog.querySelector('button')?.focus();
}
async function removeBook(e:Entry){
 const key=categoryKey(e.meta),copies=localBooks.filter(m=>categoryKey(m)===key),hasOffice=officeBooks.some(m=>categoryKey(m)===key);
 const detail=copies.length?'Delete the saved Recipe Bench copy? You can add it again from the original file.': 'Hide this book from Recipe Bench? You can restore it later.';
 if(!confirm('Remove “'+e.meta.title+'” from Recipe Bench?\n\n'+detail+(hasOffice?' Your Office copy will stay intact.':'')))return;
 // Record before deletion; if this fails, leave the saved file alone.
 if(!setOfficeHidden(key,true))return;
 try{for(const m of copies){await local.removeEpub(m);covers.delete('local:'+m.id)}await showShelf();status.textContent='Removed '+e.meta.title+' from Recipe Bench.'}
 catch(err){await showShelf();status.textContent='Could not finish removal: '+(err as Error).message}
}

const categoryFor=(e:Entry)=>assigned[categoryKey(e.meta)]||suggestCategory(e.meta.title,e.meta.name);
function saveCategory(e:Entry,category:string){
 const key=categoryKey(e.meta),previous=assigned[key];assigned[key]=category;
 try{localStorage.setItem(categoryStorage,JSON.stringify(assigned));return true}
 catch{if(previous)assigned[key]=previous;else delete assigned[key];status.textContent='Could not save category. Please check device storage.';return false}
}
const filters=el('div','cb-filters');
const categorySelect=el('select','cb-select') as HTMLSelectElement;categorySelect.setAttribute('aria-label','Filter by category');
const sortSelect=el('select','cb-select') as HTMLSelectElement;sortSelect.setAttribute('aria-label','Sort books');
function option(value:string,label:string){const o=el('option','',label) as HTMLOptionElement;o.value=value;return o}
for(const [v,l] of [['new','Recently added'],['title','Title A–Z'],['author','Author A–Z'],['recent','Recently read']])sortSelect.append(option(v,l));
const groupSelect=el('select','cb-select') as HTMLSelectElement;groupSelect.setAttribute('aria-label','Shelf layout');groupSelect.append(option('categories','By category'),option('all','All books'));
const filterLabel=(name:string,control:HTMLSelectElement)=>{const l=el('label','cb-filter-label',name);l.append(control);return l};
filters.append(filterLabel('Category',categorySelect),filterLabel('Sort by',sortSelect),filterLabel('Shelves',groupSelect));
shelf.insertBefore(filters,list);
try{const prefs=JSON.parse(localStorage.getItem('rb-cookbook-shelf-view')||'{}');if(['new','title','author','recent'].includes(prefs.sort))sortSelect.value=prefs.sort;if(['categories','all'].includes(prefs.group))groupSelect.value=prefs.group;if(prefs.grid){list.classList.add('cb-grid-view');shelfMode.textContent='Sliders';shelfMode.setAttribute('aria-pressed','true')}}catch{}
function saveView(){try{localStorage.setItem('rb-cookbook-shelf-view',JSON.stringify({sort:sortSelect.value,group:groupSelect.value,grid:list.classList.contains('cb-grid-view')}))}catch{}}
for(const c of [categorySelect,sortSelect,groupSelect])c.onchange=()=>{saveView();drawList()};
shelfMode.addEventListener('click',saveView);
function categories(){return [...new Set(entries.map(categoryFor))].sort((a,b)=>a==='Uncategorized'?1:b==='Uncategorized'?-1:a.localeCompare(b))}
function drawList(){
 list.replaceChildren();const q=search.value.trim().toLowerCase(),cats=categories(),selected=categorySelect.value||'';
 categorySelect.replaceChildren(option('','All categories'),...cats.map(c=>option(c,c+' ('+entries.filter(e=>categoryFor(e)===c).length+')')));
 categorySelect.value=cats.includes(selected)?selected:'';
 const cat=categorySelect.value,rec=seenRead(),rank=(e:Entry)=>{const i=rec.indexOf(entryKey(e));return i<0?Infinity:i};
 const matches=entries.filter(e=>(!cat||categoryFor(e)===cat)&&(e.meta.title+' '+e.meta.author+' '+e.meta.name+' '+categoryFor(e)).toLowerCase().includes(q));
 matches.sort((a,b)=>sortSelect.value==='title'?a.meta.title.localeCompare(b.meta.title):sortSelect.value==='author'?(a.meta.author||'~').localeCompare(b.meta.author||'~')||a.meta.title.localeCompare(b.meta.title):sortSelect.value==='recent'?rank(a)-rank(b)||b.meta.updated-a.meta.updated:b.meta.updated-a.meta.updated);
 list.dataset.shown=String(matches.length);updateHealth();
 if(!matches.length){list.append(el('div','cb-empty',q||cat?'No matching cookbooks.':'No saved books in this browser yet. Add EPUB or PDF books or open Office and save your books.'));return}
 const recent=rec.map(k=>matches.find(e=>entryKey(e)===k)).filter((e):e is Entry=>!!e);
 if(recent.length&&matches.length>1&&!q&&!cat&&groupSelect.value==='categories'){const rail=makeRail('Continue reading','Pick up where you left off',Math.min(recent.length,10));rail.parentElement!.classList.add('cb-continue-rail');for(const e of recent.slice(0,10))drawCard(e,rail,true)}
 const groups=q||cat||groupSelect.value==='all'?[[q?'Search results':cat||'All cookbooks',matches] as [string,Entry[]]]:cats.map(c=>[c,matches.filter(e=>categoryFor(e)===c)] as [string,Entry[]]);
 for(const [name,books] of groups){if(!books.length)continue;const rail=makeRail(name,books.length+' '+(books.length===1?'book':'books')+(books.length>1?' · Swipe to browse':''),books.length);for(const e of books)drawCard(e,rail,false)}
}
function editCategory(e:Entry){
 const current=categoryFor(e),editor=el('div','cb-edit-backdrop'),dialog=el('section','cb-category-dialog');dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','Change book category');
 const choose=el('select','cb-select') as HTMLSelectElement;choose.setAttribute('aria-label','Book category');
 const choices=[...new Set([...DEFAULT_CATEGORIES,...Object.values(assigned).filter(x=>typeof x==='string'),current])].sort((a,b)=>a.localeCompare(b));
 choose.append(...choices.map(c=>option(c,c)),option('__custom__','＋ Create custom category'));choose.value=current;
 const custom=el('input','cb-search') as HTMLInputElement;custom.placeholder='New category name';custom.maxLength=60;custom.hidden=true;custom.setAttribute('aria-label','New category name');choose.onchange=()=>{custom.hidden=choose.value!=='__custom__';if(!custom.hidden)custom.focus()};
 const close=()=>{editor.remove();document.removeEventListener('keydown',escape);};
 const escape=(ev:KeyboardEvent)=>{if(ev.key==='Escape')close()};document.addEventListener('keydown',escape);
 const actions=el('div','cb-controls');actions.append(button('Cancel',close),button('Save category',()=>{const val=(choose.value==='__custom__'?custom.value:choose.value).trim();if(!val){custom.focus();return}const existing=choices.find(c=>c.toLowerCase()===val.toLowerCase());if(saveCategory(e,existing||val)){close();categorySelect.value='';drawList()}},'cb-btn cb-primary'));
 dialog.append(el('h2','','Move to a category'),el('p','cb-muted',e.meta.title),choose,custom,actions);editor.append(dialog);editor.onclick=ev=>{if(ev.target===editor)close()};document.body.append(editor);choose.focus();
}
function drawCard(e:Entry,rail:HTMLElement,recent:boolean){const c=el('div','cb-book');const b=button('',()=>void openBook(e),'cb-open');const art=el('span','cb-cover'),initial=el('span','cb-cover-text',e.meta.title);art.append(el('span','cb-cover-label','COOKBOOK'),initial,el('span','cb-cover-author',e.meta.author));b.append(art,el('strong','',e.meta.title),el('span','cb-muted',e.meta.author||e.meta.name),el('small','cb-source',(e.shelf==='office'?'Office · ':'On this device · ')+(/\.pdf$/i.test(e.meta.name)?'PDF · ':'EPUB · ')+(e.meta.size<MB?(Math.round(e.meta.size/1024)+' KB'):e.meta.size>=1e9?(e.meta.size/1e9).toFixed(2)+' GB':(e.meta.size/MB).toFixed(1)+' MB')));c.dataset.key=entryKey(e);c.append(b,el('div','cb-check'));paintCard(e,c);if(recent){c.classList.add('cb-recent-card');let n=0;try{n=+(localStorage.getItem('rb-cookbook:'+entryKey(e))||'0')}catch{}const meter=el('span','cb-progress');meter.style.setProperty('--progress',Math.max(2,Math.min(100,(n+1)/Math.max(1,e.meta.sections)*100))+'%');c.append(meter)}else if(e.shelf==='office'){const keep=button('Keep in Recipe Bench',async()=>{if(busy)return;keep.disabled=true;try{const f=await office.reopenEpub(e.meta);await importBooks([f])}catch(err){status.textContent=reason(err)}finally{keep.disabled=false}},'cb-remove');keep.disabled=busy;c.append(keep)}const remove=button('Remove book',()=>void removeBook(e),'cb-remove-book');remove.setAttribute('aria-label','Remove '+e.meta.title+' from Recipe Bench');remove.disabled=busy;c.append(remove);if(!recent){const categoryButton=button('↳ '+categoryFor(e),()=>editCategory(e),'cb-category-button');categoryButton.setAttribute('aria-label','Change category for '+e.meta.title);c.append(categoryButton)}rail.append(c);
}
// The file, not its catalog entry, is the source of truth. Never mark an
// import ready until a fresh handle opens and a reading sample decodes.
type Phase='Queued'|'Reading'|'Saving'|'Checking'|'Ready'|'Already saved'|'Repaired'|'Needs attention'|'Interrupted';
type Job={name:string,size:number,phase:Phase,detail:string};
const checks=new Map<string,string>(); // '' = checked, otherwise the reason
const pooled=new Map<string,Entry[]>(),checking=new Map<string,Promise<void>>();
const historyKey='rb-cookbook-last-import-v1';
let jobs:Job[]=[],busy=false,scan=0,loadingShelf=0,storageWarning='';
const health=el('div','cb-health'),countLine=el('span'),progress=el('progress') as HTMLProgressElement;
const showAll=button('Show all',()=>{search.value='';categorySelect.value='';drawList()},'cb-chip');
const recheck=button('Recheck books',()=>void showShelf(true),'cb-chip');
health.append(countLine,showAll,recheck,progress);
progress.setAttribute('aria-label','Books checked');progress.hidden=true;
const batch=el('details','cb-batch') as HTMLDetailsElement,summary=el('summary'),rows=el('div','cb-results');
batch.append(summary,rows);batch.hidden=true;
shelf.insertBefore(batch,filters);shelf.insertBefore(health,list);
const retryNote=el('p','cb-retry-note','Select the original files again with Add books. Working copies are skipped.');retryNote.hidden=true;shelf.insertBefore(retryNote,list);
const keyOf=(f:{name:string,size:number})=>JSON.stringify([f.name,f.size]);
const pending=(phase:Phase)=>['Queued','Reading','Saving','Checking'].includes(phase);
const problem=(phase:Phase)=>phase==='Needs attention'||phase==='Interrupted';
const reason=(err:any)=>err?.name==='QuotaExceededError'?'Not enough device storage. Free space, then retry.':
 err?.name==='NotFoundError'?'The saved file is missing. Select the original in Files.':
 err?.name==='NotReadableError'?'Can’t read this file. Download it in Files first.':String(err?.message||'Unable to read this file.').slice(0,220);
function badge(phase:Phase){
 const x=el('span','cb-state',phase);
 x.dataset.state=problem(phase)?'bad':pending(phase)?'wait':'ok';
 return x;
}
function renderJobs(rebuild=false){
 batch.hidden=!jobs.length;
 const failed=jobs.filter(j=>problem(j.phase)).length,waiting=jobs.filter(j=>pending(j.phase)).length;
 const done=jobs.length-waiting-failed;
 summary.textContent=(waiting?'Adding books':'Last import')+' · '+done+' of '+jobs.length+' ready'+(failed?' · '+failed+(failed===1?' needs':' need')+' attention':'');
 if(rebuild)rows.replaceChildren();
 for(const [i,j] of jobs.entries()){
  const row=rows.children[i] as HTMLElement||el('div','cb-result');
  const sig=JSON.stringify([j.name,j.phase,j.detail]);
  if(row.dataset.sig===sig)continue;
  row.dataset.sig=sig;row.replaceChildren(el('strong','',j.name),badge(j.phase));
  if(j.detail)row.append(el('small','',j.detail));
  if(!row.parentElement)rows.append(row);
  if(batch.open&&pending(j.phase)&&j.phase!=='Queued'&&rows.clientHeight>0){
   const delta=row.getBoundingClientRect().bottom-rows.getBoundingClientRect().bottom;
   if(delta>0)rows.scrollTop+=delta;
  }
 }

}
function saveJobs(){try{localStorage.setItem(historyKey,JSON.stringify(jobs))}catch{}}
try{
 const last=JSON.parse(localStorage.getItem(historyKey)||'[]');
 if(Array.isArray(last))jobs=last.filter(j=>typeof j?.name==='string'&&typeof j.size==='number'&&typeof j.phase==='string');
 for(const j of jobs)if(pending(j.phase)){j.phase='Interrupted';j.detail='Rechecking this device. If missing, choose the file again.'}
 batch.open=jobs.some(j=>problem(j.phase));renderJobs(true);
}catch{}
function updateHealth(){
 const ok=entries.filter(e=>checks.get(entryKey(e))==='').length;
 const bad=entries.filter(e=>!!checks.get(entryKey(e))).length;
 const n=entries.length,wait=n-ok-bad;
 const shown=Number(list.dataset.shown||0);
 countLine.textContent=ok+' of '+n+' ready'+(wait?' · '+wait+' checking':'')+(bad?' · '+bad+(bad===1?' needs':' need')+' attention':'')+(shown!==n?' · '+shown+' shown':'');
 progress.hidden=!wait;progress.max=Math.max(1,n);progress.value=ok+bad;
 showAll.hidden=!categorySelect.value&&!search.value;
 health.hidden=!n&&!storageWarning&&!search.value;
 health.dataset.issue=bad?'yes':'no';
 retryNote.hidden=!bad||busy;
 recheck.disabled=busy;
}
async function verify(file:File,coverKey?:string){
 const p=await parseFile(file);
 try{
  if('pdf' in p){
   const page=await pdfPage(p.pdf,1,520);
   if(!page?.size)throw Error('Unable to render the first PDF page.');
   if(coverKey&&covers.size<48)covers.set(coverKey,page);
  }else{
   let readable=false;
   for(const path of p.sections){
    const doc=XML(await p.archive.get(path)),node=tags(doc,'body')[0]||doc.documentElement;
    if(node.textContent?.trim()||node.querySelector('img,svg,image,object')||node.querySelector('[style*="background"]')){
     readable=true;break;
    }
   }
   if(!readable)throw Error('No readable sections found.');
   if(coverKey&&p.cover&&covers.size<48){
    const image=await p.image(p.cover).catch(()=>null);
    if(image&&image.size<4*MB)covers.set(coverKey,image);
   }
  }
  return {title:p.title,author:p.author,sections:p.sections.length,chapter:0,subjects:'subjects' in p?p.subjects:[]};
 }finally{if('pdf' in p)await p.pdf.destroy().catch(()=>{})}
}
function readSaved(e:Entry){return (e.shelf==='office'?office:local).reopenEpub(e.meta)}
function paintCard(e:Entry,card:HTMLElement){
 const k=entryKey(e),error=checks.get(k),state=error===undefined?'Checking':error?'Needs attention':'Ready';
 const holder=card.querySelector('.cb-check')!;
 holder.replaceChildren(badge(state));
 if(error){
  holder.append(el('small','cb-why',error),button('Choose file again',()=>picker.click(),'cb-chip'));
  (holder.lastElementChild as HTMLButtonElement).disabled=busy;
 }
 const art=card.querySelector('.cb-cover')!,blob=covers.get(k);
 if(blob&&!art.querySelector('img')){
  const img=new Image(),url=URL.createObjectURL(blob);img.alt='';
  img.onload=()=>URL.revokeObjectURL(url);
  img.onerror=()=>{URL.revokeObjectURL(url);art.replaceChildren(el('span','cb-cover-text',e.meta.title))};
  img.src=url;art.replaceChildren(img);
 }
}
function repaint(e:Entry){
 for(const c of list.querySelectorAll<HTMLElement>('.cb-book'))if(c.dataset.key===entryKey(e))paintCard(e,c);
 updateHealth();
}
async function checkSaved(e:Entry){
 const id=entryKey(e);
 if(checking.has(id))return checking.get(id)!;
 const task=(async()=>{
  try{const f=await readSaved(e);await verify(f,id);checks.set(id,'')}
  catch(err){checks.set(id,reason(err));covers.delete(id)}
  finally{checking.delete(id)}
 })();
 checking.set(id,task);return task;
}
async function checkGroup(original:Entry,token:number){
 const key=categoryKey(original.meta);
 for(const candidate of pooled.get(key)||[original]){
  if(token!==scan)return;
  if(!checks.has(entryKey(candidate)))await checkSaved(candidate);
  if(token!==scan)return;
  if(checks.get(entryKey(candidate))===''){
   if(original!==candidate){
    const i=entries.indexOf(original);
    if(i>=0){entries[i]=candidate;drawList()}
   }
   repaint(candidate);return;
  }
 }
 repaint(original);
}
async function refreshBooks(force=false){
 const seq=++loadingShelf,token=++scan;
 const results=await Promise.allSettled([office.listEpubs(),local.listEpubs()]);
 if(seq!==loadingShelf)return;
 storageWarning=results.some(r=>r.status==='rejected')?'Some browser storage could not be read. Try Recheck books.':'';
 if(results[0].status==='fulfilled')officeBooks=results[0].value;
 if(results[1].status==='fulfilled')localBooks=results[1].value;
 if(force){checks.clear();covers.clear()}
 pooled.clear();entries=[];
 for(const [source,books] of [['local',localBooks],['office',officeBooks]] as const){
  for(const meta of books){
   const key=categoryKey(meta);
   if(source==='office'&&hiddenOffice.has(key))continue;
   if(!pooled.has(key))pooled.set(key,[]);
   pooled.get(key)!.push({meta,shelf:source});
  }
 }
 for(const options of pooled.values())entries.push(options.find(e=>checks.get(entryKey(e))==='')||options[0]);
 const hiddenCount=officeBooks.filter(m=>hiddenOffice.has(categoryKey(m))).length;
 restore.hidden=!hiddenCount;restore.textContent='Hidden Office books ('+hiddenCount+')';
 drawList();
 if(!busy&&!active)status.textContent=storageWarning;
 for(const e of [...entries]){
  if(token!==scan)return;
  await checkGroup(e,token);
 }
 if(token!==scan||busy)return;
 // A historical success is not proof of a file after a refresh or removal.
 for(const j of jobs){
  const match=entries.find(e=>categoryKey(e.meta)===keyOf(j));
  if(problem(j.phase)&&match&&checks.get(entryKey(match))===''&&match.shelf==='local'){
   j.phase='Ready';j.detail='Saved copy opened successfully on this device.';
  }else if(j.phase==='Interrupted'){
   j.detail='Not verified. Use Add books to select this file again.';
  }else if(match&&checks.get(entryKey(match))){
   j.phase='Needs attention';j.detail=checks.get(entryKey(match))!;
  }
 }
 if(!storageWarning)jobs=jobs.filter(j=>problem(j.phase)||entries.some(e=>categoryKey(e.meta)===keyOf(j)));
 if(!jobs.some(j=>problem(j.phase)))batch.open=false;
 renderJobs(true);saveJobs();
}
async function showShelf(force=false){
 if(book&&'pdf' in book)void book.pdf.destroy();
 active=null;book=null;renderToken++;clearUrls();reader.hidden=true;shelf.hidden=false;stopReader();window.scrollTo(0,0);
 if(busy){drawList();return}
 status.textContent='Checking saved books…';await refreshBooks(force);
}
async function importBooks(files:File[]){
 if(!files.length||busy)return;
 busy=true;add.disabled=refresh.disabled=recheck.disabled=picker.disabled=true;
 ++scan;++loadingShelf;
 search.value='';categorySelect.value='';
 jobs=files.map(f=>({name:f.name,size:f.size,phase:'Queued',detail:''}));
 batch.open=true;renderJobs(true);saveJobs();drawList();let count=0,duplicates=0;
 try{
  await Promise.allSettled([...checking.values()]);
  const existing=await local.listEpubs();
  const available=existing.map(meta=>({meta,shelf:'local'} as Entry));
  for(const [i,f] of files.entries()){
   const j=jobs[i];
   function state(phase:Phase,detail=''){
    const changed=j.phase!==phase;j.phase=phase;j.detail=detail;
    if(changed)saveJobs();
    renderJobs();
    if(!active)status.textContent='Book '+(i+1)+' of '+files.length+' · '+phase+' · '+f.name+(phase==='Saving'?' · '+detail:'');
   }
   try{
    if(f.size>BOOK_MAX)throw Error(SIZE_ERROR);
    state('Checking');
    const matches=available.filter(e=>categoryKey(e.meta)===keyOf(f));
    let duplicate=false;
    for(const e of matches){
     await checkSaved(e);
     if(checks.get(entryKey(e))===''){duplicate=true;break}
    }
    if(duplicate){duplicates++;state('Already saved','Saved copy opened successfully.');continue}
    state('Reading');
    const info=await verify(f);
    state('Saving','0%');
    const meta=await local.keepEpub(f,info,n=>state('Saving',Math.min(99,Math.floor(n*100))+'%'));
    const entry:Entry={meta,shelf:'local'};
    state('Checking','Opening the saved copy…');
    await checkSaved(entry);
    if(checks.get(entryKey(entry)))throw Error(checks.get(entryKey(entry)));
    available.unshift(entry);
    const k=categoryKey(meta);
    if(hiddenOffice.has(k))setOfficeHidden(k,false);
    if(!assigned[k])saveCategory(entry,suggestCategory(info.title,f.name,info.subjects));
    count++;state(matches.length?'Repaired':'Ready',meta.title);
    const n=entries.findIndex(e=>categoryKey(e.meta)===k);
    if(n<0)entries.unshift(entry);else entries[n]=entry;
    if(!active)drawList();
   }catch(err){state('Needs attention',reason(err))}
  }
 }catch(err){for(const j of jobs)if(pending(j.phase)){j.phase='Needs attention';j.detail=reason(err)}}
 finally{
  busy=false;add.disabled=refresh.disabled=recheck.disabled=picker.disabled=false;
  const failed=jobs.filter(j=>problem(j.phase)).length;
  batch.open=!!failed;renderJobs(true);saveJobs();
  if(!active){
   try{await refreshBooks()}catch(err){storageWarning=reason(err)}
   if(!active&&!busy)status.textContent=count+' book'+(count===1?'':'s')+' added.'+(duplicates?' '+duplicates+' already verified.':'')+(failed?' '+failed+' failed. See Last import.':'')+(storageWarning?' '+storageWarning:'');
  }
 }
}
async function openBook(e:Entry){let tok=++renderToken;status.textContent='Opening '+e.meta.title+'…';try{const f=await (e.shelf==='office'?office:local).reopenEpub(e.meta);const p=await parseFile(f);if(tok!==renderToken){if('pdf' in p)await p.pdf.destroy();return}active=e;book=p;touched(e);shelf.hidden=true;reader.hidden=false;startReader();bookTitle.textContent=p.title;bookAuthor.textContent=p.author;chapterSelect.replaceChildren();p.sections.forEach((path,i)=>{const o=el('option','',String(i+1)+'. '+(p.labels.get(path)||'Section '+(i+1))) as HTMLOptionElement;o.value=String(i);chapterSelect.append(o)});let resume=0;try{resume=+(localStorage.getItem('rb-cookbook:'+e.shelf+':'+e.meta.id)||'0')}catch{}await readChapter(Number.isInteger(resume)&&resume>=0&&resume<p.sections.length?resume:0)}catch(err){if(tok===renderToken){checks.set(entryKey(e),reason(err));repaint(e);status.textContent=reason(err)}}}
const allowed=new Set('p h1 h2 h3 h4 h5 h6 div span section article header footer aside blockquote pre code em strong b i u s sub sup small br hr ul ol li dl dt dd table thead tbody tfoot tr th td caption figure figcaption img a abbr cite q mark'.split(' '));
const blocked=new Set('script style iframe embed audio video form input button link meta head noscript'.split(' '));
async function readChapter(i:number){const p=book,e=active;if(!p||!e||i<0||i>=p.sections.length||loading)return;
 const tok=++renderToken;loading=true;requestedSection=i;view.pause();chapterSelect.disabled=true;prev.disabled=true;next.disabled=true;status.textContent='Preparing section '+(i+1)+' of '+p.sections.length+'…';
 const freshUrls:string[]=[];const stagedUrl=(b:Blob)=>{const u=URL.createObjectURL(b);freshUrls.push(u);return u};
 const discard=()=>freshUrls.forEach(u=>URL.revokeObjectURL(u));
 function commit(content:Node,spot:number,message=''){if(tok!==renderToken){discard();return false}const old=urls;urls=freshUrls;body.replaceChildren(content);current=i;checks.set(entryKey(e!),'');chapterSelect.value=String(i);chapterSelect.disabled=false;loading=false;loaded=true;requestedSection=-1;status.textContent=message;view.show({page:i+1,total:p!.sections.length,title:p!.title,spot});old.forEach(u=>URL.revokeObjectURL(u));return true}
 function fail(err:unknown){discard();if(tok!==renderToken)return;loading=false;requestedSection=-1;chapterSelect.disabled=false;chapterSelect.value=String(current);status.textContent='Section '+(i+1)+' could not load. '+(err as Error).message;prev.disabled=!loaded||!view.can(-1);next.disabled=!loaded||!view.can(1);if(!loaded){checks.set(entryKey(e!),reason(err));const retry=button('Retry section',()=>void readChapter(i));status.append(' ',retry)}}
 let imageBytes=0,found=0,missing=0;const href=p.sections[i],frag=document.createDocumentFragment();
 try{
 if('pdf' in p){const blob=await pdfPage(p.pdf,i+1,1600);if(tok!==renderToken){discard();return}if(!blob)throw Error('PDF page could not be rendered.');const image=new Image();image.alt='Original PDF page '+(i+1);image.src=stagedUrl(blob);await image.decode();const figure=el('figure','cb-pdfpage');figure.append(image);commit(figure,0);return}
 const bytes=await p.archive!.get(href);const doc=XML(bytes);const source=tags(doc,'body')[0]||doc.documentElement;
 const backgroundMap=new Map<Element,{ref:string;base:string}>();
 async function collectCSS(css:string,base:string){for(const m of css.matchAll(/([^{}]+)\{([^{}]*?background(?:-image)?\s*:[^{}]*?url\(\s*['"]?([^)'"]+)['"]?\s*\)[^{}]*)\}/gi)){try{for(const target of Array.from(source.querySelectorAll(m[1].trim()))){if(!target.querySelector('img,image,svg'))backgroundMap.set(target,{ref:m[3].trim(),base})}}catch{}}}
 for(const css of tags(doc,'style'))await collectCSS(css.textContent||'',href);
 for(const link of tags(doc,'link').filter(x=>(x.getAttribute('rel')||'').includes('stylesheet'))){const path=resolve(href,link.getAttribute('href')||'');try{const b=await p.archive!.get(path);if(b)await collectCSS(strFromU8(b),path)}catch{}}

 async function walk(n:Node,parent:Node){if(tok!==renderToken)return;if(n.nodeType===3){parent.appendChild(document.createTextNode(n.textContent||''));return}if(n.nodeType!==1)return;const src=n as Element,t=src.localName.toLowerCase();if(blocked.has(t))return;
 async function addImage(ref:string,inline?:Element,base=href){found++;status.textContent='Preparing section '+(i+1)+' · picture '+found;try{const ep=p as Awaited<ReturnType<typeof readBook>>;const blob=inline?await ep.svgImage(inline,href):await ep.sourceImage(base,ref);if(!blob)throw Error('Missing image');if(tok!==renderToken)return;const url=URL.createObjectURL(blob);const im=new Image();im.alt=src.getAttribute('alt')||src.getAttribute('title')||'';im.src=url;
 try{await im.decode();if(tok!==renderToken)return;if(!im.naturalWidth||!im.naturalHeight)throw Error('Image cannot be decoded');
 // Downsample huge original photos per image to keep the mobile reading session responsive.
 const max=1800,k=Math.min(1,max/Math.max(im.naturalWidth,im.naturalHeight));let output=blob;
 if(k<1||blob.size>3*MB){const c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.naturalWidth*k));c.height=Math.max(1,Math.round(im.naturalHeight*k));const ctx=c.getContext('2d')!;ctx.drawImage(im,0,0,c.width,c.height);output=await new Promise<Blob>((ok)=>c.toBlob(b=>ok(b||blob),'image/webp',.88));c.width=c.height=0}
 if(tok!==renderToken)return;
 imageBytes+=output.size;if(imageBytes>96*MB)throw Error('Illustration memory limit');const target=new Image();target.alt=im.alt;target.src=stagedUrl(output);await target.decode();if(tok!==renderToken)return;target.width=target.naturalWidth;target.height=target.naturalHeight;const fig=el('figure','cb-epub-photo');fig.append(target);parent.appendChild(fig);
 }finally{URL.revokeObjectURL(url)}
 }catch(err){if(tok!==renderToken)return;missing++;const n=el('p','cb-image-note',src.getAttribute('alt')||'Illustration could not be displayed');parent.appendChild(n)}}
 if(t==='img'||t==='image'||t==='object'){const ref=src.getAttribute('data-src')||src.getAttribute('data-original')||src.getAttribute('src')||src.getAttribute('href')||src.getAttributeNS('http://www.w3.org/1999/xlink','href')||src.getAttribute('data')||((src.getAttribute('srcset')||'').split(',')[0].trim().split(/\s+/)[0])||((src.parentElement?.localName==='picture'?src.parentElement.querySelector('source[srcset]')?.getAttribute('srcset'):'')||'').split(',')[0].trim().split(/\s+/)[0];if(ref){await addImage(ref);return}if(t!=='object')return}
 if(t==='svg'){await addImage('',src);return}
 const background=/(?:background(?:-image)?\s*:[^;]*?)url\(\s*['"]?([^)'"]+)['"]?\s*\)/i.exec(src.getAttribute('style')||'');if(background)await addImage(background[1].trim());else{const bg=backgroundMap.get(src);if(bg)await addImage(bg.ref,undefined,bg.base)}

 const out=allowed.has(t)?el(t):el('div');const id=src.getAttribute('id');if(id)out.id='cb-page-'+id;
 if(t==='a'){const link=src.getAttribute('href')||'';const idx=p!.sections.indexOf(resolve(href,link));if(idx>=0){(out as HTMLAnchorElement).href='#';out.onclick=async ev=>{ev.preventDefault();await readChapter(idx);const anchor=link.split('#')[1];if(anchor){const target=document.getElementById('cb-page-'+anchor);if(target)view.reveal(target)}}}}
 if(t==='td'||t==='th'){for(const attr of ['colspan','rowspan']){const v=+String(src.getAttribute(attr)||'1');if(v>=1&&v<=100)out.setAttribute(attr,String(v))}}
 if(t==='ol'){const start=src.getAttribute('start');if(start&&/^\d+$/.test(start))out.setAttribute('start',start)}
 parent.appendChild(out);for(const child of Array.from(src.childNodes))await walk(child,out);
 }
 for(const n of Array.from(source.childNodes))await walk(n,frag);
 if(tok!==renderToken){discard();return}
 // Empty publisher spacer sections are skipped. Do not silently skip a failed image.
 const hasContent=!!frag.textContent?.trim()||!!frag.querySelector('img,svg,canvas');
 if(!hasContent){discard();loading=false;requestedSection=-1;const dir=loaded&&i<current?-1:1;const n=i+dir;
 if(n>=0&&n<p.sections.length){void readChapter(n);return}
 status.textContent='End of book.';chapterSelect.disabled=false;chapterSelect.value=String(current);if(loaded){prev.disabled=!view.can(-1);next.disabled=true}else{body.replaceChildren(el('p','','No readable content in this section.'));loaded=true;view.show({page:i+1,total:p.sections.length,title:p.title})}return}
 const heading=frag.querySelector('h1,h2,h3')?.textContent?.trim();if(heading&&!p.labels.has(href))chapterSelect.options[i].textContent=(i+1)+'. '+heading;let spot=0;try{spot=+(localStorage.getItem('rb-cookbook-spot:'+e.shelf+':'+e.meta.id+':'+i)||0)}catch{}
 commit(frag,spot,missing?missing+' of '+found+' illustrations could not display; original EPUB unchanged.':'');
 }catch(err){fail(err)}

}
const bridge=window as any;
const oldHash=bridge.hashFor,oldParse=bridge.parseHash,oldRoute=bridge.applyRoute;
bridge.hashFor=(r:any)=>r.screen==='cookbooks'?'#/cookbooks':oldHash(r);
bridge.parseHash=()=>location.hash.replace(/^#\/?/,'')==='cookbooks'?{screen:'cookbooks'}:oldParse();
bridge.applyRoute=(r:any)=>{if(r.screen==='cookbooks'){bridge.showScreen('cookbooks');screen.style.display='block';document.querySelectorAll('.bottomnav button').forEach(x=>x.removeAttribute('aria-current'));nav.setAttribute('aria-current','true');window.scrollTo(0,0);void showShelf()}else{if(book&&'pdf' in book)void book.pdf.destroy();book=null;active=null;stopReader();screen.style.display='none';nav.removeAttribute('aria-current');renderToken++;clearUrls();oldRoute(r)}};
const goto=()=>bridge.navigate({screen:'cookbooks'});
const nav=button('',()=>{}) as HTMLButtonElement;nav.id='navCookbooks';nav.className='';nav.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v15"/></svg>Books';nav.onclick=goto;document.querySelector('.bottomnav')!.insertBefore(nav,byId('navSaved'));
const promo=button('',()=>{},'cb-promo');promo.onclick=goto;promo.append(el('span','cb-promo-icon','▤'),el('span','cb-promo-copy',''),el('span','cb-promo-arrow','›'));promo.children[1].append(el('strong','','Cookbooks'),el('small','','Add books or check saved copies.'));
byId('homeBrowse').prepend(promo);
if(bridge.parseHash().screen==='cookbooks')bridge.applyRoute({screen:'cookbooks'});
