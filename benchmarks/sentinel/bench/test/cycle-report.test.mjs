import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCycleReport,toCycleCsv} from '../cycle-report.mjs';
const fields=['inputTokens','cachedInputTokens','cacheWriteInputTokens','outputTokens','reasoningOutputTokens','totalTokens'];
const tokens=()=>Object.fromEntries(fields.map((f,i)=>[f,{value:i+1,knownResponses:1,missingResponses:0,complete:true}]));
const cycle=(extra={})=>({caseId:'rename',stage:'EXECUTE',role:'coordinator',threadId:'root',turnId:'t1',usage:tokens(),...extra});
const event=(method,at,extra={})=>({at,context:{caseId:'rename',stage:'EXECUTE',role:'coordinator'},payload:{method,params:{threadId:'root',turn:{id:'t1',status:'completed'},...extra}}});
const start=event('turn/started','2026-11-18T10:00:00Z'),end=event('turn/completed','2026-11-18T10:00:02Z');
test('exact cycle boundaries, usage preserved, completion never Sentinel PASS',()=>{const input={usage:{cycles:[cycle()]},events:[start,end]},before=JSON.stringify(input),r=buildCycleReport(input),c=r.cycles[0];assert.equal(c.durationMs,2000);assert.equal(c.status,'completed');assert.equal(c.sentinelPass,null);assert.deepEqual(c.usage,tokens());assert.equal(c.completeness,'complete');assert.deepEqual(c.gaps,[]);assert.equal(JSON.stringify(input),before);});
test('duplicate observations and cumulative snapshots never add tokens',()=>{const r=buildCycleReport({usage:{cycles:[cycle(),cycle()]},events:[start,start,end,end,{payload:{method:'thread/tokenUsage/updated',params:{threadId:'root',tokenUsage:{total:{totalTokens:9999}}}}}]});assert.equal(r.cycles.length,1);assert.equal(r.cycles[0].usage.totalTokens.value,6);assert.equal(r.cycles[0].durationMs,2000);});
test('missing timing, conflicting times and inverted intervals explicit null',()=>{for(const events of [[end],[start], [start,{...start,at:'2026-11-18T10:00:01Z'},end],[{...start,at:'invalid'},end],[end,{...start,at:'2026-11-18T10:00:03Z'}]]){const c=buildCycleReport({usage:{cycles:[cycle()]},events}).cycles[0];assert.equal(c.durationMs,null);assert.ok(c.gaps.length);}});
test('same turn ID on different threads cannot join or steal timing',()=>{const r=buildCycleReport({usage:{cycles:[cycle()]},events:[start,event('turn/completed','2026-11-18T10:00:02Z',{threadId:'child'})]});assert.equal(r.cycles.length,2);assert.equal(r.cycles[0].durationMs,null);assert.equal(r.cycles[1].completeness,'missing');});
test('conflicting provider status and reported cycle totals stay unknown',()=>{const other=cycle();other.usage.totalTokens.value=44;const r=buildCycleReport({usage:{cycles:[cycle(),other]},events:[start,end,event('turn/completed',end.at,{turn:{id:'t1',status:'failed'}})]}),c=r.cycles[0];assert.equal(c.status,null);assert.equal(c.durationMs,null);assert.equal(c.usage.totalTokens.value,null);assert.equal(c.usage.inputTokens.value,1);assert.ok(c.gaps.some(g=>g.code==='CONFLICTING_CYCLE_USAGE'));});
test('dispatch metadata preferred over late context, context disagreement explicit',()=>{const dispatch=event('benchmark/dispatch','2026-11-18T10:00:01Z',{turnId:'t1'});const events=[{...start,context:{stage:'WRONG'}},end,dispatch];assert.equal(buildCycleReport({usage:{cycles:[cycle()]},events}).cycles[0].stage,'EXECUTE');dispatch.context.stage='CONFLICT';assert.equal(buildCycleReport({usage:{cycles:[cycle()]},events}).cycles[0].stage,null);});
test('partial zero reports kept without fabricated completeness',()=>{const c=cycle();c.usage.totalTokens={value:0,knownResponses:1,missingResponses:1,complete:false};const r=buildCycleReport({usage:{cycles:[c]},events:[start,end]}).cycles[0];assert.equal(r.usage.totalTokens.value,0);assert.equal(r.completeness,'partial');assert.ok(r.gaps.some(g=>g.code==='PARTIAL_CYCLE_USAGE'));});
test('missing/conflicting IDs rejected rather than guessed',()=>{const r=buildCycleReport({usage:{cycles:[cycle({threadId:null})]},events:[event('turn/started',start.at,{turnId:'other'}),{payload:{method:'turn/completed',params:{turnId:'x'}}}]});assert.equal(r.cycles.length,0);assert.equal(r.gaps.length,3);});
test('CSV quotes punctuation/newlines and neutralizes spreadsheet formulas',()=>{const r=buildCycleReport({usage:{cycles:[cycle({caseId:'=SUM(A1)',stage:'quote,"line\nnext',role:'\t@formula',threadId:'-root'})]},events:[]});const csv=toCycleCsv(r);assert.match(csv,/\r\n'=SUM\(A1\),"quote,""line\nnext",'\t@formula,'-root/);assert.ok(csv.endsWith('\r\n'));assert.equal(toCycleCsv(buildCycleReport()).split('\r\n').length,2);});
test('interrupted complete records remain partial cycle coverage',()=>{const interrupted={...end,payload:{...end.payload,params:{...end.payload.params,turn:{...end.payload.params.turn,status:'interrupted'}}}};const c=buildCycleReport({usage:{cycles:[cycle()]},events:[start,interrupted]}).cycles[0];assert.equal(c.reportedCompleteness,'complete');assert.equal(c.completeness,'partial');assert.ok(c.gaps.some(g=>g.code==='UNFINISHED_TURN_USAGE_MAY_BE_UNREPORTED'));});

test('exact local response conflicts survive cycle aggregation without borrowing a sibling turn',()=>{
 const current=cycle();
 current.usage.totalTokens={value:0,knownResponses:1,missingResponses:1,complete:false};
 const response={threadId:'root',turnId:'t1',responseId:'r',conflicts:['totalTokens']};
 const r=buildCycleReport({usage:{cycles:[current,cycle({threadId:'other'})],responses:[response,response]},events:[start,end]});
 const c=r.cycles.find(x=>x.threadId==='root');
 assert.deepEqual(c.usage.totalTokens,{value:0,knownResponses:1,missingResponses:1,complete:false});
 assert.deepEqual(c.gaps.filter(g=>g.code==='CONFLICTING_RESPONSE_USAGE'),[{code:'CONFLICTING_RESPONSE_USAGE',field:'totalTokens'}]);
 assert.equal(r.cycles.find(x=>x.threadId==='other').gaps.some(g=>g.code==='CONFLICTING_RESPONSE_USAGE'),false);
});
