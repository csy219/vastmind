export interface User {
  id: number;
  profile?: { name?: string; nick?: string };
}

export function displayName(u: User): string {
  return u.profile?.nick ?? u.profile?.name ?? '匿名';
}
