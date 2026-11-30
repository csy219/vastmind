export interface User { name: string; role: string; logins: number }

function formatLine(u: User): string {
  return u.name.padEnd(12) + '|' + u.role.padEnd(8) + '|' + String(u.logins).padStart(4);
}

export function formatUser(u: User): string {
  return formatLine(u);
}

export function formatAdmin(u: User): string {
  return formatLine(u) + '|*';
}
