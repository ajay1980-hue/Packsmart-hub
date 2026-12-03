import {createInterface} from 'node:readline/promises';
import {
  checkParcel2GoSandboxPayment, checkParcel2GoSandboxPaymentAccess, runParcel2GoSandboxLabel
} from '../lib/parcel2go-sandbox-label-runner.mjs';
import {sandboxLabelApprovalKey} from '../lib/parcel2go-sandbox-label-rehearsal.mjs';

const [command,stateDirectory,serviceCode,ceiling,...extra] = process.argv.slice(2);
const env = process.env;
const book = command === 'book' && process.stdin.isTTY && serviceCode && ceiling && !extra.length;
const check = command === 'check-payment' && serviceCode === undefined;
const preflight = command === 'check-access' && stateDirectory === undefined;
if (!preflight && ((!book && !check) || !stateDirectory || !/^[a-fA-F0-9]{64}$/.test(env.RUNVARA_SANDBOX_RECEIPT_KEY ?? ''))) {
  console.error('Use check-access, book <private-state-directory> <sandbox-service-slug> <GBP-ceiling>, or check-payment <private-state-directory>. Booking requires a private terminal. Use securely provisioned sandbox credentials for all commands and a receipt key for booking or payment reconciliation.');
  process.exitCode = 2;
} else {
  const terminal = book ? createInterface({input:process.stdin,output:process.stdout}) : null;
  const options = {
    credentials:{clientId:env.RUNVARA_P2G_SANDBOX_CLIENT_ID,clientSecret:env.RUNVARA_P2G_SANDBOX_CLIENT_SECRET},
    stateDirectory,stateKey:preflight ? undefined : Buffer.from(env.RUNVARA_SANDBOX_RECEIPT_KEY,'hex')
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
  } finally {terminal?.close();}
}
