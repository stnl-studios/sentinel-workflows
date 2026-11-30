import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {selectNativeCompletion,stageNativeCompletion} from '../native-completion.mjs';
import {sha256} from '../core.mjs';

const context={parentThreadId:'parent',parentTurnId:'dispatch',agentId:'/root/check'};
const childItem=item=>({method:'item/completed',params:{threadId:'child',turnId:'first',item}});
const relation=(kind,thread='child')=>({method:'item/completed',params:{threadId:'parent',turnId:'dispatch',
 item:{type:'subAgentActivity',agentThreadId:thread,agentPath:'/root/check',kind}}});
const terminal=(id='first',status='completed')=>({method:'turn/completed',params:{threadId:'child',turn:{id,status}}});
const answer=(text,id='final')=>childItem({type:'agentMessage',phase:'final_answer',id,text});
const literal='{"status":"TESTS_PASS","notes":"verificação 🚧"}"}\r\n'; // Bad JSON stays literal.
const events=[relation('started'),answer(literal),relation('completed'),terminal()];

test('exact provider final persists with no repair, and refuses overwrites',t=>{
 const root=fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR||'/tmp'),'native-completion-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const proof=selectNativeCompletion(events,context);
 assert.deepEqual(proof,{threadId:'child',turnId:'first',itemId:'final',agentId:'/root/check',text:literal,sha256:sha256(literal)});
 const scope={root,handleFile:path.join(root,'native.handle.json')};
 const saved=stageNativeCompletion(scope,proof);
 assert.equal(saved.text,undefined);
 assert.deepEqual(JSON.parse(fs.readFileSync(saved.file)),{agentId:'/root/check',status:'completed',finalResponse:literal});
 assert.throws(()=>stageNativeCompletion(scope,proof),{code:'EEXIST'});
});

test('missing, foreign, ambiguous and unsuccessful completions do not authorize replay',()=>{
 for(const rows of [events.slice(0,3),[...events.slice(0,3),terminal('first','interrupted')],events.slice(1),
  [...events,relation('started','another-child')],[...events,terminal('second')],
  [...events,answer('changed')],[...events,answer(literal,'another-item')]])assert.equal(selectNativeCompletion(rows,context),null);
 assert.equal(selectNativeCompletion(events,{...context,parentTurnId:'another-dispatch'}),null);
 assert.equal(selectNativeCompletion(events,{...context,agentId:'/root/alien'}),null);
});
