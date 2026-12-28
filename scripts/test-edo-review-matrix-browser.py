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
sample_fixture=os.environ.get("ERP_AGGREGATION_SAMPLE_FIXTURE")=="1"
adult_fixture=os.environ.get("ERP_ADULT_WITHDRAWAL_FIXTURE")=="1" or sample_fixture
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
recovery_fixture=os.environ.get("ERP_RECOVERY_FIXTURE")=="1"
incident_fixture=os.environ.get("ERP_INCIDENT_FIXTURE")=="1" or recovery_fixture
if incident_fixture:
 for d in docs[10:13]:d.update(status=4,needsOurSignature=False)
 feed["rows"]=[r for r in feed["rows"] if r["documentKey"] not in {d["documentKey"] for d in docs[10:13]}]
 g=[x for x in g if x["kind"]=="return_documentary"];group=g[0];incident_key=group["documentKeys"][0]
 group.update(profileProvisionEnabled=False,profileEnableEnabled=False,incidentInspectionAvailable=True,incidentDocumentKey=incident_key,allExpiredUnsent=False)
 if recovery_fixture:group.update(incidentRecoveryAvailable=True,recoveryScope="documentary_pre_network_abort",authorizedRecoveryTitles=[{"documentKey":k,"buyerHash":f"{i+100:064x}"} for i,k in enumerate(group["documentKeys"])])
 feed["returnTitleWorkflows"]=g;report["needsOurSignature"]=17
 next(r for r in feed["rows"] if r["documentKey"]==incident_key)["journalProjection"]={"readOnly":True,"state":"uncertain","eventKnown":False,"providerStatus":None,"renewalAvailable":False}

