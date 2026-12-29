import {diffLines} from 'diff';
export type Scope = 'body'|'math'|'all';
export type Piece = {text:string; kind:'body'|'math'|'protected';start:number};
// A conservative scanner: command names and semantic arguments are never replaced.
export function scanTex(text:string):Piece[]{
  const out:Piece[]=[]; let i=0, math=false, envMath=false;
  const push=(start:number,end:number,kind:Piece['kind'])=>out.push({text:text.slice(start,end),kind,start});
  const groupEnd=(at:number)=>{let depth=0;for(let j=at;j<text.length;j++){if(text[j]==='\\'){j++;continue;}if(text[j]==='{')depth++;if(text[j]==='}'&&--depth===0)return j+1;}return text.length;};
  while(i<text.length){const start=i;
    if(text[i]==='%'){let end=text.indexOf('\n',i);if(end<0)end=text.length;push(i,end,'protected');i=end;continue;}
    if(text[i]==='\\'){
      const match=/^\\([a-zA-Z@]+\*?|.)/.exec(text.slice(i));const cmd=match?.[1]||''; i+=match?.[0].length||1;
      if(['(','[',')',']'].includes(cmd)){math=cmd==='('||cmd==='[';push(start,i,'protected');continue;}
      if(/^(begin|end)$/.test(cmd)){const arg=/^\{([^}]+)\}/.exec(text.slice(i));if(arg){i+=arg[0].length;if(cmd==='begin'&&/^(verbatim|Verbatim|lstlisting|minted)\*?$/.test(arg[1])){const endToken=`\\end{${arg[1]}}`;const end=text.indexOf(endToken,i);i=end<0?text.length:end+endToken.length;}if(/^(equation|align|alignat|gather|multline|displaymath|math|eqnarray|flalign|IEEEeqnarray|subequations|split|cases)\*?$/.test(arg[1]))envMath=cmd==='begin';}push(start,i,'protected');continue;}
      if(/^(cite\w*|ref|eqref|pageref|autoref|cref|Cref|nameref|hyperref|label|url|href|path|includegraphics|input|include|bibliography|bibliographystyle|addbibresource|documentclass|usepackage|newcommand|renewcommand|providecommand|DeclareMathOperator|def|verb|lstinline|acro|ac|acs|acl|acf|gls|glspl)\*?$/.test(cmd)){
        if(cmd==='verb'||cmd==='verb*'||cmd==='lstinline'){const sep=text[i++];const end=text.indexOf(sep,i);i=end<0?text.length:end+1;}
        else {while(i<text.length){while(/\s/.test(text[i]||'')&&text[i]!== '\n')i++;if(text[i]==='['){const end=text.indexOf(']',i);i=end<0?text.length:end+1;}else if(text[i]==='{')i=groupEnd(i);else break;}}
      }
      push(start,i,'protected');continue;
    }
    if(text[i]==='$'){i+=text[i+1]==='$'?2:1;math=!math;push(start,i,'protected');continue;}
    // Keep plain paths intact even when they do not appear inside a command.
    const path=/^(?:[A-Za-z]:[\\/]|(?:\.\.?[\\/])|(?:[\w.-]+\/))[^\s{}$]+/.exec(text.slice(i));
    if(path){i+=path[0].length;push(start,i,'protected');continue;}
    i++;while(i<text.length&&!/[\\%$]/.test(text[i])&&!/^(?:[A-Za-z]:[\\/]|\.\.?[\\/]|[\w.-]+\/)/.test(text.slice(i)))i++;
    push(start,i,math||envMath?'math':'body');
  }return out;
}
export function replaceTex(text:string,from:string,to:string,scope:Scope){
  if(!from||from.length>200||to.length>1000)throw Error('请输入有效的术语，原词最多 200 字符。');
  if(!['body','math','all'].includes(scope))throw Error('替换范围无效。');
  // A replacement must not introduce TeX commands/delimiters into an unprotected piece.
  if(/[\\{}$%]/.test(to))throw Error('替换词不能包含 LaTeX 命令、花括号、美元或注释符号。');
  let count=0;const result=scanTex(text).map(p=>{if(p.kind==='protected'||(scope!=='all'&&p.kind!==scope))return p.text;const hits=p.text.split(from);count+=hits.length-1;return hits.join(to);}).join('');
  return {text:result,count,diff:diffLines(text,result)};
}
export function checks(tex:string,bib:string){
 const issues:{line:number;type:string;message:string}[]=[];
 const keys=new Set([...bib.matchAll(/@\w+\s*\{\s*([^,\s]+)/g)].map(m=>m[1]));
 const labels=new Map<string,number>();
 const cleaned=tex.split('\n').map(l=>l.replace(/(?<!\\)%.*$/,'')).join('\n');
 const line=(at:number)=>cleaned.slice(0,at).split('\n').length;
 for(const m of cleaned.matchAll(/\\label\{([^}]+)\}/g)){if(labels.has(m[1]))issues.push({line:line(m.index!),type:'重复标签',message:m[1]});labels.set(m[1],line(m.index!));}
 for(const m of cleaned.matchAll(/\\(?:cite\w*|ref|eqref|pageref|autoref|cref|Cref)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g)){for(const k of m[1].split(',').map(s=>s.trim()))if(!(/\\cite/.test(m[0])?keys.has(k):labels.has(k)))issues.push({line:line(m.index!),type:/\\cite/.test(m[0])?'缺失引用':'未定义交叉引用',message:k});}
 const body=scanTex(cleaned).filter(p=>p.kind==='body').map(p=>p.text).join('');
 for(const term of ['MIMO','CSI','SINR','SE','AP','UE','TDD','MMSE']){const m=new RegExp(`\\b${term}\\b`).exec(body);if(m&&!new RegExp(`[A-Za-z][A-Za-z -]{4,}\\s*\\(${term}\\)`).test(body.slice(0,m.index+term.length+1)))issues.push({line:1,type:'缩写复核',message:`${term}：未检测到首次英文全称定义（启发式，请人工复核）`});}
 return issues;
}
export type Source={id:string;name:string;text:string;created:string;kind:string};
export type Hit={sourceId:string;name:string;line:number;endLine:number;text:string;score:number};
export function search(sources:Source[],query:string):Hit[]{
 const tokens=[...new Set(query.toLowerCase().match(/[a-z0-9-]+|[\u4e00-\u9fff]{1,2}/g)||[])];if(!tokens.length)return [];
 const hits:Hit[]=[];
 for(const s of sources){const lines=s.text.split('\n');for(let i=0;i<lines.length;i+=6){const text=lines.slice(i,i+10).join('\n');const lower=text.toLowerCase();let score=0;for(const t of tokens){const n=lower.split(t).length-1;score+=n?1+Math.log(n):0;}if(score)hits.push({sourceId:s.id,name:s.name,line:i+1,endLine:Math.min(i+10,lines.length),text,score});}}
 return hits.sort((a,b)=>b.score-a.score).slice(0,12);
}
