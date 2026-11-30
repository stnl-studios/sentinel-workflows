import fs from 'node:fs';
import {confined,digest,sha256,treeHashes} from './core.mjs';

export function trajectoryProductHashes(workspace){
 const product={};
 for(const name of ['src','test']){
  const root=confined(workspace,name);
  if(fs.existsSync(root))for(const [key,hash] of Object.entries(treeHashes(root)))product[name+'/'+key]=hash;
 }
 for(const name of ['package.json','README.md']){
  const file=confined(workspace,name);
  if(fs.existsSync(file))product[name]=sha256(fs.readFileSync(file));
 }
 return product;
}

// Use the same observations for fresh turns and later read-only recovery.
export function semanticFingerprint(workspace,authority){
 const l=authority.lifecycle?.output,c=authority.current?.output;
 const semantics={lifecycle:l?.lifecycle_status??null,execution:l?.execution_state??null,
  lifecycleExit:authority.lifecycle?.exitCode??null,currentExit:authority.current?.exitCode??null,
  state:c?.state??null,code:c?.code??null,activationId:c?.activationId??null,handoff:c?.normalHandoff??null};
 return digest({specPath:authority.specPath??null,semantics,product:trajectoryProductHashes(workspace)});
}
