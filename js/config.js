// ══════════════════════════════════════════
// SUPABASE CONFIG
// ══════════════════════════════════════════
export const SUPABASE_URL  = 'https://wxpydmganondhvlwcimz.supabase.co';
// Supabase publishable 키 (예전 anon JWT 키는 2027년 초 폐지 예정). 웹에 공개돼도 되는 키.
export const SUPABASE_ANON = 'sb_publishable_OO8eVfyg0HssQRXj4mc3kQ_AttDvTK6';

export const LOCAL_KEY_LIVE = 'qp_local_live';
export const LOCAL_KEY_SYNCED = 'qp_local_synced';
export const LOCAL_KEY_BACKUP = 'qp_local_backup';
export const OLD_LOCAL_KEY = 'inkcanvas_local_v2';
export const SNAP = 20;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
export const UNDO_LIMIT = 30;
export const MIN_DRAW = {
  memo:        { w: 160, h: 100 },
  sketch:      { w: 200, h: 140 },
  spreadsheet: { w: 240, h: 160 },
  image:       { w: 160, h: 120 },
};
