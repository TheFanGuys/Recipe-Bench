// A persisted file slice can report its original slice length, while its
// backing bytes span the entire source file in WebKit after a reload.
// Inspect a wrapper (the same byte view File will concatenate), not just
// the stored .size. Never read a potentially huge legacy object into RAM.
type PartInfo={id:string;parts:number;name:string;size:number};
export async function joinSavedParts(meta:PartInfo,read:(key:string)=>Promise<unknown>):Promise<File>{
 const type=/\.pdf$/i.test(meta.name)?'application/pdf':'application/epub+zip';
 const asFile=(pieces:Blob[])=>new File(pieces,meta.name,{type});
 const pieces:Blob[]=[];
 let total=0,missing=0;
 for(let i=0;i<meta.parts;i++){
  const part=await read(meta.id+':'+i);
  if(!(part instanceof Blob)){missing++;continue}
  const bytes=new Blob([part]);
  // Older WebKit sometimes persisted a full copy per slot. Return a
  // single exact-length candidate. The caller still checks its archive
  // and reading sample before marking it Ready. Nothing is overwritten.
  if(bytes.size===meta.size&&meta.parts>1){
   const recovered=asFile([bytes]);
   if(recovered.size===meta.size)return recovered;
  }
  if(!bytes.size){missing++;continue}
  pieces.push(bytes);total+=bytes.size;
 }
 if(missing||total!==meta.size){
  throw Error('Saved data: '+total.toLocaleString()+' of '+meta.size.toLocaleString()+' bytes'+
   (missing?' ('+missing+' missing pieces)':'')+'. Select the original file again.');
 }
 const file=asFile(pieces);
 if(file.size!==meta.size)throw Error('The browser could not join the saved pieces. Select the original file again.');
 return file;
}
