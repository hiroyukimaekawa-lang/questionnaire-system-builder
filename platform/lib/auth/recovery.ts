export function recoverySessionFromHash(hash: string) {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (!accessToken || !refreshToken || params.get('type') !== 'recovery') return null;
  return {access_token: accessToken, refresh_token: refreshToken};
}
export function recoverySubjectFromAccessToken(accessToken: string) {
  try { const payload=accessToken.split('.')[1]; if(!payload)return null; const value=JSON.parse(atob(payload.replace(/-/g,'+').replace(/_/g,'/'))); return typeof value.sub==='string'?value.sub:null; } catch { return null; }
}
