import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import {chromium} from 'playwright';
import {fixture,product,page as dataPage,response,ID} from './shopify-catalogue-import-fixture.mjs';
import {CATALOGUE_PATH} from '../lib/shopify-catalogue-import.mjs';
import {SHOPIFY_DIAGNOSTIC_PATH} from '../lib/shopify-credential-metadata.mjs';
const folder=path.resolve(process.env.CATALOGUE_BROWSER_EVIDENCE || '.catalogue-browser-evidence');await fs.mkdir(folder,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
let checks=0,external=0;const failures=[],events=[];let importedState;const check=(x,label)=>{assert.ok(x,label);checks++;};
try{
 for(const width of [390,1200]){
  const component=product(2,{productType:'Component'}),archived=product(3,{status:'ARCHIVED'}),bundle=product(4);bundle.variants.nodes[0].requiresComponents=true;
  const direct=product(1);direct.variants.nodes[0].sku='BE-EP4-25';
  bundle.variants.nodes[0].sku='BP5-1000';
  bundle.variants.nodes[0].selectedOptions=[{name:'Pack Size',value:'Pack of 1000'}];
  archived.variants.nodes[0].sku='BP4-1000';
  const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const f=await fixture(null,{port,env:{NODE_ENV:'test',APP_PUBLIC_URL:`http://127.0.0.1:${port}`},
   providerFetch:()=>response(dataPage([direct,component,archived,bundle])),componentFetch:payload=>{
    payload.data.nodes.find(row=>row.product.id===bundle.id).productVariantComponents.nodes=[];
    return response(payload);
   }});
  const context=await browser.newContext({viewport:{width,height:900}});
  await context.addCookies([{name:'packsmart_session',value:f.token,url:f.base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();page.on('pageerror',e=>failures.push(e.message));
  await page.route('**/*',r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==f.base){external++;return r.abort();}events.push({method:q.method(),path:u.pathname});return r.continue();});
  try{
   await page.goto(f.base,{waitUntil:'networkidle'});await page.locator('#app-shell').waitFor({state:'visible'});
   if(width<900)await page.locator('#mobile-menu').click();await page.locator('#main-nav [data-view="channels"]').click();
   check(await page.locator('#catalogue-import-start').isEnabled(),'exact one-run button available');
   check(await page.locator('#sync-all-channels').isDisabled(),'broad sync blocked');check(await page.locator('#sync-shopify').isDisabled(),'legacy Shopify sync blocked');
   check(f.reads.length===0,'opening dashboard does not read provider');
   await page.locator('#catalogue-import-start').click();await page.getByText('Catalogue saved. Reload dashboard to view the current rows.',{exact:true}).waitFor();
   check(await page.getByText('1 bundle variant needs component review. Sellable stock is unknown.',{exact:true}).isVisible(),'import receipt reports unverified bundle stock');
   check(await page.locator('#catalogue-import-start').isDisabled(),'no repeat button after completion');check(f.reads.length===3,'one catalogue page, one variant batch and one parent lookup');
   await page.locator('#catalogue-import-status').click();await page.getByText('Status checked. This did not repeat the import.',{exact:true}).waitFor();
   check(f.reads.length===3,'status read does not invoke provider');
   await page.reload({waitUntil:'networkidle'});await page.locator('#app-shell').waitFor({state:'visible'});
   if(width<900)await page.locator('#mobile-menu').click();await page.locator('#main-nav [data-view="channels"]').click();
   check(await page.locator('#catalogue-import-start').isDisabled(),'reload retains logical request outcome');
   const quoteLinks=page.locator('#catalogue-bulk-quotes a');
   check(await quoteLinks.count()===1,'only current active quote-only variant gets a quote link');
   check(await quoteLinks.first().getAttribute('aria-disabled')===null,'owner can open the quote link');
   const quoteUrl=new URL(await quoteLinks.first().getAttribute('href'));
   const quoteBody=new URLSearchParams(quoteUrl.hash.slice(1)).get('body');
   check(quoteUrl.origin==='https://packsmartsolutions.com'&&quoteUrl.pathname==='/pages/request-a-quote'
     &&quoteBody.includes('BP5-1000')&&quoteBody.includes('1,000 units'),'quote link prefills the selected variant and quantity');
   const trial=page.locator('#catalogue-product-trial'), sku=trial.getByLabel('SKU'), question=trial.getByLabel('Question');
   const preview=trial.getByRole('button',{name:'Preview answer'}), answer=trial.getByRole('status');
   await sku.fill('BE-EP4-25');
   await preview.click();
   check((await answer.innerText()).includes('25 units. The saved Shopify price was GBP 12.30'),'ordinary price and pack come from saved evidence');
   await question.selectOption('stock');
   check((await answer.innerText()).trim()==='','changing the question clears the prior answer');
   await preview.click();
   check((await answer.innerText()).includes('Current stock and delivery require confirmation'),'live stock goes to a person');
   const contact=answer.getByRole('link',{name:'Contact Packsmart'});
   check(await contact.getAttribute('href')==='https://packsmartsolutions.com/pages/contact'
     &&await contact.getAttribute('aria-disabled')===null,'human handoff uses the official contact page');
   await question.selectOption('price');
   await sku.fill('BP5-1000');
   await preview.click();
   check(/quote-only/.test(await answer.innerText())&&!/12\.30/.test(await answer.innerText()),'quote-only packs do not return a saved price as a quote');
   await sku.fill('BE-EP4-500');
   await preview.click();
   check((await answer.innerText()).includes('outside the product trial'),'unsupported assumptions hand off safely');
   check(f.reads.length===3,'answer previews do not call Shopify');
   await page.locator('#catalogue-import-panel summary').filter({hasText:'active source records'}).click();
   const text=await page.locator('#catalogue-import-panel').innerText();
   check(text.includes('12.30 GBP'),'original decimal plus source currency');check(text.includes('component')&&text.includes('bundle'),'component and bundle classifications visible');
   check(await page.locator('#catalogue-import-panel').getByText(/BP5-1000 .*Quote only.*Saved price:.*sellable: Unknown.*Shopify component lists are empty/).isVisible(),'unmapped bundle has no verified sellable stock');
   check(text.includes('archived source records (1)'),'archived separated');check(text.includes('retail eligibility not verified'),'no retail assumption');
   check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'responsive layout');
   await page.screenshot({path:path.join(folder,`catalogue-${width}.png`),fullPage:false});
   if(width<900)await page.locator('#mobile-menu').click();await page.locator('#main-nav [data-view="profit"]').click();
   check(await page.locator('#economics-body').innerText().then(t=>t.includes('12.30 GBP')),'existing product table uses source currency');
   check(await page.locator('#economics-body .economics-row').count()===2,'active view excludes internal component and archived rows');
   check(f.server.packsmart.scheduler.status.lastTickAt===null && f.server.packsmart.agentOps.status.lastTickAt===null,'workers never run');
   const record=f.fake.states.get(ID).shopifyCatalogueImports[0];check(record.status==='imported','durable completion');
   importedState=structuredClone(f.fake.states.get(ID));
  }finally{await context.close();await f.close();}
 }
 for(const scenario of ['disabled','expired','uncertain','evidence-invalid']){
  const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const env={NODE_ENV:'test',APP_PUBLIC_URL:`http://127.0.0.1:${port}`};
  if(scenario==='disabled')env.RUNVARA_QUIET_SHOPIFY_CATALOGUE='disabled/v1';
  if(scenario==='expired')env.RUNVARA_SHOPIFY_CATALOGUE_EXPIRES_AT='2020-01-01T00:00:00.000Z';
  const f=await fixture(null,{port,env,state:scenario==='disabled'?importedState:undefined,providerFetch:()=>{
    if(scenario!=='evidence-invalid')throw Error('Synthetic unknown source outcome');
    return response(dataPage([product(1,{onlineStoreUrl:'https://private-shopify-payload.invalid/'})]));
  }});
  const context=await browser.newContext({viewport:{width:1200,height:900}});await context.addCookies([{name:'packsmart_session',value:f.token,url:f.base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();page.on('pageerror',e=>failures.push(e.message));
  await page.route('**/*',r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==f.base){external++;return r.abort();}events.push({method:q.method(),path:u.pathname});return r.continue();});
  try{
   await page.goto(f.base,{waitUntil:'networkidle'});await page.locator('#app-shell').waitFor({state:'visible'});await page.locator('#main-nav [data-view="channels"]').click();
   if(scenario==='disabled'){
    check(await page.locator('#catalogue-import-start').count()===0,'default off has no import action');
    check(await page.locator('#shopify-credential-diagnostic').count()===0,'default off has no diagnostic action');
    check(await page.getByRole('link',{name:'Request a delivered quote for BP5-1000'}).isVisible(),'saved quote link available with imports off');

    const initial=structuredClone(f.fake.states.get(ID));
    const trial=page.locator('#catalogue-product-trial');
    const previewSaved=async()=>{
     await page.reload({waitUntil:'networkidle'});
     await page.locator('#main-nav [data-view="channels"]').click();
     await trial.getByLabel('SKU').fill('BE-EP4-25');
     await trial.getByRole('button',{name:'Preview answer'}).click();
     return trial.getByRole('status').innerText();
    };
    const receipt=f.fake.states.get(ID).shopifyCatalogueImports.at(-1);
    for(const field of ['startedAt','sourceCapturedAt','completedAt'])receipt[field]=new Date(Date.parse(receipt[field])-172800000).toISOString();
    check((await previewSaved()).includes('stale or unverified'),'stale capture blocks a saved price');
    f.fake.states.set(ID,structuredClone(initial));
    const archive=f.fake.states.get(ID).products.find(product=>product.status==='archived');
    archive.variants[0].sku='BE-EP4-25';
    check((await previewSaved()).includes('could not be matched to one saved variant'),'duplicate SKU blocks an answer');
    check(f.reads.length===0,'closed import window and product trial make no provider calls');
    await context.clearCookies();
    await page.reload({waitUntil:'networkidle'});
    check(await trial.isHidden(),'product trial is unavailable without the owner session');
   }
   if(scenario==='expired'){check(await page.locator('#catalogue-import-start').isDisabled(),'expired descriptor disabled');check(f.reads.length===0,'expired descriptor makes no provider calls');}
   if(scenario==='uncertain'){
    await page.locator('#catalogue-import-start').click();await page.getByText('Outcome needs reconciliation:',{exact:false}).waitFor();check(await page.locator('#catalogue-import-start').isDisabled(),'uncertain response cannot be resubmitted');
    await page.locator('#catalogue-import-status').click();await page.getByText('Status checked. This did not repeat the import.',{exact:true}).waitFor();
    check((await page.locator('#catalogue-import-panel').innerText()).includes('reserved'),'durable unresolved status shown');
    await context.clearCookies();await context.addCookies([{name:'packsmart_session',value:f.token,url:f.base,httpOnly:true,sameSite:'Strict'}]);await page.reload({waitUntil:'networkidle'});
    await page.locator('#main-nav [data-view="channels"]').click();check(await page.locator('#catalogue-import-start').isDisabled(),'session reentry keeps consumed logical request disabled');check(f.reads.length===1,'unknown outcome not replayed');
   }
   if(scenario==='evidence-invalid'){
    await page.locator('#catalogue-import-start').click();
    await page.getByText('Runvara could not verify the Shopify catalogue evidence.',{exact:false}).waitFor();
    check(await page.locator('#catalogue-import-start').isDisabled(),'evidence refusal cannot be resubmitted');
    const message=await page.locator('#catalogue-import-panel').innerText();
    check(message.includes('The existing catalogue is still in place.'),'owner sees what happened to the catalogue');
    check(!message.includes('private-shopify-payload')&&!message.includes('online_store_url_outside_policy'),'provider data and diagnostics are absent from the browser');
    await page.locator('#catalogue-import-status').click();
    await page.getByText('Status checked. This did not repeat the import.',{exact:true}).waitFor();
    check((await page.locator('#catalogue-import-panel').innerText()).includes('reserved'),'evidence refusal remains reconcilable');
    check(f.reads.length===1,'status check does not repeat provider work');
   }
  }finally{await context.close();await f.close();}
 }
 for(const width of [390,1200]){
  const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
  const f=await fixture(null,{port,env:{NODE_ENV:'test',APP_PUBLIC_URL:`http://127.0.0.1:${port}`,RUNVARA_QUIET_SHOPIFY_CATALOGUE:'disabled/v1',RUNVARA_QUIET_SHOPIFY_DIAGNOSTIC:'enabled/v1'}});
  const context=await browser.newContext({viewport:{width,height:900}});await context.addCookies([{name:'packsmart_session',value:f.token,url:f.base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();page.on('pageerror',e=>failures.push(e.message));let diagnostics=0;
  await page.route('**/*',r=>{const q=r.request(),u=new URL(q.url());if(u.origin!==f.base){external++;return r.abort();}events.push({method:q.method(),path:u.pathname});if(u.pathname===SHOPIFY_DIAGNOSTIC_PATH)diagnostics++;return r.continue();});
  try{
   const before=structuredClone(f.fake.states.get(ID));
   await page.goto(f.base,{waitUntil:'networkidle'});await page.locator('#app-shell').waitFor({state:'visible'});
   if(width<900)await page.locator('#mobile-menu').click();await page.locator('#main-nav [data-view="channels"]').click();
   check(diagnostics===0,'metadata is never read automatically');check(await page.locator('#catalogue-import-start').count()===0,'diagnostic does not enable import');
   await page.locator('#shopify-credential-diagnostic').click();await page.getByText('Shopify usability remains unverified.',{exact:false}).waitFor();
   check(diagnostics===1,'one explicit metadata GET');check(f.reads.length===0,'diagnostic makes no Shopify request');
   check((await page.locator('#shopify-credential-diagnostic-result').innerText()).includes('non_expiring_metadata'),'metadata result distinguished from provider validity');
   check(!(await page.locator('#catalogue-import-panel').innerText()).includes('synthetic-token'),'no token in DOM');
   check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'diagnostic responsive layout');
   assert.deepEqual(f.fake.states.get(ID),before);check(f.calls.every(c=>c.method==='GET'),'diagnostic has no business or credential writes');
   f.fake.states.get(ID).users[0].sessionVersion++;
   await page.locator('#shopify-credential-diagnostic').click();await page.locator('#app-shell').waitFor({state:'hidden'});
   check(await page.locator('#app-shell').isHidden(),'revocation closes metadata view');check(f.reads.length===0,'revocation does not trigger fallback');
  }finally{await context.close();await f.close();}
 }
 assert.deepEqual(failures,[]);check(external===0,'no external browser traffic');
 check(events.filter(e=>e.method==='POST').every(e=>e.path===CATALOGUE_PATH),'no migration, broad sync or unrelated browser mutation');
 const result={checks,failures,external,syntheticOnly:true,providerRequests:8,browserPosts:events.filter(e=>e.method==='POST')};await fs.writeFile(path.join(folder,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();}
