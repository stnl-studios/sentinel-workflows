import fsSync from 'node:fs';
import path from 'node:path';

// Deliberately narrower than shell grammar. No evaluation, escapes, expansion or operators.
export function literalTokens(command){
 if(typeof command!=='string'||/[\r\n;$|&<>`\\*?\[\]{}~]/.test(command))return null;
 const shell=/^\/bin\/(?:zsh|bash|sh) -lc (["'])(.*)\1$/.exec(command);if(shell)command=shell[2];
 const tokens=[];let token='',quote=null,started=false;
 for(const c of command){if(quote){if(c===quote)quote=null;else token+=c;started=true;}else if(c==='"'||c==="'"){quote=c;started=true;}else if(/\s/.test(c)){if(started){tokens.push(token);token='';started=false;}}else{token+=c;started=true;}}
 if(quote)return null;if(started)tokens.push(token);return tokens;
}
export function allowedHandle(handle,cwd,authorizedTempRoots=[]){
 if(typeof handle!=='string'||handle.split('/').includes('..'))return false;
 const target=path.resolve(cwd,handle),roots=[cwd,...authorizedTempRoots];
 if(!roots.some(root=>path.isAbsolute(root)&&target.startsWith(path.resolve(root)+path.sep)))return false;
 let at=path.parse(target).root;for(const part of target.slice(at.length).split(path.sep)){at=path.join(at,part);try{if(fsSync.lstatSync(at).isSymbolicLink())return false;}catch(e){if(e.code!=='ENOENT')return false;break;}}
 return true;
}

// The native command still has to be the final literal command. Recognize only
// the fixed read-only diff prefix seen in transport, not general shell syntax.
export function nativeInvocation(command){
 const direct=literalTokens(command);
 if(direct)return {tokens:direct,diffPath:null};
 if(typeof command!=='string')return null;
 const wrapped=/^\/bin\/(?:zsh|bash|sh) -lc (["'])([^\r\n]+)\1$/.exec(command);
 const body=wrapped?.[2]??command;
 const m=/^git diff -- ([A-Za-z0-9_.][A-Za-z0-9_./-]*) && (.+)$/.exec(body);
 if(!m||m[1].split('/').some(p=>!p||p==='.'||p==='..'))return null;
 const tokens=literalTokens(m[2]);
 return tokens?.[2]==='reserve-dispatch'?{tokens,diffPath:m[1]}:null;
}
export function reservationOutput(output,diffPath){
 if(!diffPath)return JSON.parse(output);
 if(typeof output!=='string'||output.includes('\r'))return null;
 const lines=output.trimEnd().split('\n'),last=lines.pop();
 if(lines.length&&(lines[0]!==`diff --git a/${diffPath} b/${diffPath}`||
  lines.slice(1).some(line=>!line.startsWith(' ')&&!/^[-+@]/.test(line)&&
   !/^index [0-9a-f]+\.\.[0-9a-f]+(?: [0-7]+)?$/.test(line)&&line!=='\\ No newline at end of file')))return null;
 if(!last?.startsWith('{')||!last.endsWith('}'))return null;
 return JSON.parse(last);
}
