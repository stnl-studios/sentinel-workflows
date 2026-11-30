import path from "node:path";
import {isDeepStrictEqual} from "node:util";
import {nativeInvocation,reservationOutput,allowedHandle} from "./native-command-frame.mjs";
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

// Select a provider-observed fresh child. No identity is accepted from
// coordinator text, command arguments, agent names or inferred path prefixes.
export function selectFreshNativeBind(rows,{parentThreadId,parentTurnId,operation,reservation}){
 if(!parentThreadId||!parentTurnId||!operation||!reservation?.itemId)return {status:'uncertain'};
 const exact=x=>x?.threadId===parentThreadId&&x.turnId===parentTurnId;
 const match=(r,method)=>r.payload?.method===method;
 const command=(r,id)=>match(r,'item/completed')&&exact(r.payload.params)&&r.payload.params.item?.id===id&&r.payload.params.item?.type==='commandExecution';
 const indexes=rows.flatMap((r,i)=>command(r,reservation.itemId)?[i]:[]);
 if(indexes.length!==1||rows[indexes[0]].payload.params.item.exitCode!==0)return {status:'uncertain'};
 const start=indexes[0],dispatches=rows.slice(0,start).filter(r=>match(r,'benchmark/dispatch')&&exact(r.payload.params));
 if(dispatches.length!==1||(dispatches[0].payload.params.context??dispatches[0].context)?.stage!==operation)return {status:'uncertain'};
 const after=rows.slice(start+1);
 if(after.some(r=>match(r,'turn/completed')&&r.payload.params?.threadId===parentThreadId&&r.payload.params.turn?.id===parentTurnId))return {status:'ended'};
 const activity=after.filter(r=>match(r,'item/completed')&&exact(r.payload.params)&&r.payload.params.item?.type==='subAgentActivity').map(r=>r.payload.params.item);
 const starts=activity.filter(i=>i.kind==='started');
 if(!starts.length)return {status:activity.length?'uncertain':'pending'};
 if(starts.length!==1)return {status:'uncertain'};
 const child=starts[0];
 if(typeof child.agentThreadId!=='string'||!child.agentThreadId||child.agentThreadId===parentThreadId||
  typeof child.id!=='string'||!child.id||!/^\/root\/[a-zA-Z0-9_-]+$/.test(child.agentPath??'')||
  activity.some(i=>i.agentThreadId!==child.agentThreadId||i.agentPath!==child.agentPath))return {status:'uncertain'};
 if(activity.some(i=>i.kind==='completed'))return {status:'ended'};
 return {status:'observed',agentId:child.agentPath,childThreadId:child.agentThreadId,itemId:child.id};
}

// Parse only successful literal calls to the stock controller, never generic
// stdout or a transcript that an agent can supply as a file.
export function observedFreshReservations(rows,{scope,owner,operationId,parentThreadId,parentTurnId}){
 const out=[];
 for(const row of rows){
  const p=row.payload?.params,i=p?.item;
  if(row.payload?.method!=='item/completed'||p.threadId!==parentThreadId||p.turnId!==parentTurnId||
     i?.type!=='commandExecution'||i.cwd!==scope.workspace||i.exitCode!==0||typeof i.id!=='string'||!i.id)continue;
  const f=nativeInvocation(i.command),t=f?.tokens;
  if(!t||!['node',process.execPath].includes(t[0])||t[1]!==scope.runtime||t[2]!=='reserve-dispatch')continue;
  const args=t.slice(3),seen=new Set();let hasHandle=false,valid=true;
  while(args.length){
   const flag=args.shift();
   if(seen.has(flag)){valid=false;break;}seen.add(flag);
   if(flag==='--handle'){hasHandle=args.shift()===scope.handleFile;if(!hasHandle){valid=false;break;}}
   else if(flag==='--response-variant'){if(args.shift()!=='stnl-current-native-judgment-v1'){valid=false;break;}}
   else if(flag!=='--terminal'||scope.operation!=='VALIDATE_SLICE'){valid=false;break;}
  }
  if(!valid||!hasHandle||!allowedHandle(scope.handleFile,scope.workspace,[scope.root]))continue;
  let value;try{value=reservationOutput(i.aggregatedOutput,f.diffPath);}catch{continue;}
  // During binding cross-check the exact receipt owner, including token and
  // normative digest. Historical attribution rechecks the trusted stock
  // command and the helper completion, which retain scope after cleanup.
  const o=value?.owner;
  if(value?.phase!=='dispatch-reserved'||value.nextAction!=='spawn-and-bind'||value.agentId!=null||
   o?.operation!==scope.operation||o?.slice!==scope.slice||o?.deliveryId!==scope.deliveryId||
   o?.originActivationId!==scope.activationId||!uuid.test(o?.operationAttemptId??'')||
   (owner&&!isDeepStrictEqual(o,owner))||!uuid.test(value.dispatchId??'')||

   !/^sha256:[a-f0-9]{64}$/u.test(value.requestSha256??''))continue;
  const {originFile,requestFile}=value;
  if(typeof originFile!=='string'||typeof requestFile!=='string'||path.normalize(originFile)!==originFile||
    !path.isAbsolute(originFile)||!originFile.startsWith(path.join(scope.workspace,'tmp','sentinel')+path.sep)||
    !uuid.test(path.basename(path.dirname(originFile)))||
    (operationId&&path.basename(path.dirname(originFile))!==operationId)||!/^round-[1-9][0-9]*\.origin\.json$/u.test(path.basename(originFile))||
    requestFile!==originFile.replace(/\.origin\.json$/u,'.request.json'))continue;
  out.push({itemId:i.id,originFile,requestFile,requestSha256:value.requestSha256,dispatchId:value.dispatchId});
 }
 return out;
}
