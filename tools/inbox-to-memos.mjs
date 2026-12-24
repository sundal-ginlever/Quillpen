#!/usr/bin/env node
// ══════════════════════════════════════════
// Quillpen 임시메모장(q_inbox) → Memos 옮기기
//
// 맥미니(Tailscale 안, Memos와 같은 기기)에서 pm2로 돌린다.
//   node tools/inbox-to-memos.mjs          # INTERVAL_SEC마다 반복
//   node tools/inbox-to-memos.mjs --once   # 한 번만
//   node tools/inbox-to-memos.mjs --dry    # 옮기지 않고 무엇을 옮길지만 출력
//
// 환경변수 (같은 폴더의 .env 또는 pm2 env):
//   SUPABASE_URL               https://<project>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  Supabase → Settings → API Keys의 secret 키(sb_secret_..., 권장) 또는 예전 service_role 키 (절대 웹에 넣지 말 것)
//   MEMOS_URL                  http://127.0.0.1:5230
//   MEMOS_TOKEN                Memos 설정 → 내 계정 → 액세스 토큰
//   QUILLPEN_USER_EMAIL        옮길 Quillpen 계정 이메일 (또는 QUILLPEN_USER_ID에 Supabase 사용자 UID)
//                              — 이 계정의 메모만 옮긴다. 다른 사람이 가입해 쓴 메모는 건드리지 않음
//   MEMOS_TAG                  (선택) 붙일 태그, 기본 quillpen. 빈 값이면 안 붙임
//   MEMOS_VISIBILITY           (선택) PRIVATE(기본) | PROTECTED | PUBLIC
//   INTERVAL_SEC               (선택) 기본 120
//
// 안전장치: Memos에 만든 메모의 q_inbox id를 STATE_FILE에 적어 두고, Supabase 삭제가
// 실패해도 다음 회차에 같은 메모를 또 만들지 않는다.
// ══════════════════════════════════════════
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
loadDotEnv(join(here, '.env'));

const args = new Set(process.argv.slice(2));
const ONCE = args.has('--once') || args.has('--dry');
const DRY = args.has('--dry');

const SUPABASE_URL = need('SUPABASE_URL').replace(/\/+$/, '');
const SERVICE_KEY = need('SUPABASE_SERVICE_ROLE_KEY');
const MEMOS_URL = (process.env.MEMOS_URL || 'http://127.0.0.1:5230').replace(/\/+$/, '');
const MEMOS_TOKEN = need('MEMOS_TOKEN');
const TAG = process.env.MEMOS_TAG ?? 'quillpen';
const VISIBILITY = process.env.MEMOS_VISIBILITY || 'PRIVATE';
const INTERVAL = Math.max(30, Number(process.env.INTERVAL_SEC) || 120) * 1000;
const USER_EMAIL = (process.env.QUILLPEN_USER_EMAIL || '').trim().toLowerCase();
let userId = (process.env.QUILLPEN_USER_ID || '').trim();
if (!userId && !USER_EMAIL) { console.error('[inbox] QUILLPEN_USER_EMAIL 또는 QUILLPEN_USER_ID가 필요합니다'); process.exit(1); }
const STATE_FILE = process.env.STATE_FILE || join(here, '.inbox-moved.json');

function need(k) {
  const v = process.env[k];
  if (!v) { console.error(`[inbox] ${k} 환경변수가 없습니다`); process.exit(1); }
  return v;
}

function loadDotEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

function loadState() {
  try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(s) {
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

// 새 secret 키(sb_secret_...)는 JWT가 아니라 apikey 헤더로만 보낸다. 예전 service_role(JWT)은 둘 다.
const sbHeaders = SERVICE_KEY.startsWith('sb_')
  ? { apikey: SERVICE_KEY }
  : { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

async function resolveUserId() {
  if (userId) return userId;
  for (let page = 1; page <= 20; page++) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=100`, { headers: sbHeaders });
    if (!r.ok) throw new Error(`Supabase 사용자 조회 실패 ${r.status}: ${await r.text()}`);
    const j = await r.json();
    const users = j.users || [];
    const hit = users.find(u => (u.email || '').toLowerCase() === USER_EMAIL);
    if (hit) { userId = hit.id; console.log(`[inbox] ${USER_EMAIL} → ${userId}`); return userId; }
    if (users.length < 100) break;
  }
  throw new Error(`Quillpen 계정을 찾지 못했습니다: ${USER_EMAIL}`);
}

async function fetchInbox() {
  const uid = await resolveUserId();
  const r = await fetch(`${SUPABASE_URL}/rest/v1/q_inbox?select=id,content,created_at&user_id=eq.${encodeURIComponent(uid)}&order=created_at.asc&limit=200`, { headers: sbHeaders });
  if (!r.ok) throw new Error(`Supabase 조회 실패 ${r.status}: ${await r.text()}`);
  return r.json();
}

async function deleteInbox(id) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/q_inbox?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE', headers: sbHeaders });
  if (!r.ok) throw new Error(`Supabase 삭제 실패 ${r.status}: ${await r.text()}`);
}

function memoContent(row) {
  let c = row.content.trim();
  if (TAG && !new RegExp(`(^|\\s)#${TAG}(\\s|$)`).test(c)) c += `\n\n#${TAG}`;
  return c;
}

// Memos 26.10부터 REST 경로에서 /v1이 빠졌다. 예전 경로도 차례로 시도한다.
const MEMO_PATHS = ['/api/memos', '/api/v1/memos'];
let memoPath = null;

async function createMemo(row) {
  const base = { content: memoContent(row), visibility: VISIBILITY };
  const bodies = [{ ...base, createTime: row.created_at, displayTime: row.created_at }, base];
  const paths = memoPath ? [memoPath] : MEMO_PATHS;
  let last = '';
  for (const p of paths) {
    for (const body of bodies) {
      const r = await fetch(MEMOS_URL + p, {
        method: 'POST',
        headers: { Authorization: `Bearer ${MEMOS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (r.ok) { memoPath = p; return (await r.json().catch(() => ({}))).name || '(created)'; }
      last = `${p} ${r.status}: ${(await r.text()).slice(0, 200)}`;
      if (r.status === 401 || r.status === 403) throw new Error(`Memos 인증 실패 (토큰 확인): ${last}`);
      if (r.status === 404) break; // 다른 경로 시도
    }
  }
  throw new Error(`Memos 메모 생성 실패: ${last}`);
}

async function runOnce() {
  const rows = await fetchInbox();
  if (!rows.length) return 0;
  const state = loadState();
  let moved = 0;
  for (const row of rows) {
    if (!row.content || !row.content.trim()) continue;
    if (DRY) { console.log(`[dry] ${row.id} ${row.created_at} ${JSON.stringify(row.content.slice(0, 60))}`); continue; }
    try {
      if (!state[row.id]) {
        state[row.id] = await createMemo(row);
        saveState(state);
      }
      await deleteInbox(row.id);
      delete state[row.id];
      saveState(state);
      moved++;
    } catch (e) {
      console.error(`[inbox] ${row.id}: ${e.message}`);
      if (/인증 실패/.test(e.message)) break;
    }
  }
  if (moved) console.log(`[inbox] ${new Date().toISOString()} ${moved}개를 Memos로 옮김`);
  return moved;
}

async function main() {
  do {
    try { await runOnce(); } catch (e) { console.error(`[inbox] ${e.message}`); }
    if (ONCE) break;
    await new Promise(r => setTimeout(r, INTERVAL));
  } while (true);
}

main();
