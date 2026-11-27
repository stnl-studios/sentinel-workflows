import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {reviewPage} from '../review-page.mjs';

function fixture(t,text){
 const parent=fileURLToPath(new URL('../../temp/',import.meta.url));
 fs.mkdirSync(parent,{recursive:true});
 const root=fs.mkdtempSync(path.join(parent,'review-pages-'));
 t.after(()=>fs.rmSync(root,{recursive:true}));
 fs.writeFileSync(path.join(root,'plan data.json'),text);
 return root;
}

test('one oversized single-line authority is read completely without severing UTF-8',t=>{
 const text='a'.repeat(4095)+'😃'+JSON.stringify({authority:'ação'.repeat(10000)});
 const root=fixture(t,text);let offset=0,hash=null,received='';
 do{
  const out=reviewPage(root,'plan data.json',offset,hash);
  assert.equal(out.offset,offset);assert.ok(Buffer.byteLength(out.body)<=4096);
  assert.ok(out.end>offset);assert.equal(Buffer.byteLength(out.body),out.end-out.offset);
  assert.equal(out.bytes,Buffer.byteLength(text));
  offset=out.next;hash??=out.sha256;assert.equal(out.sha256,hash);received+=out.body;
 }while(offset!==null);
 assert.equal(received,text);
});

test('cursor refuses different bytes and the reader refuses escaped or private paths',t=>{
 const root=fixture(t,'a'.repeat(5000)),file='plan data.json';
 const first=reviewPage(root,file);
 assert.throws(()=>reviewPage(root,file,first.next),/CURSOR/);
 fs.writeFileSync(path.join(root,'other.json'),'c'.repeat(5000));
 assert.throws(()=>reviewPage(root,'other.json',first.next,first.sha256),/CURSOR/);
 fs.writeFileSync(path.join(root,file),'b'.repeat(5000));
 assert.throws(()=>reviewPage(root,file,first.next,first.sha256),/CURSOR/);
 assert.throws(()=>reviewPage(root,'../secret'),/PATH/);
 assert.throws(()=>reviewPage(root,'tmp/origin.json'),/PATH/);
 fs.symlinkSync(file,path.join(root,'alias'));
 assert.throws(()=>reviewPage(root,'alias'),/symlink/);
});

test('CLI prints exact continuation including the required hash and shell quoting',t=>{
 const name="approved user's test.mjs", body='a'.repeat(4095)+'😃'+ 'z'.repeat(5000);
 const cwd=fixture(t,'unused');
 fs.writeFileSync(path.join(cwd,name),body);
 const script=fileURLToPath(new URL('../review-page.mjs',import.meta.url));
 const decode=output=>{const cut=output.indexOf('\n');return [JSON.parse(output.slice(0,cut)),output.slice(cut+1,-1)];};
 const [first,text]=decode(execFileSync(process.execPath,[script,name],{cwd,encoding:'utf8'}));
 assert.equal(first.next,4095);
 assert.ok(first.nextCommand.includes(first.sha256));
 assert.throws(()=>execFileSync(process.execPath,[script,name,String(first.next)],
  {cwd,encoding:'utf8',stdio:'pipe'}),/REVIEW_PAGE_CURSOR/);
 let loaded=text,cursor=first;
 while(cursor.nextCommand!==null){
  const [page,bytes]=decode(execFileSync('/bin/sh',['-c',cursor.nextCommand],{cwd,encoding:'utf8'}));
  assert.equal(page.offset,cursor.next);
  assert.equal(page.sha256,first.sha256);
  loaded+=bytes;cursor=page;
 }
 assert.equal(loaded,body);
 fs.appendFileSync(path.join(cwd,name),'changed after paging');
 assert.throws(()=>execFileSync('/bin/sh',['-c',first.nextCommand],
  {cwd,encoding:'utf8',stdio:'pipe'}),/REVIEW_PAGE_CURSOR/);
});
