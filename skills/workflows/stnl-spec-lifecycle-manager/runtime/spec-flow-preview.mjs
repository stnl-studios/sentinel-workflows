#!/usr/bin/env node
import path from 'node:path';
import {captureMacro,inspectMacro,presentationPaths,readFlowJson,specHtml,specRoot} from './flow-preview.mjs';
import {readinessSnapshot} from './lib/readiness-result.mjs';
import {resolveExecutionFilesystemRoots} from './lib/execution-publication.mjs';

try {
 const [spec,input,...extra]=process.argv.slice(2);
 if(!spec||!input||extra.length)throw new Error('usage: spec-flow-preview.mjs SPEC MAP_INPUT_JSON');
 const root=specRoot(spec), before=readinessSnapshot(root);
 const roots=await resolveExecutionFilesystemRoots({specRoot:root,executionRoot:path.join(root,'execution')});
 const record=captureMacro(spec,readFlowJson(input),roots.productRoot);
 const view=inspectMacro(spec,record,roots.productRoot);
 if(!view.current||JSON.stringify(before)!==JSON.stringify(readinessSnapshot(root)))
  throw new Error('source changed during SPEC preview');
 process.stdout.write(JSON.stringify({output:presentationPaths(roots),record,html:specHtml(view)})+'\n');
} catch(error) {
 process.stderr.write('SPEC flow preview unavailable: '+error.message+'\n');
 process.exitCode=1;
}
