// ══════════════════════════════════════════
// INBOX — 임시메모장 (default entry screen)
//
// Memos는 Tailscale 안에서만 열리므로, 열린 웹에서 떠오른 생각을 잠시 담아 두는 곳.
// 쓴 메모는 브라우저(localStorage)에 먼저 저장되고, 로그인 상태면 Supabase q_inbox에
// 올라간다. 맥미니의 tools/inbox-to-memos.mjs가 q_inbox를 Memos로 옮긴 뒤 지우면,
// 다음 새로고침 때 여기서도 사라진다(= "Memos로 옮겨짐").
//
// 캔버스 모듈과 상태를 공유하지 않는다. #root(캔버스) 표시/숨김만 직접 건드린다.
// ══════════════════════════════════════════
import { currentUser, isReadOnly } from './state.js';
import { sb } from './supabase.js';

const TABLE = 'q_inbox';
const REFRESH_MS = 60 * 1000;

let items = [];          // [{ id, content, createdAt, synced }]
let initialized = false;
let refreshTimer = null;
let pushing = false;

const $ = id => document.getElementById(id);

function storageKey() {
  return 'qp_inbox_' + (currentUser?.id || 'local');
}

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  // RFC4122 v4 fallback (q_inbox.id is uuid)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

function cloudAvailable() {
  return !!(sb && currentUser);
}

// ── local storage ──
function loadLocalItems() {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey()) || '[]');
    items = Array.isArray(raw) ? raw.filter(i => i && i.id && typeof i.content === 'string') : [];
  } catch (e) {
    items = [];
  }
  // 로그인 전에 쓴 메모는 로그인한 계정으로 넘겨 Memos로 옮겨지게 한다.
  if (currentUser?.id) {
    try {
      const guest = JSON.parse(localStorage.getItem('qp_inbox_local') || '[]');
      if (Array.isArray(guest) && guest.length) {
        const ids = new Set(items.map(i => i.id));
        guest.forEach(i => { if (i && i.id && !ids.has(i.id)) items.push({ ...i, synced: false }); });
        items.sort((a, b) => a.createdAt - b.createdAt);
        localStorage.setItem(storageKey(), JSON.stringify(items));
        localStorage.removeItem('qp_inbox_local');
      }
    } catch (e) {}
  }
}

function saveLocalItems() {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(items));
  } catch (e) {
    showToast('브라우저 저장 공간이 부족합니다');
  }
}

// ── cloud ──
async function pushPending() {
  if (!cloudAvailable() || pushing) return;
  const pending = items.filter(i => !i.synced);
  if (!pending.length) return;
  pushing = true;
  let ok = false;
  try {
    const rows = pending.map(i => ({ id: i.id, user_id: currentUser.id, content: i.content, created_at: new Date(i.createdAt).toISOString() }));
    const { error } = await sb.from(TABLE).upsert(rows, { onConflict: 'id' });
    if (error) throw error;
    ok = true;
    const ids = new Set(pending.map(i => i.id));
    items.forEach(i => { if (ids.has(i.id)) i.synced = true; });
    saveLocalItems();
    render();
    setStatus('');
  } catch (e) {
    console.warn('inbox push failed', e);
    setStatus('저장 대기 중 (서버 연결 실패)');
  } finally {
    pushing = false;
  }
  // 올리는 동안 새로 쓴 메모가 있으면 이어서 올린다
  if (ok && items.some(i => !i.synced)) await pushPending();
}

// Cloud is the source of truth for synced items: a synced item missing from the
// cloud was moved to Memos (or deleted on another device), so drop it locally.
async function refreshFromCloud() {
  if (!cloudAvailable()) return;
  await pushPending();
  try {
    const { data, error } = await sb.from(TABLE).select('id, content, created_at').order('created_at', { ascending: true });
    if (error) throw error;
    const cloud = new Map((data || []).map(r => [r.id, r]));
    const before = items.filter(i => i.synced).length;
    const kept = items.filter(i => !i.synced || cloud.has(i.id));
    const moved = before - kept.filter(i => i.synced).length;
    const localIds = new Set(kept.map(i => i.id));
    for (const r of cloud.values()) {
      if (!localIds.has(r.id)) kept.push({ id: r.id, content: r.content, createdAt: Date.parse(r.created_at) || Date.now(), synced: true });
    }
    kept.sort((a, b) => a.createdAt - b.createdAt);
    items = kept;
    saveLocalItems();
    render();
    if (moved > 0) showToast(`${moved}개가 Memos로 옮겨졌어요`);
    setStatus('');
  } catch (e) {
    console.warn('inbox refresh failed', e);
    setStatus('서버 연결 실패 — 이 브라우저에 저장됨');
  }
}

// ── actions ──
function addItem(content) {
  const item = { id: newId(), content, createdAt: Date.now(), synced: false };
  items.push(item);
  saveLocalItems();
  render();
  scrollToBottom();
  pushPending();
}

