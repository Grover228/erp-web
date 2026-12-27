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
# Synthetic-only v7 individual signature path. No actual endpoint/auth/certificate/dispatch.
key=rows[0]["documentKey"];seller=b"<fixture-seller/>";seller_cms=b"synthetic-seller-signature";buyer=b"<fixture-buyer/>"
sha=lambda b:hashlib.sha256(b).hexdigest()
sh=sha(seller);ss=sha(seller_cms);bh=sha(buyer);inn=sha(b"123456789012");thumb="b"*40
rows[0]["historicalManualProfile"].update(prepareEnabled=False,sendEnabled=True,signatureScope="individual",signatureDocumentKey=key,authorizedBuyerHash=bh)
day=datetime.now(timezone(timedelta(hours=3))).date().isoformat();expiry=int(time.time()*1000)+1800000
source={"documentKey":key,"number":rows[0]["number"],"contentBase64":base64.b64encode(seller).decode(),"signatureBase64":base64.b64encode(seller_cms).decode(),"expectedXmlHash":sh,"expectedSignatureHash":ss,"sellerFilename":"ON_NSCHFDOPPR_fixture.xml","localOnly":True,"serverSellerSignatureVerified":False,"localVerificationAvailable":True,"authorityMode":"operator_mchd_valid_at_signing","expectedRepresentativeInnHash":inn,"expectedCertificateThumbprint":thumb,"operatorPdfHash":"c"*64,"operatorAttestedValidAtSignature":True,"independentRegistryVerified":False,"sourceDateMismatchAcknowledgmentRequired":False,"sourceBuyerNameMismatchAcknowledgmentRequired":True}
scope={"signatureScope":"individual","signatureDocumentKey":key,"authorizedBuyerHash":bh}
def status_reply():return {"titleWorkflowVersion":"current-title-v1","workflowDocumentKey":key,"readinessReadOnly":True,"status":"pinned_for_manual_review","prepareEnabled":False,"sendEnabled":True,"sourceHash":sh,"buyerHash":bh,"buyerIssueDate":day,"buyerExpiresAt":expiry,"localReviewAttested":True,"expectedBuyerInnHash":inn,"eventKnown":False,"providerStatus":None,"renewalAvailable":False,**scope}
def proof():return {"version":"current-title-v1","documentKey":key,"sourceHash":sh,"sellerSignatureHash":ss,"buyerHash":bh,"buyerIssueDate":day,"buyerExpiresAt":expiry,"checkedAt":int(time.time()*1000),"structuredOwnerFioVerified":True,"xsdVerified":True,"sourceBuyerNameMismatchRequired":True,"sourceBuyerNameMismatchAcknowledged":True,"sourceReferencePinned":True,"eventAbsent":True,"remoteStatus":3,"remoteTitleUnsigned":True,"unsignedBuyerTitleCount":0,"eventsStable":True,"readyForOwnerSignature":True,"sendEnabled":True,"expectedBuyerInnHash":inn}
def run(browser,width,mode):
 calls=[];sent=False
 def mock(route):
  nonlocal sent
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
  elif url.path.endswith("/edo-lite-upd"):data={"authorized":True,"expiresAt":"2099-01-01T00:00:00Z"} if a=="auth_status" else {"documents":[],"authEnabled":False,"draftEnabled":False,"sendEnabled":False,"autoPrepareEnabled":False}
  elif url.path.endswith("/edo-lite-archive"):
   assert a in ("metadata","detail")
   if a=="metadata":data=report
   else:
    d=next(x for x in docs if x["documentKey"]==b["documentKey"]);data={"readOnly":True,"metadata":d,"content":None,"reason":"Фиктивный исходник"}
  elif url.path.endswith("/edo-audit-review-feed"):data=feed
  elif url.path.endswith("/edo-crpt-november-review"):data={"readOnly":True,"complete":True,"documents":[]}
  elif url.path.endswith("/edo-verified-historical-1"):
   assert b.get("documentKey")==key
   if a=="status":data=status_reply()
   elif a=="source":data=source
   elif a=="readiness":data={**status_reply(),"titleProof":proof()}
   elif a=="buyer_payload":
    assert b.get("confirmed") is True
    data={"status":"pinned_for_manual_review","buyerHash":bh,"sellerHash":sh,"xmlBase64":base64.b64encode(buyer).decode(),"confirmMode":"operator_mchd_valid_at_signing","expiresAt":expiry,"expectedBuyerInnHash":inn,"sendEnabled":True,"serverSellerSignatureVerified":False,"titleProof":proof(),**scope}
    if mode=="bad":data["authorizedBuyerHash"]="f"*64
   elif a=="dispatch":
    assert mode=="ok" and b.get("confirmed") is True and b["sellerHash"]==sh and b["buyerHash"]==bh and b["buyerLocalVerificationAttested"] is True and not sent
    sent=True;data={"status":"provider_confirmed","providerConfirmed":True,"serverSellerSignatureVerified":False}
   else:raise AssertionError("unexpected write/route: "+str(a))
  elif url.path.endswith("/edo-verified-historical-2"):raise AssertionError("wrong individual route")
  elif url.path.endswith("/chz-intro-queue"):data={"queued":0,"awaitingSignature":0,"documents":[],"writeEnabled":False,"submitEnabled":False}
  elif url.path.endswith("/website-orders-readonly"):data={"ok":True,"orders":[]}
  else:data=[]
  return route.fulfill(status=200,headers=headers,content_type="application/json",body=json.dumps(data))
 ctx=browser.new_context(viewport={"width":width,"height":844},device_scale_factor=1,is_mobile=width<500,has_touch=width<500,service_workers="block")
 ctx.add_init_script("localStorage.setItem('sb-jjwmaibsqdaofilxuvaw-auth-token',"+json.dumps(json.dumps(session))+");localStorage.setItem('erp:last-screen','chestny-znak');")
 # Inert fake CryptoPro SDK. Fake certificate and fake signatures only.
 ctx.add_init_script("""(()=>{const cert={Thumbprint:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',SubjectName:'CN=Fixture, INN=123456789012',IssuerName:'CN=Fixture',ValidFromDate:'2020-01-01',ValidToDate:'2099-01-01',HasPrivateKey:async()=>true,IsValid:async()=>({Result:true})};const certificates={Count:1,Item:async()=>cert};certificates.Find=async()=>certificates;const sdk={CADESCOM_CADES_BES:1,CADESCOM_BASE64_TO_BINARY:1,CreateObjectAsync:async name=>name==='CAdESCOM.Store'?{Open:async()=>{},Close:async()=>{},Certificates:certificates}:name==='CAdESCOM.CPSigner'?{propset_Certificate:async()=>{},propset_CheckCertificate:async()=>{},propset_Options:async()=>{}}:{propset_ContentEncoding:async()=>{},propset_Content:async()=>{},VerifyCades:async()=>{},SignCades:async()=>btoa('fixture-signed'),Signers:{Count:1,Item:async()=>({Certificate:cert,SignatureStatus:{IsValid:true}})}}};Object.defineProperty(window,'cadesplugin',{configurable:false,get:()=>sdk,set:()=>{}})})();""")
 ctx.route("**/*",mock);page=ctx.new_page();errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
 page.goto(base+"/erp/");page.get_by_role("navigation",name="Честный ЗНАК").get_by_role("button",name="ЭДО Лайт").click(timeout=25000)
 panel=page.get_by_role("region",name="Пакет старых входящих");panel.wait_for(timeout=25000)
 direct=panel.get_by_role("button",name="Открыть подпись",exact=True);direct.wait_for(timeout=25000);assert direct.count()==1
 assert panel.locator(".edo-package__row[data-tone=ok]").count()==0
 assert page.get_by_role("button",name="Подписать готовые (0)").is_disabled()
 assert not any("/edo-verified-historical-" in x[0] for x in calls)
 direct.click()
 dialog=page.locator("dialog[aria-labelledby=edo-document-modal-title]");check=dialog.get_by_role("button",name="Проверить актуальность титула")
 check.wait_for(timeout=25000);assert not dialog.get_by_role("button",name="Подписать и отправить Рутокеном").count()
 assert not dialog.get_by_role("button",name="Обновить титул").count() and not dialog.get_by_role("button",name="Подготовить титул").count()
 assert [x[1] for x in calls if "/edo-verified-historical-" in x[0]]==["status"]
 check.click()
 sign=dialog.get_by_role("button",name="Подписать и отправить Рутокеном",exact=True)
 if mode=="bad":
  dialog.get_by_text("Титул покупателя не подтверждён",exact=True).wait_for(timeout=25000)
  assert not sign.count() and not sent
 else:
  sign.wait_for(timeout=25000);assert sign.is_enabled()
  dialog.get_by_text("Текущий титул и подходящий сертификат подтверждены.",exact=False).wait_for()
  page.once("dialog",lambda d:d.dismiss());sign.click();page.wait_for_timeout(500);assert not sent
  page.once("dialog",lambda d:d.accept());sign.click()
  dialog.get_by_text("✓ Документ подписан; повторная отправка не нужна.",exact=True).wait_for(timeout=30000);assert sent
  assert sum(x[1]=="dispatch" for x in calls)==1 and sum(x[1]=="readiness" for x in calls)>=4
 assert not any(x[1] in ("renew_expired","begin_review","prepare") for x in calls)
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 assert not errors,errors
 ctx.close();print(f"PASS {width}px {mode}: exact individual proof, user-only final action, no preparation/batch/overflow")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/tmp/chromium"),args=["--no-sandbox"])
 for w in (320,390,1280):run(browser,w,"ok")
 run(browser,390,"bad");browser.close()
server.shutdown()