def run(browser,width):
 calls=[]
 renewed=False
 prepared=False
 recovered=False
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
  nonlocal renewed,prepared,recovered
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
    assert d["documentKey"]==docs[2]["documentKey"],"automatic preflight must target only unprofiled supported new document"
    data={"readOnly":True,"metadata":d,"content":{"reviewOnly":True,"identityVerified":True,"numberCheck":"exact","number":d["number"],"date":d["date"],"function":"СЧФДОП","goodsCount":1,"goods":[{}],"markingAggregate":{"kiz":0,"package":0,"transport":0,"volumetric":0,"gtin":1,"media":0,"stateSystems":0,"accountingUnits":0}},"diagnostic":{"functionMatch":True,"dateMatch":True}}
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
   assert a in (("packet_status","recover_incident") if recovery_fixture else ("packet_status","inspect_incident") if incident_fixture else ("inspect_group",)),b
   kind="return_documentary" if url.path.endswith("/edo-ozon-garment-documentary-batch") else "return_unmarked";group=next(q for q in g if q["kind"]==kind)
   assert b["batchId"]==group["batchId"] and set(b["documentKeys"])==set(group["documentKeys"])
   data={"version":"current-return-group-v1","readOnly":True,"kind":kind,"batchId":group["batchId"],"count":group["size"],"checkedAt":int(time.time()*1000),"sourceVerified":True,"journalGroupMatchedToOperator":True,"allExpiredUnsent":True,"readyForOwnerSignature":False,"prepareEnabled":False,"sendEnabled":False,"rows":[{"documentKey":k,"sourceVerified":True,"eventAbsent":True,"expiredUnsent":True,"journalGroupMatchedToOperator":True,"sourceNameAckRequired":False} for k in group["documentKeys"]]}
   if incident_fixture:
    if a=="packet_status":data={"version":"current-return-group-v1","readOnly":True,"kind":kind,"batchId":group["batchId"],"size":8,"prepareEnabled":False,"profileProvisionEnabled":False,"profileEnableEnabled":False,"sendEnabled":False,"repeatAllowed":False,"packetKnown":True,"packet":{"packetId":"cccccccc-cccc-cccc-cccc-cccccccccccc","state":"stopped","count":8,"nextOrdinal":1,"members":[{"ordinal":i+1,"documentKey":k,"buyerHash":f"{i+100:064x}","state":"pending" if i else "uncertain","eventKnown":False,"providerStatus":None} for i,k in enumerate(group["documentKeys"])]}}
    if recovery_fixture:
     if a=="packet_status":
      data["recoveryEnabled"]=True;data["packet"].update(parentPacketId=None,recoveryChild=False)
      if recovered:data["packet"].update(packetId="dddddddd-dddd-dddd-dddd-dddddddddddd",parentPacketId="cccccccc-cccc-cccc-cccc-cccccccccccc",recoveryChild=True,state="open",expiresAt=int(time.time()*1000)+600000,members=[{**m,"state":"pending"} for m in data["packet"]["members"]])
     else:
      assert a=="recover_incident" and b["confirmed"] is True and b["authorizedTitles"]==group["authorizedRecoveryTitles"] and not recovered
      if width==390:data={"error":"synthetic fail"}
      else:recovered=True;data={"status":"local_recovery_child_opened","count":8,"packetId":"dddddddd-dddd-dddd-dddd-dddddddddddd","sourceProofConfirmed":True,"providerAction":False,"signed":False,"repeatAllowed":False}
    elif a=="inspect_incident":
     assert b["documentKey"]==incident_key
     data={"version":"return-incident-v1","readOnly":True,"documentKey":incident_key,"providerStatus":3,"titleSigned":False,"sourceMatched":True,"receiptUnchanged":True,"noBuyerOrUnknownEvents":True,"storedBuyerHashMatched":True,"eventKnown":False,"localPreNetworkReject":True,"attemptedCount":1,"pendingCount":7,"attemptDurationMs":47,"repeatAllowed":False,"recoveryEnabled":False,"checkedAt":int(time.time()*1000)}
     if width==390:data["eventKnown"]=True
   elif width==390 and kind=="return_documentary":data["rows"]=data["rows"][:-1]
  elif url.path.endswith("/chz-bini-black58-cohort"):
   adult_actions=("withdrawal_black54_cohort_readonly","withdrawal_black56_cohort_readonly")
   sample_actions=tuple(f"withdrawal_aggregation{n}_readonly" for n in (54,56,58))
   assert set(b)=={"action"} and a in ("capability","withdrawal_economic_summary","withdrawal_mods_readonly","withdrawal_cohort_readonly")+(adult_actions+("withdrawal_adult_economic_review",) if adult_fixture else ())+(sample_actions if sample_fixture else ()),b
   checked=datetime.now(timezone.utc).isoformat();scope={"readOnly":True,"legalReady":False,"sendEnabled":False,"checkedAt":checked}
   if a=="capability":
    data={"readOnly":True,"withdrawalReviewReadOnly":True,"enabled":True,"article":"bini-black-58"}
    if adult_fixture:data.update(articles=[f"bini-black-{size}" for size in (54,56,58)],adultWithdrawalActions=list(adult_actions),adultEconomicReview=(width!=320))
    if sample_fixture:data["adultAggregationSampleActions"]=list(sample_actions)
   elif a=="withdrawal_economic_summary":data={**scope,"version":"withdrawal-economic-summary-v1","economicQuantity":2,"groupCount":1,"economicTotalMinor":301,"pendingQuantity":1,"provisionalTotalMinor":200,"wholeEconomicQuantityProvisional":3,"wholeEconomicTotalMinorProvisional":501,"documentedByDate":[{"date":"2026-08-02","count":2}],"provisionalByDate":[{"date":"2026-12-10","count":1,"provisional":True}],"manifestSha256":"a"*64,"officialClosingXlsxChecked":True,"digitalSignatureIndependentlyVerified":False,"ownerWholeCohortSoldAttested":True,"individualSaleMappingKnown":False,"oneReturnInTransit":True}
   elif a=="withdrawal_mods_readonly":data={**scope,"version":"withdrawal-mods-readonly-v1","ownSenderOnly":True,"productGroup":"lp","complete":width!=390,"count":1,"mods":[{"fiasId":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","address":"Fixture register"}],"shipmentModVerified":False,"selectedFiasId":None}
   elif a=="withdrawal_adult_economic_review":
    sizes=[]
    for size,gtin,expected in ((54,"04621208023026",778),(56,"04621208023002",767),(58,"04621208023033",827)):
     grp=lambda date:{"quantity":1,"groupCount":1,"totalMinor":123,"groups":[{"date":date,"reportDate":"2026-10-31","quantity":1,"totalMinor":123}]}
     sizes.append({"article":f"bini-black-{size}","gtin":gtin,"expectedHistorical":expected,"main":grp("2026-10-02"),"conditional":grp("2026-08-02"),"exceptions":[{"category":"foreign","quantity":1,"totalMinor":None}]})
    data={"version":"withdrawal-adult-economic-review-v1","readOnly":True,"legalReady":False,"sendEnabled":False,"individualSaleMappingKnown":False,"shipmentModVerified":False,"exceptionsNonAdditive":True,"manifestSha256":"c"*64,"sizes":sizes}
   elif a in sample_actions:
    size=int(a.removeprefix("withdrawal_aggregation").removesuffix("_readonly"));gtin,expected={54:("04621208023026",2),56:("04621208023002",5),58:("04621208023033",2)}[size]
    buckets=[{"date":"2026-08-28","count":2}] if size!=56 else [{"date":"2026-06-23","count":1},{"date":"2026-08-12","count":2},{"date":"2026-08-28","count":2}]
    empty=size==54
    data={**scope,"version":"withdrawal-aggregation-sample-v1","article":f"bini-black-{size}","gtin":gtin,"expectedSamples":expected,"confirmedSamples":expected,"historyResponses":expected,"codesWithHistory":0 if empty else 1,"complete":True,"sourceDateBuckets":buckets,"events":[] if empty else [{"operationType":"AGGREGATION","dateBucket":"2026-09-01","count":1}],"distinctParents":0 if empty else 1,"parentDigest":None if empty else "d"*64,"hasHistoricalAggregation":not empty,"sampleOnly":True}
    if width==390 and size==56:data["events"][0]["parent"]="RAW-REJECTED"
   else:
    size=54 if a==adult_actions[0] else 56 if a==adult_actions[1] else 58
    gtin,expected={54:("04621208023026",778),56:("04621208023002",767),58:("04621208023033",827)}[size]
    data={**scope,"version":"withdrawal-cohort-readonly-v1","article":f"bini-black-{size}","gtin":gtin,"complete":True,"expectedHistorical":expected,"confirmedHistorical":expected,"searchComplete":True,"exactComplete":True,"cohortDigest":"f"*64,"ownIntroducedExact":True,"preOctExactNoLocalOverlap":True,"noSpecialState":True,"eligibilityByDay":[{"date":"2026-07-01","count":expected}],"noIndividualSaleMapping":True}
    if width==390 and size==58:data.update(complete=False,confirmedHistorical=expected-1,cohortDigest=None,eligibilityByDay=None,ownIntroducedExact=False,preOctExactNoLocalOverlap=False,noSpecialState=False)
    if adult_fixture and width==390 and size==56:data["gtin"]="01234567890123"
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
 ctx.add_init_script("""(()=>{const cert={Thumbprint:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',SubjectName:'CN=Fixture, INN=123456789012',IsValid:async()=>({Result:true})};const sdk={CADESCOM_CADES_BES:1,CADESCOM_BASE64_TO_BINARY:1,CreateObjectAsync:async name=>{if(name!=='CAdESCOM.CadesSignedData')throw Error('No signing permitted');return {propset_ContentEncoding:async()=>{},propset_Content:async()=>{},VerifyCades:async()=>{},Signers:{Count:1,Item:async()=>({Certificate:cert,SignatureStatus:{IsValid:true}})}}}};Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}})})();""")
 ctx.route("**/*",mock);page=ctx.new_page();errors=[];page.on("pageerror",lambda err:errors.append(str(err)))
 page.goto(base+"/erp/");page.get_by_role("navigation",name="Честный ЗНАК").get_by_role("button",name="ЭДО Лайт").click(timeout=25000)
 if incident_fixture:
  page.get_by_role("button",name="Открыть меню").click();page.get_by_role("button",name="Дашборд 📊").click()
  dashboard=page.get_by_role("region",name="На подпись");dashboard.get_by_text("Входящие ЭДО: 17",exact=True).wait_for(timeout=25000)
  block=dashboard.get_by_role("region",name="Остановленный пакет возвратов")
  assert not any(a in ("packet_status","inspect_incident") for _,a,_ in calls)
  if recovery_fixture:
   dashboard.get_by_role("button",name="Восстановить пакет 8 возвратов").click()
   modal=page.get_by_role("dialog",name="Восстановление пакета 8 возвратов");modal.wait_for(timeout=25000)
   action=modal.get_by_role("button",name="Восстановить технический пакет")
   page.once("dialog",lambda d:d.dismiss());action.click();assert not any(a in ("packet_status","recover_incident") for _,a,_ in calls)
   page.once("dialog",lambda d:d.accept());action.click()
   if width==390:modal.get_by_text("Результат восстановления не подтверждён.",exact=False).wait_for(timeout=20000)
   else:modal.get_by_text("Технический пакет восстановлен: 8 титулов, 0 подписей и отправлений.",exact=True).wait_for(timeout=20000)
   assert [a for _,a,_ in calls if a in ("packet_status","recover_incident")]==(["packet_status","recover_incident"] if width==390 else ["packet_status","recover_incident","packet_status"])
   assert modal.get_by_role("button",name="Восстановить технический пакет").count()==0
   assert not any(a in ("prepare","dispatch","buyer_payload","readiness_group","open_packet","renew_group","inspect_group") for _,a,_ in calls)
   assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
   assert not errors,errors
   ctx.close();print(f"PASS {width}px: explicit technical-only child recovery, no sign or repeat");return
  dashboard.get_by_role("button",name="Проверить остановленный документ").click()
  if width==390:dashboard.get_by_text("Статус у оператора не подтверждён.",exact=False).wait_for(timeout=20000)
  else:dashboard.get_by_text("Ошибка до обращения к оператору",exact=False).wait_for(timeout=20000)
  assert [a for _,a,_ in calls if a in ("packet_status","inspect_incident")]==["packet_status","inspect_incident"]
  assert not any(a in ("prepare","dispatch","buyer_payload","readiness_group","open_packet","renew_group","inspect_group") for _,a,_ in calls)
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  assert not errors,errors
  ctx.close();print(f"PASS {width}px: stopped 1+7, explicit read-only diagnostic, no signing or retry");return
 panel=page.get_by_role("region",name="Пакет старых входящих");panel.wait_for(timeout=25000)
 panel.get_by_text("Пакет старых входящих · 19",exact=True).wait_for()
 assert panel.locator(".edo-package__row").count()==19
 assert panel.locator(".edo-package__row[data-tone=ok]").count()==0
 assert panel.get_by_text("Статус не определён · нужна сверка",exact=True).count()==1
 for n in (3,8):assert panel.get_by_role("button",name=f"Подготовить группу ({n}) · пока недоступно").is_disabled()
 assert page.get_by_role("button",name="Подписать готовые (0)").is_disabled()
 assert panel.get_by_text("Всего ожидают в архиве: 20.",exact=True).count()==1
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 assert not any(a in ("renew_expired","prepare","dispatch","buyer_payload","readiness") for _,a,_ in calls)
 page.get_by_role("button",name="Открыть меню").click()
 page.get_by_role("button",name="Дашборд 📊").click()
 dashboard=page.get_by_role("region",name="На подпись")
 dashboard.get_by_text("Входящие ЭДО: 20",exact=True).wait_for(timeout=25000)
 summary=dashboard.get_by_text("Сводка проверки документов (20)",exact=True)
 summary.click();dashboard.get_by_text("Реквизиты оригинала совпали; УКЭП продавца и основание ещё не проверены",exact=False).wait_for(timeout=15000)
 assert len([a for _,a,_ in calls if a=="detail"])==1
 assert not any(a in ("withdrawal_mods_readonly","withdrawal_cohort_readonly") for _,a,_ in calls)
 historical=dashboard.get_by_role("region",name="Исторический вывод из оборота")
 historical.get_by_text("Сверено по первичным отчётам: 2 шт.",exact=False).wait_for(timeout=15000)
 historical.get_by_role("button",name="Проверить исторические КИЗ и МОД",exact=True).click()
 if width==390:historical.get_by_text("Ответ МОД не прошёл проверку.",exact=False).wait_for(timeout=15000)
 else:historical.get_by_text("Зарегистрированные МОД: 1",exact=True).wait_for(timeout=15000)
 historical.get_by_text("Частичная историческая выборка" if width==390 else "Точная историческая выборка подтверждена",exact=False).wait_for(timeout=15000)
 assert [a for _,a,_ in calls if a in ("withdrawal_mods_readonly","withdrawal_cohort_readonly")]==["withdrawal_mods_readonly","withdrawal_cohort_readonly"]
 assert historical.get_by_text("Черновики юридических документов не созданы.",exact=False).count()==1
 if adult_fixture:
  r54=historical.get_by_role("region",name="Исторический вывод · размер 54")
  r56=historical.get_by_role("region",name="Исторический вывод · размер 56")
  r58=historical.get_by_role("region",name="Исторический вывод · размер 58")
  assert not any(a in ("withdrawal_black54_cohort_readonly","withdrawal_black56_cohort_readonly") for _,a,_ in calls)
  if width==320:
   historical.get_by_text("Общая экономическая сводка по трём размерам пока недоступна.",exact=False).wait_for()
   assert not any(a=="withdrawal_adult_economic_review" for _,a,_ in calls)
  else:
   for r in (r54,r56,r58):
    r.get_by_text("Основной массив: 1 шт.",exact=False).wait_for()
    r.get_by_text("Отдельно: ожидают подтверждения хронологии: 1 шт.",exact=False).wait_for()
    r.get_by_text("Отдельные исключения и движения",exact=True).click()
    r.get_by_text("Отгрузки или доставка через иностранный склад/кластер: 1 шт.",exact=True).wait_for()
  r54.get_by_role("button",name="Проверить исторические КИЗ 54 по датам",exact=True).click()
  r54.get_by_text("Точная историческая выборка подтверждена: 778 из 778",exact=True).wait_for(timeout=15000)
  r54.get_by_text("Даты доступности кодов и контрольный отпечаток",exact=True).click()
  r54.get_by_text("2026-07-01: 778 шт.",exact=True).wait_for()
  r56.get_by_role("button",name="Проверить исторические КИЗ 56 по датам",exact=True).click()
  if width==390:r56.get_by_text("Ответ по КИЗ не прошёл проверку.",exact=False).wait_for(timeout=15000)
  else:r56.get_by_text("Точная историческая выборка подтверждена: 767 из 767",exact=True).wait_for(timeout=15000)
  assert r54.get_by_text("Точная историческая выборка подтверждена: 778 из 778",exact=True).count()==1
  assert r58.get_by_text("Частичная историческая выборка" if width==390 else "Точная историческая выборка подтверждена",exact=False).count()==1
  assert [a for _,a,_ in calls if a in ("withdrawal_black54_cohort_readonly","withdrawal_black56_cohort_readonly")]==["withdrawal_black54_cohort_readonly","withdrawal_black56_cohort_readonly"]
  assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  assert historical.get_by_role("button",name="Подписать",exact=True).count()==0
  if sample_fixture:
   assert not any(a and a.startswith("withdrawal_aggregation") for _,a,_ in calls)
   for r,size,count in ((r54,54,2),(r56,56,5),(r58,58,2)):
    r.get_by_role("button",name=f"Проверить историю упаковки {size} (выборка)",exact=True).click()
    if width==390 and size==56:r.get_by_text("Ответ истории упаковки не прошёл проверку.",exact=False).wait_for(timeout=15000)
    else:
     r.get_by_text(f"История упаковки: проверено {count} КИЗ; события у {0 if size==54 else 1}",exact=True).wait_for(timeout=15000)
     r.get_by_text("Результат нельзя переносить на всю партию.",exact=False).wait_for()
     r.get_by_text("Даты и виды событий выборки",exact=True).click()
     if size!=54:r.get_by_text("Агрегирование упаковки · 2026-09-01 · 1 событий",exact=True).wait_for()
   assert r54.get_by_text("Родительские упаковки в выборке не подтверждены.",exact=False).count()==1
   assert r58.get_by_text("В выборке найдены родительские упаковки: 1.",exact=False).count()==1
   assert [a for _,a,_ in calls if a and a.startswith("withdrawal_aggregation")]==[f"withdrawal_aggregation{n}_readonly" for n in (54,56,58)]
   assert historical.get_by_text("RAW-REJECTED",exact=False).count()==0
   assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
  else:assert historical.get_by_text("Проверить историю упаковки",exact=False).count()==0
  assert not errors,errors
  ctx.close();print(f"PASS {width}px: adult owner scope, sequential independent date proof, protected economics or graceful fallback, no legal actions");return
 assert dashboard.get_by_text("Тип документа оператором не подтверждён",exact=True).count()==0
 assert dashboard.get_by_text("Акт PDF: подписание отдельно, подтверждённого общего маршрута пока нет",exact=True).count()==7
 assert any("не проверены" in t for t in dashboard.locator("details").all_inner_texts())
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 summary.click()
 for n in (3,8):assert dashboard.get_by_role("button",name=f"Подготовить группу ({n}) · пока недоступно").is_disabled()
 assert not any(a=="inspect_group" for _,a,_ in calls), "inspection must be explicit"
 dashboard.get_by_role("button",name="Проверить 11 возвратов").click()
 dashboard.get_by_text("Проверено 3 из 3",exact=False).wait_for(timeout=20000)
 if width==390:dashboard.get_by_text("Доказательство для всей группы не подтверждено.",exact=False).wait_for(timeout=20000)
 else:dashboard.get_by_text("Проверено 8 из 8",exact=False).wait_for(timeout=20000)
 assert len([a for _,a,_ in calls if a=="inspect_group"])==2
 for n in (3,8):assert dashboard.get_by_role("button",name=f"Подготовить группу ({n}) · пока недоступно").is_disabled()
 acts=dashboard.get_by_text("Акты PDF: 7 · сверено 4",exact=True)
 assert acts.count()==1
 acts.click()
 dashboard.get_by_text("Сверено по учёту · 4",exact=True).wait_for()
 dashboard.get_by_text("Требуется уточнение · 3",exact=True).wait_for()
 assert dashboard.get_by_role("link",name="Открыть официальный кабинет →").get_attribute("href")=="https://markirovka.crpt.ru/login-kep"
 assert dashboard.get_by_role("button",name="Обновить статусы после подписи в кабинете").count()==1
 acts.click()
 assert dashboard.get_by_text("Вне проверенного пакета: 1 · нужна сверка источника",exact=True).count()==1
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 assert not any(a in ("renew_expired","prepare","dispatch","buyer_payload","readiness") for _,a,_ in calls)
 assert not errors,errors
 ctx.close();print(f"PASS {width}px: 20 pending, exact19+1 unmapped, groups3/8 disabled, uncertain distinct, zero legal actions")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/tmp/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
