-- ══════════════════════════════════════════════════
-- 공유 링크 조회를 RPC로 전환 (2026-12)
-- supabase_setup.sql의 "⚠️ 보안 주의" 메모에 적힌 강화안을 실제 마이그레이션으로 만든 것.
--
-- 문제: "shared read" RLS 정책은 토큰을 몰라도 anon 키만으로
--       share_enabled=true인 모든 캔버스와 share_token을 조회할 수 있다.
-- 해결: 직접 SELECT 정책을 지우고, 토큰을 아는 사람만 SECURITY DEFINER 함수로 조회.
--
-- 적용 순서: 이 PR을 먼저 배포해도 된다(js/share.js가 RPC가 없으면 예전 방식으로 조회).
--            그다음 Supabase 대시보드 → SQL Editor에서 이 파일을 실행.
-- 트레이드오프: 정책을 지우면 공유 뷰어의 Realtime 실시간 반영은 동작하지 않는다
--              (Realtime도 RLS를 따르기 때문). 공유 링크는 열 때 시점의 내용으로 보인다.
-- ══════════════════════════════════════════════════

create or replace function public.get_shared_canvas(p_token text)
returns setof public.q_canvases
language sql
security definer
stable
set search_path = public
as $$
  select * from public.q_canvases
  where share_token = p_token and share_enabled = true
  limit 1;
$$;

create or replace function public.get_shared_widgets(p_token text)
returns setof public.q_widgets
language sql
security definer
stable
set search_path = public
as $$
  select w.* from public.q_widgets w
  join public.q_canvases c on c.id = w.canvas_id
  where c.share_token = p_token and c.share_enabled = true
  order by w.z_index;
$$;

revoke all on function public.get_shared_canvas(text) from public;
revoke all on function public.get_shared_widgets(text) from public;
grant execute on function public.get_shared_canvas(text) to anon, authenticated;
grant execute on function public.get_shared_widgets(text) to anon, authenticated;

drop policy if exists "q_canvases: shared read" on public.q_canvases;
drop policy if exists "q_widgets: shared read" on public.q_widgets;

-- 되돌리기(필요할 때만):
-- create policy "q_canvases: shared read" on q_canvases for select
--   using (share_enabled = true and share_token is not null);
-- create policy "q_widgets: shared read" on q_widgets for select
--   using (exists (select 1 from q_canvases c where c.id = q_widgets.canvas_id
--                  and c.share_enabled = true and c.share_token is not null));
