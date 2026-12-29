import type {Response} from 'express';
export type IdeEvent={id:number;at:string;type:string;projectId?:string;sessionId?:string;[key:string]:unknown};
export class EventHub {
 private sequence=0;history:IdeEvent[]=[];private clients=new Set<{res:Response;projectId?:string}>();
 emit(event:Omit<IdeEvent,'id'|'at'>){const full={...event,id:++this.sequence,at:new Date().toISOString()} as IdeEvent;this.history.push(full);if(this.history.length>1500)this.history.shift();for(const c of this.clients)if(!c.projectId||c.projectId===full.projectId)this.write(c.res,full);return full;}
 private write(res:Response,event:IdeEvent){res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);}
 connect(res:Response,projectId?:string,lastId=0){res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-cache, no-transform');res.setHeader('Connection','keep-alive');res.flushHeaders();res.write(': connected\n\n');const client={res,projectId};this.clients.add(client);for(const event of this.history)if(event.id>lastId&&(!projectId||event.projectId===projectId))this.write(res,event);const timer=setInterval(()=>res.write(': heartbeat\n\n'),15000);timer.unref();res.on('close',()=>{clearInterval(timer);this.clients.delete(client);});}
 close(){for(const c of this.clients)c.res.end();this.clients.clear();}
}
