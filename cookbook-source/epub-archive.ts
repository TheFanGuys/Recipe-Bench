import {inflateSync,strFromU8} from 'fflate';
export const MB=1024*1024;
// Decimal GB, like the Files picker. Stay below signed 32-bit PDF offsets.
export const BOOK_MAX=2_000_000_000;
export const SIZE_ERROR='Choose an EPUB or PDF up to 2 GB per book.';
const ENTRY_MAX=32*MB, DIRECTORY_MAX=16*MB;
type Entry={offset:number;size:number;compressed:number;method:number;flags:number;crc:number};
const u16=(v:DataView,p:number)=>v.getUint16(p,true);
const u32=(v:DataView,p:number)=>v.getUint32(p,true);
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function crc32(b:Uint8Array){let c=0xffffffff;for(const n of b)c=table[(c^n)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
export async function openArchive(file:Blob){
 if(file.size>BOOK_MAX)throw Error(SIZE_ERROR);
 const read=async(start:number,length:number)=>{if(start<0||length<0||start+length>file.size)throw Error('Invalid EPUB archive offset.');return new Uint8Array(await file.slice(start,start+length).arrayBuffer());};
 const tailStart=Math.max(0,file.size-65557),tail=await read(tailStart,file.size-tailStart),tv=new DataView(tail.buffer);let end=-1;
 for(let p=tail.length-22;p>=0;p--)if(u32(tv,p)===0x06054b50&&p+22+u16(tv,p+20)===tail.length){end=p;break;}
 if(end<0)throw Error('Invalid EPUB archive directory.');
 const count=u16(tv,end+10),length=u32(tv,end+12),offset=u32(tv,end+16);
 if(u16(tv,end+4)||u16(tv,end+6)||u16(tv,end+8)!==count||count===65535||length===0xffffffff||offset===0xffffffff)throw Error('Multi-volume or ZIP64 archives are not supported.');
 if(count>20000||length>DIRECTORY_MAX||offset+length>tailStart+end)throw Error('EPUB archive directory exceeds safe limits.');
 const dir=await read(offset,length),v=new DataView(dir.buffer),entries=new Map<string,Entry>();let p=0;
 for(let i=0;i<count;i++){if(p+46>dir.length||u32(v,p)!==0x02014b50)throw Error('Invalid EPUB directory entry.');
  const nameLen=u16(v,p+28),extra=u16(v,p+30),comment=u16(v,p+32),next=p+46+nameLen+extra+comment;
  if(next>dir.length)throw Error('Truncated EPUB directory entry.');
  const name=strFromU8(dir.subarray(p+46,p+46+nameLen));
  if(entries.has(name))throw Error('Duplicate EPUB archive entry.');
  entries.set(name,{flags:u16(v,p+8),method:u16(v,p+10),crc:u32(v,p+16),compressed:u32(v,p+20),size:u32(v,p+24),offset:u32(v,p+42)});p=next;
 }
 async function get(name:string):Promise<Uint8Array|undefined>{const e=entries.get(name);if(!e)return;
  if(e.flags&1)throw Error('The contents of this EPUB could not be decoded.');
  if(e.size>ENTRY_MAX||e.compressed>ENTRY_MAX+MB)throw Error('An individual EPUB item exceeds 32 MB. Use a smaller image or chapter.');
  if(e.method!==0&&e.method!==8)throw Error('Unsupported EPUB compression.');
  if(e.offset+30>offset)throw Error('Invalid EPUB local header.');
  const header=await read(e.offset,30),h=new DataView(header.buffer);
  if(u32(h,0)!==0x04034b50||u16(h,8)!==e.method||(u16(h,6)&1))throw Error('Invalid EPUB local header.');
  const start=e.offset+30+u16(h,26)+u16(h,28);
  if(start+e.compressed>offset)throw Error('Truncated EPUB item.');
  const raw=await read(start,e.compressed),out=e.method===0?raw:inflateSync(raw,{out:new Uint8Array(e.size)});
  if(out.length!==e.size||crc32(out)!==e.crc)throw Error('Damaged EPUB item: '+name);
  return out;
 }
 return {has:(name:string)=>entries.has(name),get, names:()=>Array.from(entries.keys())};
}
