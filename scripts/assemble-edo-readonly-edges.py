from pathlib import Path
import json,hashlib,re,sys
root=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else Path.cwd(); out=root/'candidate';out.mkdir(exist_ok=True)
def old(n):return json.loads((root/'rollback'/f'{n}.json').read_text())['payload']
def files(n):return {f['name']:f['content'] for f in old(n)['files']}
def make_handler(source):
 assert source.count('Deno.serve(async req=>{')==1 and source.rstrip().endswith('});')
 return source.replace('Deno.serve(async req=>{','export const handle=async (req:Request)=>{',1).rstrip()[:-3]+'};\n'
def save(name,data):
 folder=out/name;folder.mkdir(exist_ok=True)
 for n,c in data.items():(folder/n).write_text(c)
 payload={**old(name),'files':[{'name':n,'content':c} for n,c in data.items()]}
 (out/(name+'.json')).write_text(json.dumps(payload,ensure_ascii=False,indent=2))
 return {'name':name,'count':len(data),'sha256':hashlib.sha256(json.dumps(payload,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()}
router='''// Shared bounded read-only dispatcher. The original per-action handler retains all owner, employee, session, exact document and legal checks.
export async function selectAction(request,limit=2048){
 const declared=request.headers.get('content-length');if(declared!==null&&(!/^\\d+$/.test(declared)||Number(declared)>limit))return {oversized:true};
 const reader=request.clone().body?.getReader();if(!reader)return {action:null};
 const chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});return {oversized:true};}chunks.push(value);}}
 finally{try{reader.releaseLock()}catch{}}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 try{const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));return {action:typeof parsed?.action==='string'&&!Array.isArray(parsed)?parsed.action:null};}catch{return {action:null};}
}
export function makeRouter({defaultHandler,routes,limit,rejectOversized}){return async request=>{
 if(request.method!=='POST')return defaultHandler(request);
 let route;try{route=await selectAction(request,limit);}catch{return rejectOversized();}
 if(route.oversized)return rejectOversized();return (routes.get(route.action)??defaultHandler)(request);
};}
'''
# Main audit target, exact route handlers wrapped, never emit private source to GitHub.
target='edo-audit-review-feed'; data=files(target); data['auditFeedEntry.ts']=make_handler(data.pop('index.ts')); route_specs=[('edo-fine-fit-source-review','review_fine_fit','fineFitEntry.ts'),('edo-shop-joy-source-review','review_shop_joy','shopJoyEntry.ts'),('edo-legacy-services-source-review','review_legacy_service','legacyServiceEntry.ts'),('edo-reconciliation-acts-source-review','review_act','actEntry.ts'),('edo-returns-source-review','review_return','returnEntry.ts')];imports=['import {handle as main} from "./auditFeedEntry.ts";']; routes=[]
for src,action,entry in route_specs:
 f=files(src);data[entry]=make_handler(f.pop('index.ts'));var=entry[:-3];imports.append(f'import {{handle as {var}}} from "./{entry}";');routes.append(f'["{action}",{var}]')
 for k,v in f.items():
  if k in data:assert data[k]==v,(src,k)
  else:data[k]=v
imports.append('import {makeRouter} from "./readOnlyRouter.mjs";');data['readOnlyRouter.mjs']=router;data['auditFeed.mjs']=re.sub(r'edo-(legacy-services|reconciliation-acts|returns)-source-review','edo-audit-review-feed',data['auditFeed.mjs']);data['index.ts']='\n'.join(imports)+'''\nconst headers={"Access-Control-Allow-Origin":"https://streetstream.ru","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};\nDeno.serve(makeRouter({defaultHandler:main,routes:new Map(['''+','.join(routes)+''']),limit:2048,rejectOversized:()=>Response.json({error:"Неверный запрос"},{status:400,headers})}));\n''';result=[save(target,data)]
# Historical pair stays separate from signature and marking pipelines; capability identical both routes.
target='edo-historical-outgoing-audit'; data=files(target);data['historicalAuditEntry.ts']=make_handler(data.pop('index.ts'));f=files('edo-historical-outgoing-review');data['historicalTwoEntry.ts']=make_handler(f.pop('index.ts')).replace('"./historical.mjs"','"./historicalTwo.mjs"');data['historicalTwo.mjs']=f.pop('historical.mjs');
for k,v in f.items():assert data[k]==v,(target,k)
data['readOnlyRouter.mjs']=router;data['index.ts']='''import {handle as main} from "./historicalAuditEntry.ts";
import {handle as two} from "./historicalTwoEntry.ts";
import {makeRouter} from "./readOnlyRouter.mjs";
const headers={"Access-Control-Allow-Origin":"https://streetstream.ru","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store"};
Deno.serve(makeRouter({defaultHandler:main,routes:new Map([["review_two_historical",two]]),limit:512,rejectOversized:()=>Response.json({error:"scope"},{status:403,headers})}));
''';result.append(save(target,data));print(json.dumps(result))