async function deleteItem(id) {
  const item = items.find(i => i.id === id);
  if (!item) return;
  if (!confirm('이 임시메모를 지울까요? Memos로 옮겨지지 않습니다.')) return;
  items = items.filter(i => i.id !== id);
  saveLocalItems();
  render();
  if (item.synced && cloudAvailable()) {
    const { error } = await sb.from(TABLE).delete().eq('id', id);
    if (error) console.warn('inbox delete failed', error);
  }
}

async function copyItem(id) {
  const item = items.find(i => i.id === id);
  if (!item) return;
  try {
    await navigator.clipboard.writeText(item.content);
    showToast('복사했어요');
  } catch (e) {
    showToast('복사하지 못했어요');
  }
}

function submit() {
  const ta = $('inbox-text');
  const text = ta?.value.trim();
  if (!text) return;
  addItem(text);
  ta.value = '';
  autoGrow(ta);
}

// ── render ──
function formatTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return `오늘 ${hm}`;
  const md = `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return d.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${d.getFullYear()}년 ${md} ${hm}`;
}

function render() {
  const list = $('inbox-list');
  const empty = $('inbox-empty');
  if (!list) return;
  list.textContent = '';
  for (const item of items) {
    const card = document.createElement('div');
    card.className = 'inbox-card';

    const body = document.createElement('div');
    body.className = 'inbox-card-body';
    body.textContent = item.content; // plain text: never innerHTML

    const meta = document.createElement('div');
    meta.className = 'inbox-card-meta';
    const time = document.createElement('span');
    time.textContent = formatTime(item.createdAt);
    const state = document.createElement('span');
    state.className = 'inbox-card-state' + (item.synced ? '' : ' pending');
    state.textContent = item.synced ? '옮기기 대기' : (cloudAvailable() ? '저장 중' : '이 브라우저에만 저장');
    const actions = document.createElement('span');
    actions.className = 'inbox-card-actions';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button'; copyBtn.textContent = '복사';
    copyBtn.addEventListener('click', () => copyItem(item.id));
    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.textContent = '삭제'; delBtn.className = 'danger';
    delBtn.addEventListener('click', () => deleteItem(item.id));
    actions.append(copyBtn, delBtn);
    meta.append(time, state, actions);

    card.append(body, meta);
    list.appendChild(card);
  }
  if (empty) empty.hidden = items.length > 0;
  list.hidden = items.length === 0;
  const count = $('inbox-count');
  if (count) count.textContent = items.length ? `${items.length}개` : '';
  const banner = $('inbox-local-banner');
  if (banner) banner.hidden = cloudAvailable();
}

function setStatus(msg) {
  const el = $('inbox-status');
  if (el) { el.textContent = msg; el.hidden = !msg; }
}

let toastTimer = null;
function showToast(msg) {
  const el = $('inbox-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

function scrollToBottom() {
  const list = $('inbox-list');
  if (list) list.scrollTop = list.scrollHeight;
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 200) + 'px';
}

// ── screen switching ──
export function isInboxVisible() {
  return $('inbox-screen')?.hidden === false;
}

export function showInboxScreen() {
  const screen = $('inbox-screen');
  if (screen) screen.hidden = false;
  $('back-to-inbox-btn')?.classList.remove('visible');
  const root = $('root');
  if (root) root.style.display = 'none';
  loadLocalItems();
  render();
  scrollToBottom();
  refreshFromCloud();
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => { if (isInboxVisible()) refreshFromCloud(); }, REFRESH_MS);
}

function openFreePages() {
  const root = $('root');
  if (root) root.style.display = 'block';
  const screen = $('inbox-screen');
  if (screen) screen.hidden = true;
  $('back-to-inbox-btn')?.classList.add('visible');
  clearInterval(refreshTimer);
}

export function hideInboxForReadOnly() {
  const screen = $('inbox-screen');
  if (screen) screen.hidden = true;
}

export function initInbox() {
  if (initialized) return;
  initialized = true;
  const ta = $('inbox-text');
  ta?.addEventListener('input', () => autoGrow(ta));
  ta?.addEventListener('keydown', e => {
    // Enter 저장, Shift+Enter 줄바꿈. IME(한글) 조합 중 Enter는 무시.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      submit();
    }
  });
  $('inbox-send-btn')?.addEventListener('click', submit);
  $('inbox-free-pages-btn')?.addEventListener('click', openFreePages);
  $('back-to-inbox-btn')?.addEventListener('click', showInboxScreen);
  $('inbox-refresh-btn')?.addEventListener('click', refreshFromCloud);
  window.addEventListener('online', () => { if (isInboxVisible()) refreshFromCloud(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && isInboxVisible()) refreshFromCloud(); });
  if (isReadOnly) hideInboxForReadOnly();
}
