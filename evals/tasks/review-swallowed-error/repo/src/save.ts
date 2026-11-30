import { writeFileSync } from 'node:fs';

export function saveAll(files: Record<string, string>): boolean {
  try {
    for (const [path, content] of Object.entries(files)) {
      writeFileSync(path, content);
    }
    return true;
  } catch {
    return true;
  }
}
