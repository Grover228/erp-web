"""Offline actual ERP entry-point checks. Browser routes ALL external HTTP to synthetic fixtures.
No live ERP/CryptoPro/authentication/document actions.
"""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from threading import Thread
from urllib.parse import urlparse
import time,json,base64,os,hashlib
from datetime import datetime,timedelta,timezone
from playwright.sync_api import sync_playwright
DIST=Path(__file__).resolve().parent.parent/"dist"
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(DIST)))
Thread(target=server.serve_forever,daemon=True).start()
base=f"http://127.0.0.1:{server.server_port}"
uid="12345678-1234-1234-1234-123456789012"
user={"id":uid,"email":"example@erp.test","aud":"authenticated","role":"authenticated","app_metadata":{"provider":"email"},"user_metadata":{},"created_at":"2026-01-01T00:00:00Z"}
tok=lambda obj:base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip("=")
jwt=tok({"alg":"HS256","typ":"JWT"})+"."+tok({"sub":uid,"email":user["email"],"exp":int(time.time()+7200),"role":"authenticated","aud":"authenticated"})+".test"
session={"access_token":jwt,"refresh_token":"fake-refresh","expires_at":int(time.time()+7200),"expires_in":7200,"token_type":"bearer","user":user}
emp={"id":"abcdefab-1234-1234-1234-123456789012","auth_user_id":uid,"full_name":"Тест ERP","app_role":"admin","is_active":True,"role":"admin","payment_type":"piece","created_at":"2026-01-01T00:00:00Z","can_use_scanner":True,"can_view_dashboard":True,"can_manage_production":True,"can_manage_directories":True}
kinds=["service"]*3+["act"]*7+["return"]*11
type_map={"service":524,"act":None,"return":520}
rows=[{"documentKey":f"{i+1:064x}","sourceKind":k,"sourceSelector":f"fixture-{i}","number":None if k=="act" else f"fixture-{i}","date":"2026-01-01","totalMinor":1000+i,"group":"history" if k=="service" else ("matched" if k=="act" and i%2 else "hold" if k=="act" else "receipt"),"label":f"Fixture {i}","evidence":"Фиктивное основание","difference":"Фиктивная сверка","legalReady":False,"sendEnabled":False} for i,k in enumerate(kinds)]
docs=[{"documentKey":r["documentKey"],"direction":"incoming","needsOurSignature":True,"date":r["date"],"type":type_map[r["sourceKind"]],"typeLabel":r["sourceKind"],"status":1,"statusLabel":"Требуется подпись","party":"Другой контрагент","businessName":"Фиктивный контрагент","number":r["number"],"totalPriceSource":str(r["totalMinor"])} for r in rows]
for i in range(2):
 r=rows[i]
 r["historicalManualProfile"]={"route":"historical_"+str(i+1),"documentKey":r["documentKey"],"number":r["number"],"amountMinor":r["totalMinor"],"date":r["date"],"name":"Старый профиль (fixture)","prepareEnabled":True,"sendEnabled":True,"titleWorkflowVersion":"current-title-v1","workflowDocumentKey":r["documentKey"],"readinessReadOnly":True}
 docs[i]["status"]=3
feed={"readOnly":True,"complete":True,"legalReady":False,"sendEnabled":False,"asOf":"2026-01-02","rows":[r for i,r in enumerate(rows) if i!=2]}
report={"readOnly":True,"complete":True,"wholeHistory":True,"total":21,"ozon":0,"needsOurSignature":21,"results":{},"documents":docs,"groups":[]}
renewal_fixture=os.environ.get("ERP_RENEWAL_FIXTURE")=="1"
if renewal_fixture:rows[0]["historicalManualProfile"]["sendEnabled"]=False
docs[0]["status"]=4;docs[0]["needsOurSignature"]=False
for d in docs[1:]:d["status"]=3
report["needsOurSignature"]=20;report["results"]={"incoming":{"complete":True,"startOffset":0}}
feed["rows"]=[r for i,r in enumerate(rows) if i not in (0,2)]
rows[1]["journalProjection"]={"readOnly":True,"state":"uncertain","renewalAvailable":False,"eventKnown":False,"providerStatus":None}
g=[]
for idx,r in enumerate(rows[10:]):
 marked=idx>=3;kind="return_documentary" if marked else "return_unmarked";batch="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" if marked else "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
 p={"route":"ozon_garment_documentary_batch" if marked else "ozon_unmarked_return_batch","documentKey":r["documentKey"],"number":r["number"],"amountMinor":r["totalMinor"],"date":r["date"],"receiptDate":r["date"],"name":"synthetic","pilotNumber":str(idx+1),"batchId":batch,"prepareEnabled":False,"sendEnabled":False}
 if marked:p.update(caveatVersion="garment-documentary-receipt-no-kiz-v1",markingMovementConfirmed=False,operatorAutomaticGisForwardingPossible=True)
 r["garmentReturnManualProfile" if marked else "unmarkedReturnManualProfile"]=p
 x=next((v for v in g if v["kind"]==kind),None)
 if not x:
  x={"kind":kind,"batchId":batch,"size":8 if marked else 3,"documentKeys":[],"version":"current-return-group-v1","readOnly":True,"scope":"group","prepareEnabled":False,"sendEnabled":False,"allExpiredUnsent":True};g.append(x)
 x["documentKeys"].append(r["documentKey"])
