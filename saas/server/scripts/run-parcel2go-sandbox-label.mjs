import {Agent, request} from 'node:https';
import {createInterface} from 'node:readline/promises';
import {
  checkParcel2GoSandboxPayment, checkParcel2GoSandboxPaymentAccess, runParcel2GoSandboxLabel
} from '../lib/parcel2go-sandbox-label-runner.mjs';
import {sandboxLabelApprovalKey} from '../lib/parcel2go-sandbox-label-rehearsal.mjs';

const [command,stateDirectory,serviceCode,ceiling,...extra] = process.argv.slice(2);
const env = process.env;
const book = command === 'book' && process.stdin.isTTY && serviceCode && ceiling && !extra.length;
const check = command === 'check-payment' && serviceCode === undefined;
const managedProxy = command === 'check-access' && stateDirectory === '--managed-proxy' && serviceCode === undefined;
const preflight = command === 'check-access' && (stateDirectory === undefined || managedProxy);
if (!preflight && ((!book && !check) || !stateDirectory || !/^[a-fA-F0-9]{64}$/.test(env.RUNVARA_SANDBOX_RECEIPT_KEY ?? ''))) {
  console.error('Use check-access [--managed-proxy], book <private-state-directory> <sandbox-service-slug> <GBP-ceiling>, or check-payment <private-state-directory>. Booking requires a private terminal. Use securely provisioned sandbox credentials for all commands and a receipt key for booking or payment reconciliation.');
  process.exitCode = 2;
} else if (managedProxy && !(env.HTTPS_PROXY || env.https_proxy)) {
  console.error('The managed HTTPS proxy is unavailable.');
  process.exitCode = 2;
} else {
  const terminal = book ? createInterface({input:process.stdin,output:process.stdout}) : null;
  // Use the workspace's configured HTTPS route only for the access check.
  const agent = managedProxy ? new Agent({proxyEnv:env,keepAlive:false}) : null;
  const options = {
    credentials:{clientId:env.RUNVARA_P2G_SANDBOX_CLIENT_ID,clientSecret:env.RUNVARA_P2G_SANDBOX_CLIENT_SECRET},
    stateDirectory,stateKey:preflight ? undefined : Buffer.from(env.RUNVARA_SANDBOX_RECEIPT_KEY,'hex'),
    ...(agent && {requestImpl:(url,requestOptions,receive) => request(url,{...requestOptions,agent},receive)})
  };
  try {
    const result = preflight ? await checkParcel2GoSandboxPaymentAccess(options)
      : check ? await checkParcel2GoSandboxPayment(options) : await runParcel2GoSandboxLabel({
      ...options,serviceCode,ceiling,
      authorize:async plan => {
        const phrase = 'approve sandbox GBP ' + plan.amount;
        const answer = await terminal.question(
          `Parcel2Go sandbox quote for ${plan.serviceCode}, synthetic order ${plan.orderId}. Type "${phrase}" to spend simulated PrePay once.\n`,
          {signal:AbortSignal.timeout(Math.max(1,plan.expiresAt-Date.now()))}
        );
        return answer === phrase ? {status:'approved',operation:'sandbox-label-rehearsal',planKey:sandboxLabelApprovalKey(plan)} : null;
      }
    });
    console.log(JSON.stringify(result));
    if (!['completed','payment_verified','payment_access_verified'].includes(result.status)) process.exitCode = 1;
  } finally {
    agent?.destroy();
    terminal?.close();
  }
}
