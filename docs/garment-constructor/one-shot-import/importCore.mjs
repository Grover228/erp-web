// One-shot fixed artifact import. No overwrite, deletion, policy, or operational data changes.
export const BUCKET="garment-constructor-private";
export const OBJECT="v1/streetstream-constructor.json";
export const EXPECTED_BYTES=1340873;
export const MAX_BYTES=4194304;
export const EXPECTED_SHA="a887a60ea6f50fac7f050de0a45151d1fadf58061db1414b808f2ec74f2f9be7";
const basename="streetstream-constructor.json";
const err=code=>Object.assign(Error(code),{code});
export async function verifyBytes(bytes) {
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==EXPECTED_BYTES)throw err("unexpected_size");
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  if(digest!==EXPECTED_SHA)throw err("unexpected_hash");
  return digest;
}
function checkBucket(b) {
  if(!b||b.id!==BUCKET||b.public!==false||Number(b.file_size_limit)!==MAX_BYTES||b.allowed_mime_types?.length!==1||b.allowed_mime_types[0]!=="application/json")throw err("bucket_config_mismatch");
}
async function listBuckets(storage){
  const r=await storage.listBuckets();
  if(r.error||!Array.isArray(r.data))throw err("bucket_list_failed");
  return r.data.filter(b=>b.id===BUCKET);
}
async function fileExists(files){
  const r=await files.list("v1",{search:basename,limit:100});
  if(r.error||!Array.isArray(r.data)||r.data.length>=100)throw err("object_list_failed");
  return r.data.some(o=>o.name===basename);
}
async function verifyStored(files){
  const result=await files.download(OBJECT);
  if(result.error||!result.data||result.data.size!==EXPECTED_BYTES)throw err("stored_object_unavailable");
  await verifyBytes(new Uint8Array(await result.data.arrayBuffer()));
}
export async function importOne(storage,bytes,{apply=false}={}){
  const digest=await verifyBytes(bytes);
  let buckets=await listBuckets(storage);
  if(buckets.length>1)throw err("bucket_ambiguous");
  let createdBucket=false;
  if(buckets.length===0){
    if(!apply)return {status:"would_create_and_upload",sha256:digest,bytes:EXPECTED_BYTES};
    const result=await storage.createBucket(BUCKET,{public:false,fileSizeLimit:MAX_BYTES,allowedMimeTypes:["application/json"]});
    // If another importer created it first, inspect again; never update an existing bucket.
    buckets=await listBuckets(storage);
    if(buckets.length!==1)throw err("create_bucket_unconfirmed");
    createdBucket=!result.error;
  }
  checkBucket(buckets[0]);
  const files=storage.from(BUCKET);
  if(await fileExists(files)){
    // Existing bytes differing from the exact authorized artifact fail closed.
    await verifyStored(files);
    return {status:"already_verified",createdBucket,sha256:digest,bytes:EXPECTED_BYTES};
  }
  if(!apply)return {status:"would_upload",sha256:digest,bytes:EXPECTED_BYTES};
  const put=await files.upload(OBJECT,bytes,{contentType:"application/json",cacheControl:"0",upsert:false});
  // A failed request or concurrent upload is accepted only if exact object now exists.
  await verifyStored(files);
  return {status:put.error?"verified_after_uncertain_upload":"uploaded_verified",createdBucket,sha256:digest,bytes:EXPECTED_BYTES};
}