feed["returnTitleWorkflows"]=g
xml_by_key={}
for q in g:
 q.update(prepareEnabled=False,profileProvisionEnabled=False,profileEnableEnabled=False,sendEnabled=True,signatureScope="group")
 for k in q["documentKeys"]:xml_by_key[k]=b"<fixture>"+k.encode()+b"</fixture>"
 q["authorizedTitles"]=[{"documentKey":k,"buyerHash":hashlib.sha256(xml_by_key[k]).hexdigest()} for k in q["documentKeys"]]

child_fixture=os.environ.get("ERP_CHILD_SIGNATURE_FIXTURE")=="1"
child_id="dddddddd-dddd-dddd-dddd-dddddddddddd";parent_id="cccccccc-cccc-cccc-cccc-cccccccccccc"
if child_fixture:
 for d in docs[10:13]:d.update(status=4,needsOurSignature=False)
 feed["rows"]=[r for r in feed["rows"] if r["documentKey"] not in {d["documentKey"] for d in docs[10:13]}];report["needsOurSignature"]=17
 g=[q for q in g if q["kind"]=="return_documentary"];q=g[0];q.update(signatureScope="recovery_child",recoveryScope="documentary_pre_network_abort",recoveryChildKnown=True,recoveryParentPacketId=parent_id,recoveryChildPacketId=child_id,authorizedRecoveryTitles=q["authorizedTitles"]);feed["returnTitleWorkflows"]=g

