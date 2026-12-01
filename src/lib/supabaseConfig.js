// 前端与发布预检共用。anon key 可以使用旧版 JWT 或新版公开密钥。
export function hasSupabaseConfig(url, key) {
  const present = value => Boolean(value?.trim() && !value.trim().startsWith('YOUR_SUPABASE_'))
  if (!present(url) || !present(key)) return false
  try { return ['https:', 'http:'].includes(new URL(url).protocol) } catch { return false }
}
