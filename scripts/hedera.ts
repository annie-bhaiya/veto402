import {selected} from '../api/networks.js';
import { Client, PrivateKey, TopicCreateTransaction } from '@hiero-ledger/sdk';
import { required, settings } from '../api/config.js';
import { makePayer, providerObservation, providerRequest, reconcileTransfer } from '../api/hedera.js';
import { hashscan, transactionLink } from '../api/model.js';

const config = settings();
const task = process.argv[2];
if (task === 'topic') {
  const account = required('BROKER_HEDERA_ACCOUNT');
  const key = PrivateKey.fromStringECDSA(required('BROKER_HEDERA_KEY'));
  const hedera = (selected.fee==='mainnet'?Client.forMainnet():Client.forTestnet()).setOperator(account,key).setRequestTimeout(8000);
  try {
    const response = await new TopicCreateTransaction().setTopicMemo('veto402 scan audit')
      .setSubmitKey(key.publicKey).setMaxAttempts(1).execute(hedera);
    const receipt = await response.getReceipt(hedera);
    console.log(JSON.stringify({topic:receipt.topicId?.toString(),
      url:hashscan + '/topic/' + receipt.topicId, creation:transactionLink(response.transactionId.toString())},null,2));
  } finally { hedera.close(); }
} else if (task === 'provider') {
  const url = required('PROVIDER_URL');
  const payTo = required('PROVIDER_PAY_TO');
  const account = required('BROKER_HEDERA_ACCOUNT');
  let candidate: string | undefined;
  const payer = makePayer(account, required('BROKER_HEDERA_KEY'), payTo, required('PROVIDER_MAX_TINYBARS'), {
    expectedUrl:url, network:selected.network,onePayment:true, record:value => {
      candidate = value;
      console.log('Reconciliation fingerprint:', value);
    },
  });
  const response = await payer.fetch(url, {...providerRequest,signal:AbortSignal.timeout(20000)});
  const settlement = payer.settlement(response);
  if (!settlement || !candidate) throw new Error('No verified facilitator settlement header');
  console.log('Facilitator transaction:', transactionLink(settlement.id));
  const evidence = await providerObservation(response);
  for (let attempt = 0; attempt < 10; attempt++) {
    const confirmed = await reconcileTransfer(config,candidate,settlement.id,account);
    if (confirmed) { console.log(JSON.stringify({confirmed,evidence},null,2)); break; }
    if (attempt === 9) throw new Error('Mirror Node confirmation pending. Preserve the transaction ID and do not pay again.');
    await new Promise(resolve => setTimeout(resolve,3500));
  }
} else {
  throw new Error('Usage: npm run hedera -- topic|provider');
}
