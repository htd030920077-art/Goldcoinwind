import test from 'node:test';
import assert from 'node:assert/strict';
import {Wallet,Interface} from 'ethers';
import {payoutChain} from '../server/withdrawal-chain.mjs';
import {TOKEN,TRANSFER} from '../server/bep20.mjs';
const wallet=new Wallet('0x'+'1'.repeat(64)),sender=wallet.address.toLowerCase(),recipient='0x'+'2'.repeat(40),hashBlock='0x'+'b'.repeat(64),token=new Interface(['function transfer(address,uint256)']);
async function fixture(){let receipt=null,tip='0x70',chainId='0x38',canonical=hashBlock;const calls=[];
 const rpc=async(method,params)=>{calls.push({method,params});return method==='eth_chainId'?chainId:method==='eth_getTransactionReceipt'?receipt:method==='eth_getTransactionCount'?'0x3':method==='eth_getBlockByNumber'?{hash:canonical}:method==='eth_blockNumber'?tip:method==='eth_sendRawTransaction'?intent.txHash:null;};
 const chain=payoutChain({configuration:{enabled:true,configured:true,wallet,address:sender},rpc}),intent={amount:2000123,address:recipient,nonce:3};const quote={gasLimit:'60000',gasPrice:'100000000',data:token.encodeFunctionData('transfer',[recipient,2000123000000000000n])};
 const signed=await chain.sign(intent,quote,3);intent.raw=signed.raw;intent.txHash=signed.hash;
 const successful=()=>({transactionHash:intent.txHash,status:'0x1',blockNumber:'0x65',blockHash:hashBlock,logs:[{address:TOKEN,topics:[TRANSFER,'0x'+sender.slice(2).padStart(64,'0'),'0x'+recipient.slice(2).padStart(64,'0')],data:'0x'+2000123000000000000n.toString(16)}]});
 return {chain,intent,calls,successful,receipt:value=>receipt=value,tip:value=>tip=value,network:value=>chainId=value,canonical:value=>canonical=value};
}
test('real signatures bind chain, token, sender, nonce, recipient and exact six-decimal USDT amount',async()=>{const f=await fixture();f.chain.validate(f.intent);for(const changed of [{address:sender},{amount:2000124},{nonce:4},{txHash:'0x'+'c'.repeat(64)}])assert.throws(()=>f.chain.validate({...f.intent,...changed}));await f.chain.broadcast(f.intent);assert.equal(f.calls.at(-1).params[0],f.intent.raw);});
test('successful receipt requires 12 canonical confirmations and the correct token transfer',async()=>{const f=await fixture();f.receipt(f.successful());assert.equal((await f.chain.receipt(f.intent)).state,'confirmed');f.tip('0x66');assert.equal((await f.chain.receipt(f.intent)).state,'confirming');f.tip('0x70');f.canonical('0x'+'e'.repeat(64));assert.equal((await f.chain.receipt(f.intent)).state,'confirming');f.canonical(hashBlock);const receipt=f.successful();receipt.logs[0].address=recipient;f.receipt(receipt);assert.equal((await f.chain.receipt(f.intent)).state,'reconcile');});
test('failed and forged chain proofs never become successful payments',async()=>{const f=await fixture();const r=f.successful();r.status='0x0';f.receipt(r);assert.equal((await f.chain.receipt(f.intent)).state,'reverted');r.status='0x1';r.transactionHash='0x'+'0'.repeat(64);await assert.rejects(f.chain.receipt(f.intent),/RECEIPT_HASH/);f.network('0x1');await assert.rejects(f.chain.receipt(f.intent),/CHAIN_MISMATCH/);});
