// What Caman calls the two people of the house, by their place in ALLOWED_CHAT_IDS
// (the owner comes first). Telegram names are not used for them: they are not what
// the family says, and do not tell "anh" from "chị".
const NAMES = ['anh Red', 'chị Mèo'];

export function callName(user: { id: number; first_name?: string } | undefined, allowedCsv: string): string {
  if (!user) return '';
  // Groups (negative ids) may be on the list too.
  const people = allowedCsv.split(',').map(s => s.trim()).filter(s => s && !s.startsWith('-'));
  return NAMES[people.indexOf(String(user.id))] ?? user.first_name ?? '';
}
