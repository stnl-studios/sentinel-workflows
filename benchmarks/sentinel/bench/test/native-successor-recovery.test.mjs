import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertFreshNativeSuccessor,readNativeSuccessor} from '../native-operation-receipt.mjs';

const a='11111111-1111-1111-1111-111111111111';
const b='22222222-2222-2222-2222-222222222222';
const c='33333333-3333-3333-3333-333333333333';
const d='44444444-4444-4444-4444-444444444444';
const e='55555555-5555-5555-5555-555555555555';
const hash='sha256:'+'a'.repeat(64);
const scope={operation:'EXECUTE_SLICE',slice:'slice-01',deliveryId:a,activationId:b};
const phase={current:{output:{deliveries:[{deliveryId:a,evidenceSha256:hash}]}}};
const index=(attempt,extra={})=>({format:'stnl-evidence-inspection-v1',selection:'index',...scope,
 evidenceSha256:hash,successor:{operation:scope.operation,operationAttemptId:attempt,episodeId:c},
 records:[{kind:'rejection',operationAttemptId:attempt,origin:{operation:scope.operation}}],...extra});
const read=(attempt,extra)=>({...scope,...readNativeSuccessor(scope,phase,index(attempt,extra))});
const event=(retry,event)=>({...retry,action:'NORMALIZE_REJECTED_OWNER',event});

test('same normalization episode may progress only to a distinct authenticated settled rejection',()=>{
 const first=read(d),second=read(e);
 assert.doesNotThrow(()=>assertFreshNativeSuccessor(second,[event(first,'successor-reserved')]));
 assert.throws(()=>assertFreshNativeSuccessor(first,[event(first,'dispatched')]),/ALREADY_ATTEMPTED/);
 assert.throws(()=>assertFreshNativeSuccessor({...first,activationId:e},[event(first,'successor-reserved')]),/ALREADY_ATTEMPTED/);
 assert.doesNotThrow(()=>assertFreshNativeSuccessor(first,[event(first,'planned')]));
});
test('new attempt without the matching authenticated rejection is not progression',()=>{
 assert.throws(()=>read(e,{records:index(d).records}),/BINDING_MISMATCH/);
 assert.throws(()=>read(e,{deliveryId:d}),/BINDING_MISMATCH/);
 assert.throws(()=>read(e,{activationId:d}),/BINDING_MISMATCH/);
 assert.throws(()=>read(e,{evidenceSha256:'sha256:'+'b'.repeat(64)}),/BINDING_MISMATCH/);
});
