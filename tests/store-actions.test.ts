import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRedactor } from '../src/storage/redact.js';
import { Store } from '../src/storage/store.js';
import { pidAlive } from '../src/workspace/lock.js';

let dir: string, store: Store;
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'vm-act-')));
  store = Store.open(path.join(dir, 'v.db'), createRedactor(['sk-live-secret-value-1']));
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const mk = () => store.createSession({ workspaceRoot: '/ws', task: 't', mode: 'default' });
const act = (sid: string, tool: string, input: unknown, callId = 'c1') =>
  store.startAction({ sessionId: sid, callId, tool, input, preHash: null, expectHash: null });

describe('动作与回执', () => {
  it('先登记为 running，完成后变 done，检查回执在同一个事务里写入', () => {
    const sid = mk();
    const a = act(sid, 'run', { command: 'npm test' });
    expect(store.actionsOf(sid)[0]).toMatchObject({ state: 'running', call_id: 'c1' });
    store.setActionPid(a, 4242);
    store.finishAction(a, {
      status: 'ok', summary: 'exit=0', exitCode: 0,
      receipt: { command: 'npm test', fingerprintBefore: 'T1', fingerprint: 'T2' },
    });
    expect(store.actionsOf(sid)[0]).toMatchObject({ state: 'done', result_status: 'ok', pid: 4242 });
    expect(store.latestOkReceipt(sid)).toEqual({ command: 'npm test', fingerprint: 'T2' });
  });

  it('失败的检查不算有效回执', () => {
    const sid = mk();
    const a = act(sid, 'run', { command: 'npm test' });
    store.finishAction(a, {
      status: 'error', summary: 'exit=1', exitCode: 1,
      receipt: { command: 'npm test', fingerprintBefore: 'T1', fingerprint: 'T1' },
    });
    expect(store.latestOkReceipt(sid)).toBeUndefined();
  });

  it('changedPaths 只算已完成的写入类动作，并去重', () => {
    const sid = mk();
    const done = (callId: string, tool: string, p: string) => {
      const a = act(sid, tool, { path: p }, callId);
      store.finishAction(a, { status: 'ok', summary: 'ok' });
    };
    done('c1', 'patch', 'a.ts');
    done('c2', 'patch', 'a.ts');
    done('c3', 'write', 'b.ts');
    done('c4', 'read', 'c.ts');
    act(sid, 'patch', { path: 'd.ts' }, 'c5'); // 还在 running，不算
    expect(store.changedPaths(sid).sort()).toEqual(['a.ts', 'b.ts']);
  });

  it('持有者进程已退出的 running 会话变成 interrupted，仍在运行的不动', () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid!;
    const a = mk();
    const b = mk();
    store.claimSession(a, dead);
    store.claimSession(b, process.pid);
    expect(store.reapInterrupted(pidAlive)).toBe(1);
    expect(store.getSession(a)!.status).toBe('interrupted');
    expect(store.getSession(b)!.status).toBe('running');
  });

  it('动作输入里的密钥落库前被脱敏', () => {
    const sid = mk();
    act(sid, 'run', { command: 'curl -H "k: sk-live-secret-value-1"' });
    expect(JSON.stringify(store.actionsOf(sid))).not.toContain('sk-live-secret-value-1');
  });
});
