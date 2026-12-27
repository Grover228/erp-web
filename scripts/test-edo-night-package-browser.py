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
def run(browser,width):
 calls=[]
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
 panel=page.get_by_role("region",name="Пакет старых входящих");panel.wait_for(timeout=25000)
 panel.get_by_text("Пакет старых входящих · 21",exact=True).wait_for()
 assert panel.locator(".edo-package__row").count()==21
 assert panel.locator(".edo-package__row[data-tone=ok]").count()==0, "economically matched acts or expired titles must not be green"
 assert panel.get_by_text("Подписание отдельно",exact=True).count()==7
 assert panel.get_by_text("Требуется проверка",exact=True).count()==(13 if renewal_fixture else 14)
 assert panel.get_by_text("Требуется обновить титул",exact=True).count()==0
 assert panel.get_by_text("Доступна подготовка титула",exact=True).count()==(1 if renewal_fixture else 0)
 assert page.get_by_role("button",name="Подписать готовые (0)").is_disabled()
 assert "20 из 21" in panel.inner_text()
 assert panel.get_by_text("3 УПД услуг",exact=True).count()==1
 assert panel.get_by_text("7 Акты сверки",exact=True).count()==1
 assert panel.get_by_text("11 Возвраты",exact=True).count()==1
 assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth+1")
 panel.get_by_role("button",name="Выбрать все для сверки (21)").click()
 assert panel.locator("input[type=checkbox]:checked").count()==21
 assert page.get_by_role("button",name="Подписать выбранные (0)").is_disabled()
 panel.get_by_role("button",name="Проверить источники выбранных (21)").click()
 panel.get_by_text("Источники проверены: 20; не подтверждены: 1.",exact=False).wait_for(timeout=30000)
 source_calls=[c for c in calls if c[1] in ("review_legacy_service","review_act","review_return")]
 assert len(source_calls)==20 and all(c[2]!=rows[2]["documentKey"] for c in source_calls)
 modal=page.get_by_role("dialog")
 if renewal_fixture:
  assert not any("/edo-verified-historical-" in x[0] for x in calls)
  panel.locator(".edo-package__row").filter(has_text="Fixture 0").get_by_role("button",name="Открыть подготовку").click()
 else:
  panel.locator(".edo-package__row").filter(has_text="Fixture 0").get_by_role("button",name="Открыть сверку").click()
  modal.get_by_text("Fixture 0",exact=True).first.wait_for()
  assert modal.get_by_role("button",name="Получить точный оригинал и ЭП").count()==1
  modal.get_by_role("button",name="Открыть карточку титула").click()
 title_dialog=page.locator("dialog[aria-labelledby=edo-document-modal-title]")
 if renewal_fixture:
  renewal_btn=title_dialog.get_by_role("button",name="Обновить титул",exact=True)
  renewal_btn.wait_for(timeout=25000)
  dismissed=[]
  def dismiss_renewal(d):
   d.dismiss();dismissed.append(True)
  page.once("dialog",dismiss_renewal);renewal_btn.click()
  for _ in range(200):
   if dismissed and renewal_btn.is_enabled():break
   page.wait_for_timeout(50)
  assert dismissed and renewal_btn.is_enabled()
  assert not renewed and not any(x[1]=="renew_expired" for x in calls)
  page.once("dialog",lambda d:d.accept());renewal_btn.click()
  title_dialog.get_by_text("Старая подготовка закрыта. Отдельно проверьте оригинал и подготовьте новый титул; подпись и отправка не выполнены.",exact=True).wait_for(timeout=25000)
  assert renewed and sum(x[1]=="renew_expired" for x in calls)==1
  prep=title_dialog.get_by_role("button",name="Подготовить титул",exact=True);assert prep.count()==1
  assert not title_dialog.get_by_role("button",name="Подписать и отправить Рутокеном").count()
  assert set(x[1] for x in calls if "/edo-verified-historical-" in x[0])=={"status","source","renew_expired"}
  def accept_prep(d):
   assert "ФИО покупателя заполнено некорректно" in d.message and "Подпись и отправка выполняются отдельно" in d.message
   d.accept()
  page.once("dialog",lambda d:d.dismiss());prep.click()
  title_dialog.get_by_text("Подготовка отменена. Ничего не отправлено.",exact=True).wait_for(timeout=25000)
  assert not prepared
  page.once("dialog",accept_prep);prep.click()
  title_dialog.get_by_text("Титул подготовлен. Подпись и отправка пока выключены.",exact=True).wait_for(timeout=25000)
  assert prepared and sum(x[1]=="prepare" for x in calls)==1
  assert not prep.count() and not title_dialog.get_by_role("button",name="Подписать и отправить Рутокеном").count()
  assert set(x[1] for x in calls if "/edo-verified-historical-" in x[0])=={"status","source","renew_expired","begin_review","prepare"}
 else:
  title_dialog.get_by_text("Требуется обновить титул. Новый маршрут ещё не подключён; подпись недоступна, оригинал можно проверить.",exact=True).wait_for(timeout=25000)
  assert not title_dialog.get_by_role("button",name="Обновить просроченный титул").count()
  assert not title_dialog.get_by_role("button",name="Проверить и подготовить").count()
  assert not title_dialog.get_by_role("button",name="Подписать и отправить Рутокеном").count()
  assert not any("/edo-verified-historical-" in x[0] for x in calls)
 title_dialog.get_by_role("button",name="Закрыть документ").click();title_dialog.wait_for(state="hidden")
 fallback=panel.locator(".edo-package__row").filter(has_text="Точный защищённый источник не подтверждён")
 fallback.get_by_role("button",name="Открыть сверку").click()
 modal.get_by_text("Точный источник не подтверждён",exact=True).wait_for();assert not modal.get_by_role("button",name="Получить точный оригинал и ЭП").count()
 modal.get_by_role("button",name="Закрыть сверку").click();modal.wait_for(state="hidden")
 assert not errors,errors
 ctx.close();print(f"PASS {width}px renewal_fixture={renewal_fixture}: 21 rows, 3/7/11, independent selection, 20 protected checks + 1 fallback, exact modal/close, no signing or overflow")
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get("ERP_TEST_CHROMIUM","/tmp/chromium"),args=["--no-sandbox"])
 for width in (320,390,1280):run(browser,width)
 browser.close()
server.shutdown()
