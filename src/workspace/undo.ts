import { rmSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { atomicWrite } from '../tools/fsutil.js';
import { resolveSafe } from './safePath.js';
import type { Shadow } from './shadow.js';

export interface UndoItem {
  path: string;
  action: 'restore' | 'delete';
}
export interface UndoPlan {
  items: UndoItem[];
  conflicts: Array<{ path: string; reason: string }>;
  alreadyReverted: string[];
}

export async function planUndo(
  shadow: Shadow, root: string, baseline: string, end: string, force: boolean,
): Promise<UndoPlan> {
  const plan: UndoPlan = { items: [], conflicts: [], alreadyReverted: [] };

  for (const ch of await shadow.changes(baseline, end)) {
    let abs: string;
    try {
      abs = resolveSafe(root, ch.path);
    } catch {
      plan.conflicts.push({ path: ch.path, reason: '路径越出工作区，已跳过' });
      continue;
    }
    const current = await shadow.fileOid(abs);
    const baseOid = ch.status === 'A' ? null : await shadow.blobAt(baseline, ch.path);
    const endOid = ch.status === 'D' ? null : await shadow.blobAt(end, ch.path);

    if (current === baseOid) { plan.alreadyReverted.push(ch.path); continue; }
    if (!force && current !== endOid) {
      plan.conflicts.push({ path: ch.path, reason: '会话结束后它又被改过，已跳过（--force 可强制还原）' });
      continue;
    }
    plan.items.push({ path: ch.path, action: ch.status === 'A' ? 'delete' : 'restore' });
  }
  return plan;
}

function removeEmptyParents(file: string, root: string): void {
  let dir = path.dirname(file);
  while (dir !== root && dir.startsWith(root)) {
    try { rmdirSync(dir); } catch { return; } // 非空就停
    dir = path.dirname(dir);
  }
}

export async function applyUndo(shadow: Shadow, root: string, baseline: string, plan: UndoPlan): Promise<void> {
  for (const it of plan.items) {
    const abs = resolveSafe(root, it.path);
    if (it.action === 'delete') {
      rmSync(abs, { force: true });
      removeEmptyParents(abs, root);
    } else {
      const oid = await shadow.blobAt(baseline, it.path);
      if (oid) atomicWrite(abs, await shadow.readBlob(oid));
    }
  }
}
