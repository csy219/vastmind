import type { AgentEvent } from '../core/events.js';
import type { Message } from '../model/types.js';
import type { Store } from './store.js';

export function createRecorder(store: Store, sessionId: string) {
  return {
    onMessage: (m: Message): void => store.appendMessage(sessionId, m),
    onStep: (steps: number): void => store.setSteps(sessionId, steps),
    onProgress: (p: { steps: number; elapsedMs: number }): void => store.setProgress(sessionId, p),
    onEvent: (e: AgentEvent): void => {
      if (e.type === 'text_delta' || e.type === 'thinking') return; // 逐字的片段不入库，完整文字已在消息里，否则一次回答会写几百行
      store.appendEvent(sessionId, e);
      if (e.type === 'run_finished') {
        store.finishSession(sessionId, {
          status: e.status, summary: e.summary, steps: e.steps, usage: e.usage, elapsedMs: e.elapsedMs,
        });
      }
    },
  };
}
