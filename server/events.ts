import type {Request, Response} from 'express';

export type IdeEvent = {
  id: number;
  at: string;
  type: string;
  projectId?: string;
  sessionId?: string;
  [key: string]: unknown;
};

type SseClient = {
  res: Response;
  projectId?: string;
};

export class EventHub {
  // Start monotonic IDs from epoch-based watermark so restarts never collide with persisted event IDs
  private sequence = Date.now() * 100;
  history: IdeEvent[] = [];
  private clients = new Set<SseClient>();

  seedSequence(minId: number) {
    if (Number.isFinite(minId) && minId > this.sequence) {
      this.sequence = Math.floor(minId);
    }
  }

  forgetSession(projectId: string, sessionId: string) {
    this.history = this.history.filter((e) => e.projectId !== projectId || e.sessionId !== sessionId);
    this.emit({type: 'session-deleted', projectId, sessionId});
  }

  emit(event: Omit<IdeEvent, 'id' | 'at'>) {
    const full = {...event, id: ++this.sequence, at: new Date().toISOString()} as IdeEvent;
    this.history.push(full);
    if (this.history.length > 1500) this.history.shift();
    for (const c of [...this.clients]) {
      if (!c.projectId || c.projectId === full.projectId) {
        this.safeWrite(c, `id: ${full.id}\ndata: ${JSON.stringify(full)}\n\n`);
      }
    }
    return full;
  }

  accountChanged() {
    // A project-independent invalidation, with no payload or replay history.
    for (const client of this.clients) this.safeWrite(client, 'event: account-changed\ndata: {}\n\n');
  }

  private safeWrite(client: SseClient, chunk: string) {
    const {res} = client;
    if (res.writableEnded || res.destroyed) {
      this.clients.delete(client);
      return;
    }
    try {
      res.write(chunk);
    } catch {
      this.clients.delete(client);
    }
  }

  connect(res: Response, projectId?: string, lastId = 0, req?: Request) {
    try {
      req?.socket?.setNoDelay(true);
      req?.socket?.setKeepAlive(true, 15000);
    } catch {
      // ignore if mock socket does not support TCP options
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const client: SseClient = {res, projectId};
    this.clients.add(client);
    this.safeWrite(client, ': connected\n\n');

    for (const event of this.history) {
      if (event.id > lastId && (!projectId || event.projectId === projectId)) {
        this.safeWrite(client, `id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
      }
    }

    const timer = setInterval(() => {
      this.safeWrite(client, ': heartbeat\n\n');
    }, 15000);
    timer.unref();

    const cleanup = () => {
      clearInterval(timer);
      this.clients.delete(client);
    };
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  close() {
    for (const c of [...this.clients]) {
      try {
        c.res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
