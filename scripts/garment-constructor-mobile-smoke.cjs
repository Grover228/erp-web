const {chromium}=require(process.env.GC_BROWSER_MODULE_DIR+'/playwright-core');
const chromiumBinary=require(process.env.GC_BROWSER_MODULE_DIR+'/@sparticuz/chromium');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const base=path.resolve('dist');
const bundle=process.env.GARMENT_BUNDLE_TEST_PATH;
if(!bundle)throw Error('GARMENT_BUNDLE_TEST_PATH required');
const types={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.mjs':'application/javascript','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{let p=path.join(base,new URL(req.url,'http://localhost').pathname);if(fs.existsSync(p)&&fs.statSync(p).isDirectory())p=path.join(p,'index.html');if(!fs.existsSync(p)){res.writeHead(404);res.end();return;}res.setHeader('content-type',types[path.extname(p)]||'application/octet-stream');fs.createReadStream(p).pipe(res);});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const launch=async()=>chromium.launch({args:[...chromiumBinary.args,'--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'],executablePath:await chromiumBinary.executablePath(),headless:true});
 const user={id:"00000000-0000-4000-8000-000000000001",aud:"authenticated",role:"authenticated",email:"fixture@example.invalid",app_metadata:{provider:"email"},user_metadata:{},created_at:"2025-01-01T00:00:00Z"};
 const jwt=[Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url'),Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600,role:"authenticated",aud:"authenticated"})).toString('base64url'),'fixture'].join('.');
 for(const scenario of [{width:320,role:"admin",active:true,profile:"admin"},{width:390,role:"admin",active:true,profile:"admin"},{width:390,role:"manager",active:true,profile:"admin"},{width:390,role:"admin",active:null,profile:"admin"}]){
  const browser=await launch();
  const ctx=await browser.newContext({viewport:{width:scenario.width,height:780},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await ctx.newPage();
  await page.addInitScript(({jwt,user})=>localStorage.setItem("sb-jjwmaibsqdaofilxuvaw-auth-token",JSON.stringify({access_token:jwt,refresh_token:"fixture",expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,token_type:"bearer",user})),{jwt,user});
  let attemptedWrites=0;
  let constructorReads=0;
  await page.route('**/*',async route=>{
    let u=new URL(route.request().url());
    if(u.origin===origin)return route.continue();
    if(u.hostname!=='jjwmaibsqdaofilxuvaw.supabase.co')return route.abort();
    let response=[];
    let status=200;
    if(u.pathname.startsWith('/auth/v1/user'))response=user;
    else if(u.pathname.includes('/rest/v1/employees')){
      const e={id:"00000000-0000-4000-8000-000000000002",full_name:"Fixture",auth_user_id:user.id,app_role:scenario.role,is_active:scenario.active,role:scenario.role,can_manage_production:true};
      response=u.searchParams.has('auth_user_id')?e:[e];
    } else if(u.pathname.includes('/rest/v1/user_profiles'))response={role_code:scenario.profile,role:scenario.profile};
    else if(u.pathname.includes('/functions/v1/garment-constructor-readonly')){
      const body=route.request().postDataJSON();assert.deepEqual(body,{action:"read_v1"});constructorReads++;
      if(scenario.width===390&&scenario.role==="admin"&&scenario.active===true)response=JSON.parse(fs.readFileSync(bundle,"utf8"));
      else{status=503;response={error:"fixture offline"}}
    }
    else if(!['GET','HEAD','OPTIONS'].includes(route.request().method())){attemptedWrites++;status=400;response={error:'fixture no mutation'};}
    await route.fulfill({status,contentType:"application/json",headers:{"access-control-allow-origin":"*"},body:JSON.stringify(response)});
  });
  await page.goto(origin+'/erp/?erp_screen=production');await page.waitForTimeout(3500);
  await page.getByRole('button',{name:'Открыть меню',exact:true}).first().click();await page.getByRole('button',{name:/^Производство/}).first().click();await page.getByRole('button',{name:'Общий план',exact:true}).waitFor({timeout:15000});
  const b=page.getByRole('button',{name:'Конструктор',exact:true});
  if(scenario.role!=='admin'||scenario.active!==true){assert.equal(await b.count(),0);console.log("PASS denied",scenario);await browser.close();continue;}
  await b.click();
  await page.getByRole('heading',{name:'Конструктор одежды'}).waitFor();
  if(scenario.width===390)await page.getByText("Закрытое хранилище ERP",{exact:false}).waitFor();
  else await page.locator('input[type=file]').setInputFiles(bundle);
  await page.getByText('Набор данных:',{exact:false}).waitFor();
  assert.equal(await page.locator('.gc-parts svg').count(),4);
  assert.equal(new Set(await page.locator('.gc-parts svg').evaluateAll(nodes=>nodes.map(e=>e.getAttribute('viewBox')))).size,1);
  assert.ok(await page.getByText(/узкий рукав V2/).first().isVisible());
  const toggle=page.getByRole('checkbox',{name:'Показывать линию шва'});await toggle.uncheck();assert.equal(await page.locator('.gc-parts path[stroke-dasharray]').count(),0);await toggle.check();assert.equal(await page.locator('.gc-parts path[stroke-dasharray]').count(),4);
  const dl=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать лекала А4 · 1:1'}).click();const download=await dl;assert.match(download.suggestedFilename(),/122-v2-draft-v3-A4-1to1.pdf$/);const bytes=fs.readFileSync(await download.path());assert.ok(bytes.length>10000);assert.match(bytes.toString(),/^%PDF-1.4/);
  assert.equal(await page.getByRole('button',{name:'Подключить закрытый набор V1'}).count(),0);
  if(process.env.GC_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.GC_SCREENSHOT_DIR,'patterns-'+scenario.width+'.png')});

  await page.getByRole('button',{name:'3D-примерка',exact:true}).click();
  await page.locator('.gc-canvas').waitFor();
  let gl=await page.locator('.gc-canvas').evaluate(c=>{const gl=c.getContext('webgl');return {w:c.width,h:c.height,error:gl?.getError()??-1};});assert.equal(gl.error,0);assert.ok(gl.w>100);
  await page.getByRole('button',{name:'Сзади',exact:true}).click();
  await page.getByRole('button',{name:'Раскладка стола',exact:true}).click();
  assert.equal(await page.locator('.gc-marker').count(),1);
  assert.ok(await page.getByText('228 см',{exact:true}).isVisible());
  assert.ok(await page.getByText('12,0 мм',{exact:true}).isVisible());
  await page.getByRole('button',{name:'Увеличить схему'}).click();
  const layoutScroll=await page.locator('.gc-layout-scroll').evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,body:document.documentElement.scrollWidth,viewport:innerWidth}));assert.ok(layoutScroll.scroll>layoutScroll.width);assert.equal(layoutScroll.body,layoutScroll.viewport);
  await page.getByRole('button',{name:'Свернуть схему'}).click();
  const markerDl=page.waitForEvent('download');await page.getByRole('button',{name:'Скачать схему 1:1 для плоттера (SVG)'}).click();const markerFile=await markerDl;assert.match(markerFile.suggestedFilename(),/marker-122-trial-v3-1to1.svg$/);assert.match(fs.readFileSync(await markerFile.path(),"utf8"),/width="230cm" height="112cm"/);
  const measured=page.getByRole('spinbutton',{name:'Фактически доступная ширина полотна, см'});await measured.fill('99');assert.ok(await page.getByText(/Расход и выпуск не подтверждены/).isVisible());assert.equal(await page.locator('.gc-marker').count(),0);await measured.fill('100');assert.equal(await page.locator('.gc-marker').count(),1);
  if(process.env.GC_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.GC_SCREENSHOT_DIR,'layout-'+scenario.width+'.png')});
  await page.getByRole('button',{name:'Широкий V1 · архив'}).click();assert.ok(await page.getByText('238,8 см',{exact:true}).isVisible());assert.equal(await page.locator('.gc-layout').count(),1);await page.locator('.gc-layout').evaluate(async img=>{await img.decode()});
  await page.locator('.gc select').nth(1).selectOption('110');assert.ok(await page.getByText('208 см',{exact:true}).isVisible());
  await page.getByRole('button',{name:'3D-примерка',exact:true}).click();assert.ok(await page.getByText(/физическая симуляция ещё не подтверждена/).isVisible());
  await page.locator('.gc select').nth(0).selectOption('shorts');assert.ok(await page.getByText(/Шорты 110: черновик/).isVisible());
  const dims=await page.locator('.gc').evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,viewport:innerWidth,body:document.documentElement.scrollWidth}));
  assert.ok(dims.scroll<=dims.width+1,JSON.stringify(dims));
  await page.locator('.gc select').nth(0).selectOption('tshirt');await page.locator('.gc select').nth(1).selectOption('122');await page.getByRole('button',{name:'3D-примерка',exact:true}).click();
  if(process.env.GC_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.GC_SCREENSHOT_DIR,'constructor-'+scenario.width+'.png')});
  console.log('PASS admin viewport',scenario.width,dims,'WebGL',gl,'read-only source requests',constructorReads,'mocked other requests',attemptedWrites);
  await browser.close();
 }
 server.close();
})().catch(e=>{console.error(e);server.close();process.exit(1)});
