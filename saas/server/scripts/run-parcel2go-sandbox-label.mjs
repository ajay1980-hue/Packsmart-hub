import {createInterface} from 'node:readline/promises';
import {checkParcel2GoSandboxPayment, runParcel2GoSandboxLabel} from '../lib/parcel2go-sandbox-label-runner.mjs';
import {sandboxLabelApprovalKey} from '../lib/parcel2go-sandbox-label-rehearsal.mjs';

const [command,stateDirectory,serviceCode,ceiling,...extra] = process.argv.slice(2);
const env = process.env;
const book = command === 'book' && process.stdin.isTTY && serviceCode && ceiling && !extra.length;
const check = command === 'check-payment' && serviceCode === undefined;
if ((!book && !check) || !stateDirectory || !/^[a-fA-F0-9]{64}$/.test(env.RUNVARA_SANDBOX_RECEIPT_KEY ?? '')) {
  console.error('Use book <private-state-directory> <sandbox-service-slug> <GBP-ceiling> or check-payment <private-state-directory>. Booking requires a private terminal. Both commands require securely provisioned Parcel2Go sandbox credentials and a receipt key.');
  process.exitCode = 2;
} else {
  const terminal = book ? createInterface({input:process.stdin,output:process.stdout}) : null;
  const options = {
    credentials:{clientId:env.RUNVARA_P2G_SANDBOX_CLIENT_ID,clientSecret:env.RUNVARA_P2G_SANDBOX_CLIENT_SECRET},
    stateDirectory,stateKey:Buffer.from(env.RUNVARA_SANDBOX_RECEIPT_KEY,'hex')
  };
  try {
    const result = check ? await checkParcel2GoSandboxPayment(options) : await runParcel2GoSandboxLabel({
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
    if (!['completed','payment_verified'].includes(result.status)) process.exitCode = 1;
  } finally {terminal?.close();}
}
