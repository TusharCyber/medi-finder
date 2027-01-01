export function toBffDownloadUrl(
  backendUrl: string | undefined | null,
  isAdmin = false
): string | null {
  if (!backendUrl) return null;
  const cleaned = backendUrl.replace(/^\/api\//, '');
  const base = `/api/bff/${cleaned}`;
  return isAdmin ? `${base}?portal=admin` : base;
}
