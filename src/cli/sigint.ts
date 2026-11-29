export function createSigintHandler(o: { onGraceful: () => void; onForce: () => void }): () => void {
  let presses = 0;
  return () => {
    presses++;
    if (presses === 1) o.onGraceful();
    else o.onForce();
  };
}

/** 交互模式：任务运行时和空闲时的 Ctrl+C 含义不同。 */
export function createReplSigint(o: {
  onIdleFirst: () => void;
  onIdleExit: () => void;
  onTaskGraceful: () => void;
  onTaskForce: () => void;
}) {
  let running = false;
  let taskPresses = 0;
  let idlePresses = 0;
  return {
    startTask(): void { running = true; taskPresses = 0; },
    endTask(): void { running = false; idlePresses = 0; },
    onInput(): void { idlePresses = 0; },
    onSigint(): void {
      if (running) {
        taskPresses++;
        if (taskPresses === 1) o.onTaskGraceful();
        else o.onTaskForce();
      } else {
        idlePresses++;
        if (idlePresses === 1) o.onIdleFirst();
        else o.onIdleExit();
      }
    },
  };
}
