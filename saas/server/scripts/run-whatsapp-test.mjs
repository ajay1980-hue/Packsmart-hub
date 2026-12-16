import {lstat, open} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {checkWhatsAppTestAccess, createWhatsAppTestGateway} from '../lib/whatsapp-test-meta.mjs';

const [command,stateDirectory,portText,...extra] = process.argv.slice(2);
const env = process.env;
const options = {
  binding:{accountId:env.RUNVARA_WHATSAPP_TEST_ACCOUNT_ID,phoneNumberId:env.RUNVARA_WHATSAPP_TEST_PHONE_ID,
    tester:env.RUNVARA_WHATSAPP_TEST_RECIPIENT},
  graphVersion:env.RUNVARA_WHATSAPP_TEST_GRAPH_VERSION,accessToken:env.RUNVARA_WHATSAPP_TEST_TOKEN
};
const credentialSettings = [
  'RUNVARA_WHATSAPP_TEST_ACCOUNT_ID','RUNVARA_WHATSAPP_TEST_PHONE_ID','RUNVARA_WHATSAPP_TEST_RECIPIENT',
  'RUNVARA_WHATSAPP_TEST_GRAPH_VERSION','RUNVARA_WHATSAPP_TEST_TOKEN'
];

async function serve(port) {
  const info = await lstat(stateDirectory);
  if (!info.isDirectory() || info.uid!==process.getuid() || (info.mode&0o077)!==0) throw Error('Private state required');
  const opensAt = Date.parse(env.RUNVARA_WHATSAPP_TEST_OPENS_AT);
  const expiresAt = Date.parse(env.RUNVARA_WHATSAPP_TEST_EXPIRES_AT);
  if (!Number.isSafeInteger(opensAt) || !Number.isSafeInteger(expiresAt) || opensAt>Date.now()
    || expiresAt<=Date.now() || expiresAt-opensAt>300000) throw Error('Valid trial window required');
  const claim = async key => {
    let file;
    try {file = await open(join(stateDirectory,key+'.claim'),'wx',0o600);}
    catch (error) {if(error.code==='EEXIST')return false;throw error;}
    try {await file.sync();} finally {await file.close();}
    const directory = await open(stateDirectory,'r');
    try {await directory.sync();} finally {await directory.close();}
    return true;
  };
  const handle = await createWhatsAppTestGateway({...options,binding:{...options.binding,
    trialId:env.RUNVARA_WHATSAPP_TEST_TRIAL_ID,opensAt,expiresAt},
    verifyToken:env.RUNVARA_WHATSAPP_TEST_VERIFY_TOKEN,appSecret:env.RUNVARA_WHATSAPP_TEST_APP_SECRET,claim});
  if (expiresAt<=Date.now()) throw Error('Trial expired during setup');
  const server = createServer({maxHeaderSize:8192,headersTimeout:4000,requestTimeout:5000},async (req,res)=>{
    const aborted = new AbortController();
    req.once('aborted',()=>aborted.abort());
    try {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw Error('Invalid path');
      const incoming = new Request('http://127.0.0.1:'+port+req.url,{
        method:req.method,headers:req.headers,signal:aborted.signal,
        ...(req.method==='POST' && {body:Readable.toWeb(req),duplex:'half'})
      });
      const result = await handle(incoming);
      res.writeHead(result.status,Object.fromEntries(result.headers)).end(await result.text());
    } catch {
      if (!res.headersSent) res.writeHead(400,{'Cache-Control':'no-store'}).end();
      else res.destroy();
    }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
  console.log(JSON.stringify({status:'sandbox_webhook_ready',path:'/whatsapp-test-webhook',expiresAt:new Date(expiresAt).toISOString()}));
  setTimeout(()=>{server.close();server.closeAllConnections();},Math.max(1,expiresAt-Date.now()));
}

try {
  const missing = credentialSettings.filter(key=>!env[key]);
  if (missing.length) {
    console.log(JSON.stringify({status:'settings_missing',missing}));
    process.exitCode=2;
  } else if (command==='check-access' && stateDirectory===undefined) {
    const result = await checkWhatsAppTestAccess(options);
    console.log(JSON.stringify(result));
    if(result.status!=='sandbox_number_verified')process.exitCode=1;
  } else if (command==='serve' && stateDirectory && /^\d{4,5}$/.test(portText??'') &&
    Number(portText)>=1024 && Number(portText)<=65535 && extra.length===0) {
    await serve(Number(portText));
  } else {
    console.error('Use check-access or serve <private-state-directory> <loopback-port>.');
    process.exitCode=2;
  }
} catch {
  console.log(JSON.stringify({status:'sandbox_webhook_unavailable'}));
  process.exitCode=1;
}