def run(browser,width):
 calls=[]
 state={}
 if child_fixture:state["return_documentary"]={"packetId":child_id,"nextOrdinal":1,"members":[{**m,"ordinal":i+1} for i,m in enumerate(g[0]["authorizedTitles"])]}
 count=8 if child_fixture else 11
 reviewed=[]
 renewed=False
 prepared=False
 prepared_expiry=int(time.time()*1000)+300000
 day=datetime.now(timezone(timedelta(hours=3))).date().isoformat()
 representative="123456789012"
 synthetic_xml=b"<fixture/>";synthetic_sig=b"synthetic-source-signature"
 source_hash=hashlib.sha256(synthetic_xml).hexdigest()
 sig_hash=hashlib.sha256(synthetic_sig).hexdigest()
 key=rows[0]["documentKey"]
 old_issue=(datetime.now(timezone(timedelta(hours=3)))-timedelta(days=1)).date().isoformat()
 old_expiry=int(time.time()*1000)-1000
 source={"documentKey":key,"number":rows[0]["number"],"contentBase64":base64.b64encode(synthetic_xml).decode(),"signatureBase64":base64.b64encode(synthetic_sig).decode(),"expectedXmlHash":source_hash,"expectedSignatureHash":sig_hash,"sellerFilename":"ON_NSCHFDOPPR_fixture.xml","localOnly":True,"serverSellerSignatureVerified":False,"localVerificationAvailable":True,"authorityMode":"operator_mchd_valid_at_signing","expectedRepresentativeInnHash":hashlib.sha256(representative.encode()).hexdigest(),"expectedCertificateThumbprint":"b"*40,"operatorPdfHash":"c"*64,"operatorAttestedValidAtSignature":True,"independentRegistryVerified":False,"sourceDateMismatchAcknowledgmentRequired":False,"sourceBuyerNameMismatchAcknowledgmentRequired":True}
 def status_reply():
  return {"titleWorkflowVersion":"current-title-v1","workflowDocumentKey":key,"readinessReadOnly":True,"status":"pinned_for_manual_review" if prepared or not renewed else "review","prepareEnabled":True,"sendEnabled":False,"sourceHash":source_hash,"buyerHash":"e"*64 if prepared else None if renewed else "d"*64,"buyerIssueDate":day if prepared else None if renewed else old_issue,"buyerExpiresAt":prepared_expiry if prepared else None if renewed else old_expiry,"localReviewAttested":prepared,"eventKnown":False,"providerStatus":None,"renewalAvailable":not renewed,"renewalScope":"individual","renewalDocumentKey":key}
 def mock(route):
  nonlocal renewed,prepared
  req=route.request;url=urlparse(req.url)
  if url.netloc==urlparse(base).netloc:return route.continue_()
  if "supabase.co" not in url.netloc:return route.abort()
  headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,OPTIONS"}
  if req.method=="OPTIONS":return route.fulfill(status=204,headers=headers,body="")
  b=json.loads(req.post_data or "{}");a=b.get("action");calls.append((url.path,a,b.get("documentKey")))
  if url.path.startswith("/auth/v1/user"):data=user
  elif url.path.startswith("/rest/v1/employees"):data=[emp]
  elif url.path.startswith("/rest/v1/user_profiles"):data=[{"role_code":"admin","role":"admin","is_active":True}]
  elif url.path.endswith("/chestny-znak-auth"):data={"configured":True,"connected":True,"expiresAt":"2099-01-01T00:00:00Z","apiVersion":"v3","gisConnected":True}
  elif url.path.endswith("/chz-working-connection"):data={"configured":True,"gis":{"active":True},"suz":{"active":True}}
  elif url.path.endswith("/edo-lite-upd"):
   assert a in ("list","auth_status"),b
   data={"authorized":True,"expiresAt":"2099-01-01T00:00:00Z"} if a=="auth_status" else {"documents":[],"authEnabled":False,"draftEnabled":False,"sendEnabled":False,"autoPrepareEnabled":False}
  elif url.path.endswith("/edo-lite-archive"):
   assert a in ("metadata","detail"),b
   if a=="metadata":data=report
   else:
    d=next(x for x in docs if x["documentKey"]==b["documentKey"])
    data={"readOnly":True,"metadata":d,"content":None,"reason":"Фиктивный исходник"}
  elif url.path.endswith(("/edo-verified-historical-1","/edo-verified-historical-2")):
   assert renewal_fixture and url.path.endswith("/edo-verified-historical-1") and b.get("documentKey")==key, "unexpected historical request in release-OFF/other route"
   if a=="status":data=status_reply()
   elif a=="source":data=source
   elif a=="renew_expired":
    assert b.get("confirmed") is True and not renewed
    renewed=True
    data={**source,"status":"review","nonce":"12345678-1234-4234-8234-123456789012","expiresAt":int(time.time()*1000)+300000}
   elif a=="begin_review":
    assert renewed and not prepared
    data={**source,"nonce":"12345678-1234-4234-8234-123456789012","expiresAt":int(time.time()*1000)+300000}
   elif a=="prepare":
    assert renewed and not prepared
    r=b["review"]
    assert r["sourceBuyerNameMismatchAcknowledged"] is True and r["explicitOwnerAttestation"] is True and r["sellerHash"]==source_hash and r["sellerSignatureHash"]==sig_hash and r["certThumbprint"]=="b"*40 and r["acceptanceDate"]==day
    prepared=True;data={"status":"pinned_for_manual_review","buyerHash":"e"*64,"buyerIssueDate":day,"buyerExpiresAt":prepared_expiry,"localReviewAttested":True,"sendEnabled":False,"expectedBuyerInnHash":"f"*64}
   else:raise AssertionError("no sign/dispatch/readiness/payload in preparation fixture: "+str(a))
  elif url.path.endswith(("/edo-ozon-unmarked-return-batch","/edo-ozon-garment-documentary-batch")):
   kind="return_documentary" if url.path.endswith("/edo-ozon-garment-documentary-batch") else "return_unmarked";group=next(q for q in g if q["kind"]==kind);st=state.get(kind)
   today=datetime.now(timezone(timedelta(hours=3)));expiry=int(today.replace(hour=23,minute=59,second=59,microsecond=0).timestamp()*1000);owner_hash=hashlib.sha256(representative.encode()).hexdigest()
   scope={"version":"current-return-group-v1","readOnly":True,"kind":kind,"batchId":group["batchId"],"size":group["size"],"prepareEnabled":False,"profileProvisionEnabled":False,"profileEnableEnabled":False,"sendEnabled":True}
   if child_fixture:scope["recoveryEnabled"]=False
   def title_proof(k):
    pin=next(x for x in group["authorizedTitles"] if x["documentKey"]==k)
    return {"version":"current-title-v1","documentKey":k,"sourceHash":hashlib.sha256(("seller"+k).encode()).hexdigest(),"sellerSignatureHash":sig_hash,"buyerHash":pin["buyerHash"],"buyerIssueDate":today.date().isoformat(),"buyerExpiresAt":expiry,"checkedAt":int(time.time()*1000),"structuredOwnerFioVerified":True,"sourceReferencePinned":True,"xsdVerified":True,"sourceBuyerNameMismatchRequired":False,"sourceBuyerNameMismatchAcknowledged":False,"documentaryCaveatAcknowledged":kind=="return_documentary","noMarkingMovementClaim":True,"eventAbsent":True,"remoteStatus":3,"remoteTitleUnsigned":True,"unsignedBuyerTitleCount":0,"eventsStable":True,"readyForOwnerSignature":True,"sendEnabled":True,"expectedBuyerInnHash":owner_hash}
   assert b["batchId"]==group["batchId"] and set(b["documentKeys"])==set(group["documentKeys"])
   if a=="packet_status":data={**scope,"packetKnown":bool(st),"repeatAllowed":False,"packet":None if not st else {"packetId":st["packetId"],"state":"completed" if st["nextOrdinal"]==group["size"]+1 else "running","count":group["size"],"nextOrdinal":st["nextOrdinal"],"expiresAt":expiry,"members":[{**m,"state":"confirmed" if m["ordinal"]<st["nextOrdinal"] else "pending","eventKnown":m["ordinal"]<st["nextOrdinal"],"providerStatus":4 if m["ordinal"]<st["nextOrdinal"] else None} for m in st["members"]]}}
   if a=="packet_status":
    if child_fixture:data["packet"].update(parentPacketId=parent_id,recoveryChild=True,state="open" if st["nextOrdinal"]==1 else "completed" if st["nextOrdinal"]==9 else "running")
   elif a=="readiness_group":data={**scope,"readyForOwnerSignature":True,"authorizedTitles":group["authorizedTitles"],"proofs":[title_proof(k) for k in group["documentKeys"]],"expectedBuyerInnHash":owner_hash}
   elif a=="open_packet":
    assert not child_fixture,"no new packet for recovery"
    assert b["confirmed"] is True and not st and b["authorizedTitles"]==group["authorizedTitles"]
    if kind=="return_documentary":assert state["return_unmarked"]["nextOrdinal"]==4
    st={"packetId":group["batchId"],"nextOrdinal":1,"members":[{**m,"ordinal":i+1} for i,m in enumerate(group["authorizedTitles"])]};state[kind]=st;data={"packetId":st["packetId"],"count":group["size"],"groupSize":group["size"],"status":"open","members":st["members"]}
   elif a in ("buyer_payload","dispatch"):
    assert st and b["packetId"]==st["packetId"] and b["ordinal"]==st["nextOrdinal"] and b["confirmed"] is True
    m=st["members"][b["ordinal"]-1];k=m["documentKey"];p=title_proof(k);assert b["documentKey"]==k and b["buyerHash"]==m["buyerHash"] and b["sellerHash"]==p["sourceHash"]
    if a=="buyer_payload":data={"status":"pinned_for_manual_review","packetId":st["packetId"],"ordinal":m["ordinal"],"documentKey":k,"xmlBase64":base64.b64encode(xml_by_key[k]).decode(),"buyerHash":m["buyerHash"],"sellerHash":p["sourceHash"],"confirmMode":"operator_mchd_valid_at_signing","expiresAt":expiry,"expectedBuyerInnHash":owner_hash,"titleProof":p,"sendEnabled":True,"serverSellerSignatureVerified":False}
    else:
     assert b["buyerLocalVerificationAttested"] is True and b["signature"]==base64.b64encode(b"fixture-signed").decode() and b["confirmMode"]=="operator_mchd_valid_at_signing"
     if width==390 and (child_fixture or kind=="return_unmarked") and m["ordinal"]==2:data={"status":"uncertain","providerConfirmed":False,"packetStopped":True,"repeatAllowed":False}
     else:
      st["nextOrdinal"]+=1;data={"status":"provider_confirmed","providerConfirmed":True,"packetStopped":False,"repeatAllowed":False}
   else:raise AssertionError("Forbidden group action "+a)
  elif url.path.endswith("/edo-audit-review-feed"):
   assert a=="audit_feed";data=feed
  elif url.path.endswith("/edo-crpt-november-review"):
   assert a=="triage";data={"readOnly":True,"complete":True,"documents":[]}
  elif url.path.endswith(("/edo-legacy-services-source-review","/edo-reconciliation-acts-source-review","/edo-returns-source-review")):
   r=next(x for x in feed["rows"] if x["documentKey"]==b["documentKey"]);kind=r["sourceKind"]
   assert a=={"service":"review_legacy_service","act":"review_act","return":"review_return"}[kind]
   assert b["actKey" if kind=="act" else "documentNumber"]==r["sourceSelector"]
   content=b"synthetic content";sig=b"synthetic signature"
   data={"readOnly":True,"localOnly":True,"exactSource":True,"receiptsUnchanged":True,"legalReady":False,"sendEnabled":False,"documentKey":r["documentKey"],"sellerSignatureHash":hashlib.sha256(sig).hexdigest(),"sellerFilename":"fixture.pdf" if kind=="act" else "fixture.xml","contentBase64":base64.b64encode(content).decode(),"signatureBase64":base64.b64encode(sig).decode()}
   if kind=="act":data.update(actKey=r["sourceSelector"],sellerPdfHash=hashlib.sha256(content).hexdigest())
   else:data.update(number=r["number"],date=r["date"],facts={"totalMinor":r["totalMinor"]},sellerXmlHash=hashlib.sha256(content).hexdigest())
  elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
  elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
  else:data=[]
  return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))
 ctx=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 ctx.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','chestny-znak');")
 ctx.add_init_script("""(()=>{const cert={Thumbprint:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',SubjectName:'CN=Fixture, INN=123456789012',IssuerName:'CN=Fixture',ValidFromDate:'2020-01-01',ValidToDate:'2099-01-01',HasPrivateKey:async()=>true,IsValid:async()=>({Result:true})};const certificates={Count:1,Item:async()=>cert};certificates.Find=async()=>certificates;const sdk={CADESCOM_CADES_BES:1,CADESCOM_BASE64_TO_BINARY:1,CreateObjectAsync:async name=>name==='CAdESCOM.Store'?{Open:async()=>{},Close:async()=>{},Certificates:certificates}:name==='CAdESCOM.CPSigner'?{propset_Certificate:async()=>{},propset_CheckCertificate:async()=>{},propset_Options:async()=>{}}:{propset_ContentEncoding:async()=>{},propset_Content:async()=>{},VerifyCades:async()=>{},SignCades:async()=>btoa('fixture-signed'),Signers:{Count:1,Item:async()=>({Certificate:cert,SignatureStatus:{IsValid:true}})}}};Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}})})();""")

 ctx.route("**/*",mock);page=ctx.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
 page.goto(base+"/erp/");page.get_by_role("navigation",name="Честный ЗНАК").get_by_role("button",name="ЭДО Лайт").click(timeout=25000)
 panel=page.get_by_role("region",name="Пакет старых входящих");panel.wait_for(timeout=25000)
 assert page.get_by_role("button",name="Подписать готовые (0)").is_disabled()
 page.get_by_role("button",name="Открыть меню").click();page.get_by_role("button",name="Дашборд 📊").click()
 dashboard=page.get_by_role("region",name="На подпись")
 start=dashboard.get_by_role("button",name="Подписать 8 восстановленных УПД" if child_fixture else "Подписать 11 проверенных возвратных УПД")
 start.click()
 modal=page.get_by_role("dialog",name=f"Подпись {count} текущих УПД возвратов");modal.wait_for(timeout=25000)
 assert not any(a in ("open_packet","buyer_payload","dispatch") for _,a,_ in calls)
 modal.get_by_role("button",name=f"Проверить {count} текущих титулов и УКЭП").click()
 sign=modal.get_by_role("button",name=f"Подписать и отправить {count} УПД",exact=True);sign.wait_for(timeout=30000)
 assert sign.is_enabled() and not any(a in ("open_packet","buyer_payload","dispatch") for _,a,_ in calls)
 page.once("dialog",lambda d:d.dismiss());sign.click();assert not any(a=="open_packet" for _,a,_ in calls)
 page.once("dialog",lambda d:d.accept());sign.click()
 if width==390:
  modal.get_by_text("Оператор не подтвердил документ.",exact=False).wait_for(timeout=35000)
  assert modal.get_by_text(f"Подтверждено оператором: 1 из {count}",exact=True).count()==1
  assert len([a for _,a,_ in calls if a=="dispatch"])==2 and (child_fixture or not state.get("return_documentary"))
 else:
  modal.get_by_text(f"Все {count} документов подписаны и подтверждены оператором.",exact=False).wait_for(timeout=50000)
  assert len([a for _,a,_ in calls if a=="dispatch"])==count
 assert not any(a in (("open_packet","recover_incident","provision_group","enable_group","renew_group","prepare_group") if child_fixture else ("provision_group","enable_group","renew_group","prepare_group")) for _,a,_ in calls)
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 assert not errors,errors
 ctx.close();print(f"PASS {width}px: explicit owner consent; exact synthetic {count} signatures; no prep or repeat")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/tmp/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
