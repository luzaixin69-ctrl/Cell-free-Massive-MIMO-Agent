import {mkdirSync,existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {diffLines} from 'diff';
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export class WorkStore {
 constructor(public root:string){mkdirSync(root,{recursive:true});mkdirSync(join(root,'snapshots'),{recursive:true});}
 read(){return existsSync(join(this.root,'working.tex'))?readFileSync(join(this.root,'working.tex'),'utf8'):'';}
 propose(text:string,kind:string){const before=this.read();return {id:randomUUID(),baseHash:hash(before),text,kind,diff:diffLines(before,text)};}
 apply(p:{text:string;baseHash:string;kind:string}){const before=this.read();if(hash(before)!==p.baseHash)throw Error('工作副本已变化，请重新预览差异。');const id=Date.now()+'-'+randomUUID();writeFileSync(join(this.root,'snapshots',id+'.tex'),before);const temp=join(this.root,'working.tmp');writeFileSync(temp,p.text);renameSync(temp,join(this.root,'working.tex'));return {snapshot:id,hash:hash(p.text)};}
}
