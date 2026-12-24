-- ══════════════════════════════════════════════════
-- 임시메모장(q_inbox) — 2026-12
-- 열린 웹(Quillpen)에서 쓴 임시메모를 담아 두는 표.
-- 맥미니의 tools/inbox-to-memos.mjs가 이 표를 읽어 Memos로 옮긴 뒤 행을 지운다.
--
-- 실행: Supabase 대시보드 → SQL Editor에서 이 파일 전체를 실행. 다시 실행해도 안전함.
-- ══════════════════════════════════════════════════

create table if not exists public.q_inbox (
  id          uuid primary key,                         -- 브라우저에서 만든 uuid (재전송해도 중복 안 됨)
  user_id     uuid references auth.users not null default auth.uid(),
  content     text not null,
  created_at  timestamptz not null default now()
);

create index if not exists q_inbox_user_created_idx on public.q_inbox (user_id, created_at);

alter table public.q_inbox enable row level security;

-- 본인 메모만 읽고 쓰고 지울 수 있음. 맥미니 작업은 service_role 키로 RLS를 우회한다.
drop policy if exists "q_inbox: own" on public.q_inbox;
create policy "q_inbox: own" on public.q_inbox
  for all using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);


-- ══════════════════════════════════════════════════
-- (선택) 기존 "오늘의 기록" 글을 임시메모로 넘기기
-- 아래 주석을 풀고 실행하면 일일 기록의 글 블록이 q_inbox로 복사되고,
-- 맥미니 작업이 이것들을 Memos로 옮긴다. 이미지 블록은 넘어가지 않는다.
-- 원래 q_journal_* 표는 지우지 않으므로 필요하면 나중에 직접 정리.
-- ══════════════════════════════════════════════════
-- insert into public.q_inbox (id, user_id, content, created_at)
-- select gen_random_uuid(), b.user_id,
--        case when coalesce(p.title, '') <> '' then p.title || E'\n\n' else '' end
--          || (b.data->>'text') || E'\n\n#journal',
--        b.created_at
-- from public.q_journal_blocks b
-- join public.q_journal_pages p on p.id = b.page_id
-- where b.type = 'text' and coalesce(b.data->>'text', '') <> '';
