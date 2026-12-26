import {openDB} from 'idb';
import {EPUB_MAX,MB} from './epub-archive';

export type SavedEpub={id:string;name:string;title:string;author:string;size:number;sections:number;chapter:number;updated:number;backend:'opfs'|'chunks';parts:number};
const db=()=>openDB('recipe-bench-cookbooks-v1',1,{upgrade(d){d.createObjectStore('books',{keyPath:'id'});d.createObjectStore('chunks');}});
const BLOCK=8*MB;
async function folder(){const root=await navigator.storage.getDirectory();return root.getDirectoryHandle('recipe-bench-cookbooks',{create:true});}
export async function listEpubs():Promise<SavedEpub[]>{const d=await db();try{return (await d.getAll('books')).sort((a,b)=>b.updated-a.updated);}finally{d.close();}}
async function dropChunks(id:string,parts:number){const d=await db();try{const tx=d.transaction('chunks','readwrite');for(let i=0;i<parts;i++)await tx.store.delete(id+':'+i);await tx.done;}finally{d.close();}}
export async function keepEpub(file:File,info:{title:string;author:string;sections:number;chapter:number},progress:(n:number)=>void,signal?:AbortSignal):Promise<SavedEpub>{
 if(file.size>EPUB_MAX)throw Error('Choose an EPUB up to 700 MB.');
 const check=()=>{if(signal?.aborted)throw new DOMException('Copy cancelled','AbortError');};
 const estimate=await navigator.storage?.estimate?.().catch(()=>undefined);
 if(estimate?.quota!==undefined&&estimate.usage!==undefined&&estimate.quota-estimate.usage<file.size)throw Error('Not enough browser storage to keep this book. Your original is unchanged.');
 const id=crypto.randomUUID(),parts=Math.ceil(file.size/BLOCK);let backend:SavedEpub['backend']='chunks',dir:FileSystemDirectoryHandle|undefined,writer:FileSystemWritableFileStream|undefined;
 try{if(typeof navigator.storage?.getDirectory==='function'){dir=await folder();const handle=await dir.getFileHandle(id+'.epub',{create:true});if(typeof handle.createWritable==='function'){writer=await handle.createWritable();backend='opfs';}else await dir.removeEntry(id+'.epub').catch(()=>{});}}catch{await dir?.removeEntry(id+'.epub').catch(()=>{});writer=undefined;}
 let completed=0;
 try{
  for(let i=0;i<parts;i++){check();const slice=file.slice(i*BLOCK,Math.min(file.size,(i+1)*BLOCK));if(writer)await writer.write(slice);else{const d=await db();try{await d.put('chunks',slice,id+':'+i);}finally{d.close();}}completed=i+1;progress(Math.min(1,completed/parts));await new Promise(r=>setTimeout(r,0));}
  check();if(writer){await writer.close();writer=undefined;}check();
  const meta:SavedEpub={id,name:file.name,title:info.title,author:info.author,size:file.size,sections:info.sections,chapter:info.chapter,updated:Date.now(),backend,parts};
  const d=await db();try{await d.put('books',meta);}finally{d.close();}return meta;
 }catch(e){if(writer)await writer.abort().catch(()=>{});if(backend==='opfs')await dir?.removeEntry(id+'.epub').catch(()=>{});else await dropChunks(id,completed).catch(()=>{});throw e;}
}
export async function reopenEpub(meta:SavedEpub):Promise<File>{
 if(meta.backend==='opfs'){const f=await (await (await folder()).getFileHandle(meta.id+'.epub')).getFile();if(f.size!==meta.size)throw Error('Saved copy is incomplete. Reopen the original from Files.');return new File([f],meta.name,{type:meta.name.toLowerCase().endsWith('.pdf')?'application/pdf':'application/epub+zip'});}
 const d=await db();try{const chunks:Blob[]=[];for(let i=0;i<meta.parts;i++){const chunk=await d.get('chunks',meta.id+':'+i);if(!(chunk instanceof Blob))throw Error('Saved copy is incomplete. Reopen the original from Files.');chunks.push(chunk);}const f=new File(chunks,meta.name,{type:meta.name.toLowerCase().endsWith('.pdf')?'application/pdf':'application/epub+zip'});if(f.size!==meta.size)throw Error('Saved copy is incomplete.');return f;}finally{d.close();}
}
export async function rememberEpub(id:string,chapter:number){const d=await db();try{const tx=d.transaction('books','readwrite'),meta=await tx.store.get(id);if(meta)await tx.store.put({...meta,chapter,updated:Date.now()});await tx.done;}finally{d.close();}}
export async function removeEpub(meta:SavedEpub){
 if(meta.backend==='opfs'){try{await (await folder()).removeEntry(meta.id+'.epub');}catch(e){if((e as Error).name!=='NotFoundError')throw e;}}
 else await dropChunks(meta.id,meta.parts);
 const d=await db();try{await d.delete('books',meta.id);}finally{d.close();}
}
