import {strFromU8} from 'fflate';
import {openArchive,MB,EPUB_MAX} from './epub-archive';
import * as office from './office-shelf';
import * as local from './local-shelf';
type Meta=office.SavedEpub;
type Entry={meta:Meta,shelf:'office'|'local'};
const el=(tag:string,cls='',text='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;};
const button=(label:string,fn:()=>any,cls='cb-btn')=>{const b=el('button',cls,label) as HTMLButtonElement;b.type='button';b.onclick=fn;return b;};
const byId=(id:string)=>document.getElementById(id)!;
const XML=(bytes:Uint8Array|undefined)=>{if(!bytes)throw Error('Missing EPUB content');const d=new DOMParser().parseFromString(strFromU8(bytes),'application/xml');if(d.querySelector('parsererror'))throw Error('Invalid EPUB XML');return d;};
const tags=(d:Document|Element,t:string)=>Array.from(d.getElementsByTagNameNS('*',t));
function resolve(base:string,href:string){let raw=href.split(/[?#]/)[0];if(!raw)return base;if(/^[a-z][\w+.-]*:|^\/|^\\/i.test(raw))return '';try{raw=decodeURIComponent(raw)}catch{return ''}const parts=base.split('/').slice(0,-1);for(const p of raw.split('/')){if(!p||p==='.')continue;if(p==='..'){if(!parts.length)return '';parts.pop()}else if(p.includes('\\'))return '';else parts.push(p)}return parts.join('/')}
async function readBook(file:Blob){
 const archive=await openArchive(file);const mt=await archive.get('mimetype');if(!mt||strFromU8(mt).trim()!=='application/epub+zip')throw Error('Not a valid EPUB.');
 if(archive.has('META-INF/encryption.xml')){const d=XML(await archive.get('META-INF/encryption.xml'));if(tags(d,'EncryptedData').some(e=>!['http://www.idpf.org/2008/embedding','http://ns.adobe.com/pdf/enc#RC'].includes(tags(e,'EncryptionMethod')[0]?.getAttribute('Algorithm')||'')))throw Error('This EPUB cannot be decoded.')}
 const root=tags(XML(await archive.get('META-INF/container.xml')),'rootfile')[0]?.getAttribute('full-path');if(!root)throw Error('Missing EPUB package.');
 const d=XML(await archive.get(root)),title=tags(d,'title')[0]?.textContent?.trim()||'Untitled cookbook',author=tags(d,'creator')[0]?.textContent?.trim()||'';
 const items=tags(d,'item'),manifest=new Map(items.map(i=>[i.getAttribute('id'),i])),byPath=new Map(items.map(i=>[resolve(root,i.getAttribute('href')||''),i]));
 const sections=tags(d,'itemref').map(ref=>{const i=manifest.get(ref.getAttribute('idref'));return i?resolve(root,i.getAttribute('href')||''):''});if(!sections.length||sections.length>2000||sections.some(p=>!p||!archive.has(p)))throw Error('EPUB reading order is incomplete or exceeds 2,000 sections.');
 const nav=items.find(i=>(i.getAttribute('properties')||'').split(/\s+/).includes('nav')),ncx=items.find(i=>i.getAttribute('media-type')==='application/x-dtbncx+xml');
 const labels=new Map<string,string>();
 try{
  if(nav){const p=resolve(root,nav.getAttribute('href')||'');const navDoc=XML(await archive.get(p));const toc=tags(navDoc,'nav').find(n=>Array.from(n.attributes).some(a=>a.localName==='type'&&a.value.includes('toc')))||navDoc.documentElement;for(const l of tags(toc,'a')){const h=resolve(p,l.getAttribute('href')||'');if(h&&!labels.has(h))labels.set(h,l.textContent?.trim()||'');}}
  else if(ncx){const p=resolve(root,ncx.getAttribute('href')||'');for(const n of tags(XML(await archive.get(p)),'navPoint')){const h=resolve(p,tags(n,'content')[0]?.getAttribute('src')||'');if(h&&!labels.has(h))labels.set(h,tags(n,'text')[0]?.textContent?.trim()||'');}}
 }catch{}
 const coverItem=items.find(i=>(i.getAttribute('properties')||'').split(/\s+/).includes('cover-image'))||manifest.get(tags(d,'meta').find(m=>m.getAttribute('name')==='cover')?.getAttribute('content')||'');
 const cover=coverItem?resolve(root,coverItem.getAttribute('href')||''):'';
 const imageMime=(p:string)=>{const m=byPath.get(p)?.getAttribute('media-type')||'';return /^image\/(jpeg|png|gif|webp|svg\+xml|avif|bmp)$/.test(m)?m:({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',avif:'image/avif',bmp:'image/bmp'} as Record<string,string>)[p.split('.').pop()?.toLowerCase()||'']};
 async function image(p:string){const mime=imageMime(p);if(!mime||!archive.has(p))return null;const bytes=await archive.get(p);return bytes?new Blob([bytes],{type:mime}):null}
 return {archive,title,author,sections,labels,cover,image};
}
let entries:Entry[]=[],active:Entry|null=null,book:Awaited<ReturnType<typeof readBook>>|null=null,current=0,renderToken=0,urls:string[]=[];
function clearUrls(){for(const u of urls)URL.revokeObjectURL(u);urls=[];}
function blobURL(b:Blob){const u=URL.createObjectURL(b);urls.push(u);return u;}
const screen=el('div','screen');screen.id='screenCookbooks';screen.style.display='none';
const top=el('div','topbar');top.append(button('‹',()=>{if(active){active=null;book=null;renderToken++;clearUrls();showShelf()}else location.hash='#/';},'backbtn'),el('div','wordmark','Cookbooks'));screen.append(top);
const status=el('p','cb-status');status.setAttribute('role','status');
const shelf=el('section','cb-shelf'),reader=el('section','cb-reader');screen.append(status,shelf,reader);document.querySelector('main')!.append(screen);
const hero=el('div','cb-hero');hero.append(el('div','cb-kicker','THE COOKBOOK COLLECTION'),el('h1','','The cookbook shelf'),el('p','','Complete books, recipes and original illustrations. Saved on this device.'));
const controls=el('div','cb-controls');const search=el('input','cb-search') as HTMLInputElement;search.type='search';search.placeholder='Find a cookbook or author';search.setAttribute('aria-label','Search cookbooks');search.oninput=drawList;
const picker=el('input') as HTMLInputElement;picker.type='file';picker.accept='.epub,application/epub+zip';picker.multiple=true;picker.hidden=true;picker.onchange=()=>{const files=Array.from(picker.files||[]);picker.value='';void importBooks(files)};
const list=el('div','cb-grid'),help=el('p','cb-help','Books saved in Office appear here automatically when both apps share the same browser storage. If your Office home-screen app has separate storage, open Office → EPUB & ebooks → saved book → Export EPUB, save to Files, then use Add EPUBs. Use Keep in Recipe Bench for an independent local copy.'); 
const add=button('＋ Add EPUBs',()=>picker.click(),'cb-btn cb-primary'),refresh=button('Refresh Office shelf',()=>void showShelf());controls.append(add,refresh,picker);
shelf.append(hero,search,controls,list,help);
const readHead=el('header','cb-readhead'),bookTitle=el('h1'),bookAuthor=el('p','cb-muted'),chapterSelect=el('select','cb-select') as HTMLSelectElement,readInfo=el('p','cb-muted'),body=el('article','cb-pages');readHead.append(bookTitle,bookAuthor,chapterSelect,readInfo);
chapterSelect.setAttribute('aria-label','Choose book section');chapterSelect.onchange=()=>void readChapter(+chapterSelect.value);
const prev=button('‹ Previous',()=>void readChapter(current-1)),next=button('Next ›',()=>void readChapter(current+1)),footer=el('div','cb-pagination');footer.append(prev,next);
const exportBtn=button('Save complete EPUB',async()=>{if(!active)return;try{const f=await (active.shelf==='office'?office:local).reopenEpub(active.meta);const u=URL.createObjectURL(f),a=document.createElement('a');a.href=u;a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000)}catch(e){status.textContent=String((e as Error).message)}});
reader.append(readHead,body,footer,exportBtn);
let coverQueue=Promise.resolve();
function drawList(){list.replaceChildren();const q=search.value.trim().toLowerCase();const matches=entries.filter(e=>(e.meta.title+' '+e.meta.author+' '+e.meta.name).toLowerCase().includes(q));if(!matches.length){list.append(el('div','cb-empty',q?'No matching cookbooks.':'No saved books in this browser yet. Add EPUBs or open Office and save your books.'));return}
 for(const e of matches){const c=el('div','cb-book');const b=button('',()=>void openBook(e),'cb-open');const art=el('span','cb-cover'),initial=el('span','cb-cover-text',e.meta.title);art.append(el('span','cb-cover-label','COOKBOOK'),initial,el('span','cb-cover-author',e.meta.author));b.append(art,el('strong','',e.meta.title),el('span','cb-muted',e.meta.author||e.meta.name),el('small','cb-source',(e.shelf==='office'?'Office · ':'On this device · ')+(e.meta.size/MB).toFixed(1)+' MB'));c.append(b);if(e.shelf==='office'){const keep=button('Keep in Recipe Bench',async()=>{keep.setAttribute('disabled','');try{const f=await office.reopenEpub(e.meta);await local.keepEpub(f,{title:e.meta.title,author:e.meta.author,sections:e.meta.sections,chapter:e.meta.chapter},n=>status.textContent='Saving '+e.meta.title+' · '+Math.round(n*100)+'%');await showShelf()}catch(err){status.textContent=(err as Error).message;keep.removeAttribute('disabled')}},'cb-remove');c.append(keep)}else{c.append(button('Remove local copy',async()=>{if(!confirm('Remove this Recipe Bench copy? Your original file is unchanged.'))return;try{await local.removeEpub(e.meta);await showShelf()}catch(err){status.textContent=(err as Error).message}},'cb-remove'))}list.append(c);
  // Use the original embedded cover when available, without retaining the entire book.
  if(e.meta.size<=EPUB_MAX)coverQueue=coverQueue.then(async()=>{try{if(!art.isConnected)return;const f=await (e.shelf==='office'?office:local).reopenEpub(e.meta);const p=await readBook(f);if(!p.cover||!art.isConnected)return;const blob=await p.image(p.cover);if(!blob||!art.isConnected)return;const u=URL.createObjectURL(blob),img=new Image();img.alt='';img.onload=img.onerror=()=>URL.revokeObjectURL(u);img.src=u;art.replaceChildren(img)}catch{}});
 }
}
async function showShelf(){active=null;book=null;renderToken++;clearUrls();reader.hidden=true;shelf.hidden=false;status.textContent='Checking saved books…';const results=await Promise.allSettled([office.listEpubs(),local.listEpubs()]);entries=[];const seen=new Set<string>();for(const i of [1,0]){const r=results[i];if(r.status==='fulfilled')for(const meta of r.value){const key=meta.name+'|'+meta.size;if(seen.has(key))continue;seen.add(key);entries.push({meta,shelf:i===0?'office':'local'})}}status.textContent=entries.length?entries.length+' complete book'+(entries.length===1?'':'s')+' available'+(results.some(r=>r.status==='rejected')?' · Some storage could not be read':''):(results.some(r=>r.status==='rejected')?'Some storage could not be read. You can import from Files.':'');drawList();}
async function importBooks(files:File[]){if(!files.length)return;add.disabled=true;refresh.disabled=true;const errors:string[]=[];let count=0;try{for(const f of files){try{if(entries.some(e=>e.meta.name===f.name&&e.meta.size===f.size))continue;status.textContent='Reading '+f.name+'…';const p=await readBook(f);await local.keepEpub(f,{title:p.title,author:p.author,sections:p.sections.length,chapter:0},n=>status.textContent='Saving '+p.title+' · '+Math.round(n*100)+'%');count++}catch(e){errors.push(f.name+': '+(e as Error).message)}}await showShelf();status.textContent=count+' book'+(count===1?'':'s')+' added. '+(errors.length?errors.join(' · '):'Full original EPUBs saved on this device.')}finally{add.disabled=false;refresh.disabled=false}}
async function openBook(e:Entry){let tok=++renderToken;status.textContent='Opening '+e.meta.title+'…';try{const f=await (e.shelf==='office'?office:local).reopenEpub(e.meta);const p=await readBook(f);if(tok!==renderToken)return;active=e;book=p;shelf.hidden=true;reader.hidden=false;bookTitle.textContent=p.title;bookAuthor.textContent=p.author;chapterSelect.replaceChildren();p.sections.forEach((path,i)=>{const o=el('option','',String(i+1)+'. '+(p.labels.get(path)||'Section '+(i+1))) as HTMLOptionElement;o.value=String(i);chapterSelect.append(o)});let resume=0;try{resume=+(localStorage.getItem('rb-cookbook:'+e.shelf+':'+e.meta.id)||'0')}catch{}await readChapter(resume)}catch(err){if(tok===renderToken)status.textContent=(err as Error).message}}
const allowed=new Set('p h1 h2 h3 h4 h5 h6 div span section article header footer aside blockquote pre code em strong b i u s sub sup small br hr ul ol li dl dt dd table thead tbody tfoot tr th td caption figure figcaption img a abbr cite q mark'.split(' '));
const blocked=new Set('script style iframe object embed audio video form input button link meta head noscript'.split(' '));
async function readChapter(i:number){const p=book,e=active;if(!p||!e||i<0||i>=p.sections.length)return;const tok=++renderToken;clearUrls();body.replaceChildren();current=i;chapterSelect.value=String(i);prev.disabled=i===0;next.disabled=i===p.sections.length-1;readInfo.textContent='Section '+(i+1)+' of '+p.sections.length;status.textContent='Loading section…';let imageBytes=0;const href=p.sections[i],frag=document.createDocumentFragment();
 try{
 const bytes=await p.archive.get(href);const doc=XML(bytes);const source=tags(doc,'body')[0]||doc.documentElement;
 async function walk(n:Node,parent:Node){if(tok!==renderToken)return;if(n.nodeType===3){parent.appendChild(document.createTextNode(n.textContent||''));return}if(n.nodeType!==1)return;const src=n as Element,t=src.localName.toLowerCase();if(blocked.has(t))return;
 if(t==='img'||t==='image'){const ref=src.getAttribute('src')||src.getAttribute('href')||src.getAttributeNS('http://www.w3.org/1999/xlink','href')||'';const path=resolve(href,ref);const b=await p!.image(path);if(tok!==renderToken)return;if(b){imageBytes+=b.size;if(imageBytes>96*MB)throw Error('This section exceeds the illustration memory limit. The original EPUB remains intact.');const im=new Image();im.alt=src.getAttribute('alt')||'';im.src=blobURL(b);parent.appendChild(im)}else if(src.getAttribute('alt'))parent.appendChild(el('span','',src.getAttribute('alt')!));return}
 const out=allowed.has(t)?el(t):el('div');const id=src.getAttribute('id');if(id)out.id='cb-page-'+id;
 if(t==='a'){const link=src.getAttribute('href')||'';const idx=p!.sections.indexOf(resolve(href,link));if(idx>=0){(out as HTMLAnchorElement).href='#';out.onclick=async ev=>{ev.preventDefault();await readChapter(idx);const anchor=link.split('#')[1];if(anchor)document.getElementById('cb-page-'+anchor)?.scrollIntoView()}}}
 if(t==='td'||t==='th'){for(const attr of ['colspan','rowspan']){const v=+String(src.getAttribute(attr)||'1');if(v>=1&&v<=100)out.setAttribute(attr,String(v))}}
 if(t==='ol'){const start=src.getAttribute('start');if(start&&/^\d+$/.test(start))out.setAttribute('start',start)}
 parent.appendChild(out);for(const child of Array.from(src.childNodes))await walk(child,out);
 }
 for(const n of Array.from(source.childNodes))await walk(n,frag);
 if(tok!==renderToken)return;body.replaceChildren(frag);status.textContent='';const heading=body.querySelector('h1,h2,h3')?.textContent?.trim();if(heading&&!p.labels.has(href))chapterSelect.options[i].textContent=(i+1)+'. '+heading;try{localStorage.setItem('rb-cookbook:'+e.shelf+':'+e.meta.id,String(i))}catch{}window.scrollTo(0,0)
 }catch(err){if(tok===renderToken)status.textContent=(err as Error).message}
}
const bridge=window as any;
const oldHash=bridge.hashFor,oldParse=bridge.parseHash,oldRoute=bridge.applyRoute;
bridge.hashFor=(r:any)=>r.screen==='cookbooks'?'#/cookbooks':oldHash(r);
bridge.parseHash=()=>location.hash.replace(/^#\/?/,'')==='cookbooks'?{screen:'cookbooks'}:oldParse();
bridge.applyRoute=(r:any)=>{if(r.screen==='cookbooks'){bridge.showScreen('cookbooks');screen.style.display='block';document.querySelectorAll('.bottomnav button').forEach(x=>x.removeAttribute('aria-current'));nav.setAttribute('aria-current','true');window.scrollTo(0,0);void showShelf()}else{screen.style.display='none';nav.removeAttribute('aria-current');renderToken++;clearUrls();oldRoute(r)}};
const goto=()=>bridge.navigate({screen:'cookbooks'});
const nav=button('',()=>{}) as HTMLButtonElement;nav.id='navCookbooks';nav.className='';nav.innerHTML='<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5c-3-2-6-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-4-1-7-1-10 1v15"/></svg>Books';nav.onclick=goto;document.querySelector('.bottomnav')!.insertBefore(nav,byId('navSaved'));
const promo=button('',()=>{},'cb-promo');promo.onclick=goto;promo.append(el('span','cb-promo-icon','▤'),el('span','cb-promo-copy',''),el('span','cb-promo-arrow','›'));promo.children[1].append(el('strong','','Cookbooks'),el('small','','Your complete books, ready to read.'));
byId('homeBrowse').prepend(promo);
if(bridge.parseHash().screen==='cookbooks')bridge.applyRoute({screen:'cookbooks'});
