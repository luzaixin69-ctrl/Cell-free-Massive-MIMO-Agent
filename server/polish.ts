import {scanTex} from './core.ts';
export function protectPolish(text:string){
 if(text.includes('⟦CFLOCK:'))throw Error('原文包含保留占位符，请先移除。');
 const values:string[]=[];const lock=(value:string)=>{const id=values.push(value)-1;return `⟦CFLOCK:${id}⟧`;};
 const masked=scanTex(text).map(p=>p.kind!=='body'?lock(p.text):p.text.replace(/\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:\s*(?:dBm?|GHz|MHz|kHz|bps\/Hz|mW|W|ms|Hz))?|Cell[- ]free|Massive MIMO|STAR-RISs?|RISs?|SWIPT|MIMO|CSI|SINR|SNR|MMSE|WMMSE|TDD|FDD|APs?|UEs?|MAs?|FPAs?|QoS|RF|EH|PS|BCD|SCA|SDR|SOCP|KKT|only|at least|at most|assuming|under|may|must|can|cannot|iff|if and only if|asymptotically|approximately|convex|non-convex|lower bound|upper bound|optimal|suboptimal)\b|仅|至少|至多|假设|条件下|可能|必须|不能|当且仅当|渐近|近似|凸|非凸|下界|上界|最优|次优/gi,lock)).join('');
 return {masked,values};
}
export function restorePolish(output:string,values:string[]){
 const ids=[...output.matchAll(/⟦CFLOCK:(\d+)⟧/g)].map(m=>Number(m[1]));
 if(ids.length!==values.length||ids.some((id,i)=>id!==i)||output.replace(/⟦CFLOCK:\d+⟧/g,'').includes('⟦CFLOCK:'))throw Error('润色保护失败：公式、数字或技术限定词的占位符数量或顺序发生变化；未写入工作副本。');
 return output.replace(/⟦CFLOCK:(\d+)⟧/g,(_,id)=>values[Number(id)]);
}
