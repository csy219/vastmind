export function createSigintHandler(o: { onGraceful: () => void; onForce: () => void }): () => void {
  let presses = 0;
  return () => {
    presses++;
    if (presses === 1) o.onGraceful();
    else o.onForce();
  };
}
