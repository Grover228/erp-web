// Bounded DER/BER structural prefilter, never mathematical trust verification.
const must=x=>{if(!x)throw Error('shape')};
function parse(b){let count=0;const one=(offset,end,depth)=>{must(depth<=24&&++count<=10000&&offset+2<=end);const start=offset,tag=b[offset++];must((tag&31)!==31);let len=b[offset++];if(len===128){must(tag&32);const dataStart=offset,children=[];while(offset+2<=end&&!(b[offset]===0&&b[offset+1]===0)){const x=one(offset,end,depth+1);children.push(x);offset=x.finish}must(offset+2<=end&&b[offset]===0&&b[offset+1]===0);return {tag,start,offset:dataStart,finish:offset+2,bytes:b.subarray(dataStart,offset),raw:b.subarray(start,offset+2),children}}if(len&128){const n=len&127;must(n>=1&&n<=4&&offset+n<=end&&b[offset]!==0);len=0;for(let i=0;i<n;i++)len=len*256+b[offset++];must(len>=128)}const finish=offset+len;must(finish<=end);const node={tag,start,offset,finish,bytes:b.subarray(offset,finish),raw:b.subarray(start,finish),children:[]};if(tag&32){while(offset<finish){const x=one(offset,finish,depth+1);node.children.push(x);offset=x.finish}must(offset===finish)}return node};const root=one(0,b.length,0);must(root.finish===b.length);return root}
function oid(x){must(x?.tag===6&&x.bytes.length>0&&x.bytes.length<=40);let parts=[],v=0;for(const z of x.bytes){v=v*128+(z&127);must(Number.isSafeInteger(v));if(!(z&128)){parts.push(v);v=0}}must(!(x.bytes[x.bytes.length-1]&128)&&parts.length);const a=parts.shift();return [(a<40?0:a<80?1:2),a<40?a:a<80?a-40:a-80,...parts].join('.')}
const eq=(a,b)=>a?.length===b?.length&&a.every((x,i)=>x===b[i]);const seq=n=>{must(n?.tag===0x30);return n.children};
const DIGEST=new Set(['1.2.643.7.1.1.2.2','1.2.643.7.1.1.2.3']),SIG=new Set(['1.2.643.7.1.1.3.2','1.2.643.7.1.1.3.3','1.2.643.7.1.1.1.1','1.2.643.7.1.1.1.2']);

// Exact plain detached GOST CMS: one embedded certificate, one issuer/serial signer,
// no signed/unsigned attributes; never a fallback from failed CAdES verification.
export function extractPlainSellerCertificate(b){
 try{
 const root=seq(parse(b));must(root.length===2&&oid(root[0])==='1.2.840.113549.1.7.2'&&root[1].tag===0xa0&&root[1].children.length===1);
 const sd=seq(root[1].children[0]);must(sd.length===5&&sd[0].tag===2&&sd[1].tag===0x31&&sd[1].children.length===1);
 const digest=oid(seq(sd[1].children[0])[0]);must(DIGEST.has(digest));
 const enc=seq(sd[2]);must(enc.length===1&&oid(enc[0])==='1.2.840.113549.1.7.1');
 const certs=sd[3],infos=sd[4];must(certs.tag===0xa0&&certs.children.length===1&&infos.tag===0x31&&infos.children.length===1);
 const si=seq(infos.children[0]);must(si.length===5&&si[0].tag===2);const sid=seq(si[1]);must(sid.length===2&&sid[0].tag===0x30&&sid[1].tag===2&&oid(seq(si[2])[0])===digest&&SIG.has(oid(seq(si[3])[0]))&&si[4].tag===4&&[64,128].includes(si[4].bytes.length));
 const certificate=certs.children[0],c=seq(certificate);must(c.length===3);const t=seq(c[0]),s=t[0].tag===0xa0?1:0;must(t[s].tag===2&&t[s+2].tag===0x30&&eq(t[s].raw,sid[1].raw)&&eq(t[s+2].raw,sid[0].raw));
 return btoa(String.fromCharCode(...certificate.raw));
 }catch{throw Error('Исходная подпись не соответствует подтверждённому формату откреплённого PKCS#7 с одним подписантом')}
}
