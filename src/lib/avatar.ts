const AVATAR_PALETTES = [
  { bg: 'rgba(56, 189, 248, 0.16)', fg: '#7dd3fc', border: 'rgba(56, 189, 248, 0.28)' },
  { bg: 'rgba(129, 140, 248, 0.16)', fg: '#a5b4fc', border: 'rgba(129, 140, 248, 0.28)' },
  { bg: 'rgba(52, 211, 153, 0.15)', fg: '#6ee7b7', border: 'rgba(52, 211, 153, 0.26)' },
  { bg: 'rgba(251, 191, 36, 0.14)', fg: '#fcd34d', border: 'rgba(251, 191, 36, 0.25)' },
  { bg: 'rgba(244, 114, 182, 0.15)', fg: '#f9a8d4', border: 'rgba(244, 114, 182, 0.26)' },
  { bg: 'rgba(167, 139, 250, 0.16)', fg: '#c4b5fd', border: 'rgba(167, 139, 250, 0.28)' },
  { bg: 'rgba(45, 212, 191, 0.15)', fg: '#5eead4', border: 'rgba(45, 212, 191, 0.26)' },
];

export function getAvatarStyle(chatId: string) {
  let hash = 0;
  for (let i = 0; i < chatId.length; i += 1) {
    hash = (hash * 31 + chatId.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % AVATAR_PALETTES.length;
  return AVATAR_PALETTES[index];
}

export function getInitials(title: string): string {
  const cleaned = title
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, '')
    .trim();
  if (!cleaned) {
    const firstChar = Array.from(title.trim())[0];
    return firstChar || '?';
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const a = Array.from(parts[0])[0] ?? '';
    const b = Array.from(parts[1])[0] ?? '';
    return `${a}${b}`.toUpperCase();
  }
  return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
}
