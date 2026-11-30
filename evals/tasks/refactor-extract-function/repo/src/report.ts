export interface User { name: string; role: string; logins: number }

export function formatUser(u: User): string {
  const name = u.name.padEnd(12);
  const role = u.role.padEnd(8);
  return name + '|' + role + '|' + String(u.logins).padStart(4);
}

export function formatAdmin(u: User): string {
  const name = u.name.padEnd(12);
  const role = u.role.padEnd(8);
  return name + '|' + role + '|' + String(u.logins).padStart(4) + '|*';
}
