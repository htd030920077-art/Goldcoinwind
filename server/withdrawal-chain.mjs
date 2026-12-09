import {Wallet,Transaction,Interface,keccak256,getAddress} from 'ethers';
import {CHAIN,TOKEN,TRANSFER,CONFIRMATIONS,rpcClient} from './bep20.mjs';
export const PAYOUT_ADDRESS='0xc339da74db985998bf578fc107770de5edc39d06';
const token=new Interface(['function transfer(address to,uint256 amount) returns (bool)','function balanceOf(address owner) view returns (uint256)']);
const quantity=v=>{if(!/^0x[0-9a-f]+$/i.test(v||''))throw Error('INVALID_CHAIN_RESPONSE');return BigInt(v);};
export const atoms=micros=>BigInt(micros)*1000000000000n;
export function payoutConfiguration(env=process.env){
 let wallet;try{if(env.WITHDRAWAL_PRIVATE_KEY)wallet=new Wallet(env.WITHDRAWAL_PRIVATE_KEY);}catch{} // Never log SDK/key errors.
 const configured=!!wallet&&wallet.address.toLowerCase()===PAYOUT_ADDRESS;
 return {enabled:env.AUTO_WITHDRAW_ENABLED==='true',configured,wallet:configured?wallet:null,address:PAYOUT_ADDRESS,reason:!wallet?'missing_key':!configured?'wallet_mismatch':''};
}
export function payoutChain({env=process.env,rpc=rpcClient(),configuration=payoutConfiguration(env)}={}){
 const config=configuration,sender=config.address;
 const maxGasPrice=BigInt(env.WITHDRAWAL_MAX_GAS_PRICE_WEI||'3000000000'),maxGasFee=BigInt(env.WITHDRAWAL_MAX_GAS_FEE_WEI||'2000000000000000');
 return {
  config,rpc,
  async inspect(){const [chain,decimals,native,usdt]=await Promise.all([rpc('eth_chainId'),rpc('eth_call',[{to:TOKEN,data:'0x313ce567'},'latest']),rpc('eth_getBalance',[sender,'latest']),rpc('eth_call',[{to:TOKEN,data:token.encodeFunctionData('balanceOf',[sender])},'latest'])]);if(quantity(chain)!==BigInt(CHAIN)||quantity(decimals)!==18n)throw Error('CHAIN_OR_TOKEN_MISMATCH');return {native:quantity(native),usdt:quantity(usdt)};},
  async prepare(to,amount){
   const destination=getAddress(to);if(!config.configured||!config.enabled)throw Error('PAYOUT_NOT_READY');
   const data=token.encodeFunctionData('transfer',[destination,atoms(amount)]),call={from:sender,to:TOKEN,data,value:'0x0'};
   const [balances,nonce,gas,price]=await Promise.all([this.inspect(),rpc('eth_getTransactionCount',[sender,'pending']),rpc('eth_estimateGas',[call]),rpc('eth_gasPrice')]);
   const gasLimit=quantity(gas)*120n/100n,gasPrice=quantity(price)*120n/100n;
   if(gasLimit<=0n||gasLimit>300000n||gasPrice<=0n||gasPrice>maxGasPrice||gasLimit*gasPrice>maxGasFee)throw Error('GAS_LIMIT_EXCEEDED');
   return {...balances,nonce:Number(quantity(nonce)),gasLimit:gasLimit.toString(),gasPrice:gasPrice.toString(),gasFee:(gasLimit*gasPrice).toString(),data};
  },
  async sign(intent,quote,nonce){const raw=await config.wallet.signTransaction({type:0,chainId:CHAIN,to:TOKEN,value:0,nonce,gasLimit:BigInt(quote.gasLimit),gasPrice:BigInt(quote.gasPrice),data:quote.data});return {raw,hash:keccak256(raw)};},
  validate(intent){
   const tx=Transaction.from(intent.raw),parsed=token.parseTransaction({data:tx.data});
   if(tx.hash!==intent.txHash||tx.from?.toLowerCase()!==sender||tx.to?.toLowerCase()!==TOKEN||tx.chainId!==BigInt(CHAIN)||tx.value!==0n||tx.nonce!==intent.nonce||parsed?.name!=='transfer'||parsed.args[0].toLowerCase()!==intent.address||parsed.args[1]!==atoms(intent.amount))throw Error('SIGNED_PAYOUT_MISMATCH');
  },
  async broadcast(intent){this.validate(intent);const hash=await rpc('eth_sendRawTransaction',[intent.raw]);if(hash?.toLowerCase()!==intent.txHash)throw Error('BROADCAST_HASH_MISMATCH');},
  async receipt(intent){
   this.validate(intent);if(quantity(await rpc('eth_chainId'))!==BigInt(CHAIN))throw Error('CHAIN_MISMATCH');
   const receipt=await rpc('eth_getTransactionReceipt',[intent.txHash]);if(!receipt){const consumed=quantity(await rpc('eth_getTransactionCount',[sender,'latest']));return {state:consumed>BigInt(intent.nonce)?'reconcile':'absent',confirmations:0};}
   if(receipt.transactionHash?.toLowerCase()!==intent.txHash)throw Error('RECEIPT_HASH_MISMATCH');
   const [block,tip]=await Promise.all([rpc('eth_getBlockByNumber',[receipt.blockNumber,false]),rpc('eth_blockNumber')]);if(block?.hash?.toLowerCase()!==receipt.blockHash?.toLowerCase())return {state:'confirming',confirmations:0};
   const confirmations=Math.max(0,Number(quantity(tip)-quantity(receipt.blockNumber)+1n));if(confirmations<CONFIRMATIONS)return {state:'confirming',confirmations};
   if(quantity(receipt.status)===0n)return {state:'reverted',confirmations};
   if(quantity(receipt.status)!==1n)throw Error('UNKNOWN_RECEIPT_STATUS');
   const received=(receipt.logs||[]).filter(l=>!l.removed&&l.address?.toLowerCase()===TOKEN&&l.topics?.length===3&&l.topics[0]?.toLowerCase()===TRANSFER&&l.topics[1]?.toLowerCase()==='0x'+sender.slice(2).padStart(64,'0')&&l.topics[2]?.toLowerCase()==='0x'+intent.address.slice(2).padStart(64,'0')).reduce((n,l)=>n+quantity(l.data),0n);
   return {state:received===atoms(intent.amount)?'confirmed':'reconcile',confirmations};
  }
 };
}
