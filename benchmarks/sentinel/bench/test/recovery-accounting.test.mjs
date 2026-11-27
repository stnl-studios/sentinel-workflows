import test from 'node:test';
import assert from 'node:assert/strict';
import {recoveryAccounting} from '../recovery-accounting.mjs';

test('recovery records only scoped reported tokens and cannot change a failing outcome',()=>{
 const e={action:'RETRY_CHECKPOINT',checkpoint:'c',threadId:'p',turnId:'r'};
 const w={action:'WAIT_NATIVE_RESULT',checkpoint:'c',threadId:'p',turnId:'w'};
 const events=[{event:'dispatched',...e},{event:'cost-observed',...e,durationMs:123},
  {event:'settled',...e,outcome:'CHECKPOINT_CHANGED'},{event:'wait-dispatched',...w}];
 const usage={responses:[
  {threadId:'p',turnId:'r',usage:{totalTokens:2}},
  {threadId:'child',turnId:'x',rootTurnId:'r',usage:{totalTokens:7}},
  {threadId:'child',turnId:'missing',rootTurnId:'r',usage:{totalTokens:null}},
  {threadId:'p',turnId:'other',usage:{totalTokens:200}},
 ]};
 const r=recoveryAccounting(events,usage,'PASS');
 assert.equal(r.outcome,'PASS_WITH_RECOVERY');
 assert.equal(r.attempts[0].durationMs,123);
 assert.deepEqual(r.attempts[0].observedTokens,{value:9,knownResponses:2,missingResponses:1,exhaustive:false});
 assert.equal(r.attempts[1].observedTokens.value,null);
 assert.equal(recoveryAccounting(events,usage,'FAIL').outcome,'FAIL');
});
