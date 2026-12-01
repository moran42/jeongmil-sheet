-- 정밀 점검시트 (모바일) 스키마
-- 사진 속 종이 점검시트를 그대로 옮긴 구조입니다.
--   sheet_items    : 시트의 행(구분 / 부품구분 / 기준 / 시동 OFF·ON 후 상태)
--   sheet_vehicles : 시트의 열(Body No. / 지역 / 점검일)
--   sheet_results  : 차량 x 항목 칸 하나(정상 / 이상 / 해당없음, 입력값, 메모)
-- 기존 jeongmil 의 insp_* 테이블과는 완전히 분리되어 있습니다.

create schema if not exists sheet_private;
revoke all on schema sheet_private from public;
grant usage on schema sheet_private to anon, authenticated, service_role;

create table public.sheet_items (
  id uuid primary key default gen_random_uuid(),
  section text not null,
  section_hint text not null default '',
  group_label text not null default '',
  part text not null default '',
  criteria text not null,
  expected text not null default '',
  kind text not null default 'check',
  sort_order integer not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sheet_items_kind check (kind in ('check', 'version', 'value')),
  constraint sheet_items_section_len check (char_length(btrim(section)) between 1 and 60),
  constraint sheet_items_section_hint_len check (char_length(section_hint) <= 80),
  constraint sheet_items_group_len check (char_length(group_label) <= 80),
  constraint sheet_items_part_len check (char_length(part) <= 80),
  constraint sheet_items_criteria_len check (char_length(btrim(criteria)) between 1 and 600),
  constraint sheet_items_expected_len check (char_length(expected) <= 300)
);

create index sheet_items_order on public.sheet_items (sort_order, created_at);

create table public.sheet_vehicles (
  id uuid primary key default gen_random_uuid(),
  body_no text not null,
  region text not null default '',
  inspected_on date not null default current_date,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sheet_vehicles_body_no_len check (char_length(btrim(body_no)) between 1 and 40),
  constraint sheet_vehicles_region_len check (char_length(region) <= 40),
  constraint sheet_vehicles_note_len check (char_length(note) <= 500)
);

create unique index sheet_vehicles_body_no_key
  on public.sheet_vehicles (lower(btrim(body_no)));

create index sheet_vehicles_created on public.sheet_vehicles (created_at desc);

create table public.sheet_results (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.sheet_vehicles (id) on delete cascade,
  item_id uuid not null references public.sheet_items (id) on delete cascade,
  status text,
  value_text text not null default '',
  note text not null default '',
  updated_at timestamptz not null default now(),
  constraint sheet_results_vehicle_item unique (vehicle_id, item_id),
  constraint sheet_results_status check (status is null or status in ('ok', 'ng', 'na')),
  constraint sheet_results_value_len check (char_length(value_text) <= 300),
  constraint sheet_results_note_len check (char_length(note) <= 500)
);

create index sheet_results_item on public.sheet_results (item_id);

-- updated_at 자동 갱신
create or replace function sheet_private.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function sheet_private.touch_updated_at() from public;

create trigger sheet_items_touch before update on public.sheet_items
  for each row execute function sheet_private.touch_updated_at();
create trigger sheet_vehicles_touch before update on public.sheet_vehicles
  for each row execute function sheet_private.touch_updated_at();
create trigger sheet_results_touch before update on public.sheet_results
  for each row execute function sheet_private.touch_updated_at();

-- 차량 목록 + 진행률
create view public.sheet_vehicle_progress
with (security_invoker = true) as
select
  v.id,
  v.body_no,
  v.region,
  v.inspected_on,
  v.note,
  v.created_at,
  (select count(*) from public.sheet_items i where i.active) as total_items,
  (
    select count(*)
    from public.sheet_results r
    join public.sheet_items i on i.id = r.item_id and i.active
    where r.vehicle_id = v.id and r.status is not null
  ) as done_items,
  (
    select count(*)
    from public.sheet_results r
    join public.sheet_items i on i.id = r.item_id and i.active
    where r.vehicle_id = v.id and r.status = 'ng'
  ) as ng_items,
  greatest(
    v.updated_at,
    coalesce((select max(r.updated_at) from public.sheet_results r where r.vehicle_id = v.id), v.updated_at)
  ) as last_activity
from public.sheet_vehicles v;

-- 차량 번호 여러 대 한 번에 추가 (중복은 건너뜀)
create or replace function public.sheet_add_vehicles(
  p_body_nos text[],
  p_region text default '',
  p_inspected_on date default current_date
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_no text;
  v_id uuid;
  v_added jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_seen text[] := array[]::text[];
begin
  if p_body_nos is null then
    return jsonb_build_object('added', v_added, 'skipped', v_skipped);
  end if;

  foreach v_no in array p_body_nos loop
    v_no := btrim(coalesce(v_no, ''));
    if v_no = '' or lower(v_no) = any(v_seen) then
      continue;
    end if;
    v_seen := array_append(v_seen, lower(v_no));

    v_id := null;
    insert into public.sheet_vehicles (body_no, region, inspected_on)
    values (v_no, btrim(coalesce(p_region, '')), coalesce(p_inspected_on, current_date))
    on conflict (lower(btrim(body_no))) do nothing
    returning id into v_id;

    if v_id is null then
      v_skipped := v_skipped || to_jsonb(v_no);
    else
      v_added := v_added || jsonb_build_object('id', v_id, 'body_no', v_no);
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'skipped', v_skipped);
end;
$$;

-- RLS: 이 앱은 로그인 없이 공개 키로 사용하므로 anon 에게 전체 권한을 둡니다.
alter table public.sheet_items enable row level security;
alter table public.sheet_vehicles enable row level security;
alter table public.sheet_results enable row level security;

create policy sheet_items_public on public.sheet_items
  for all to anon, authenticated using (true) with check (true);
create policy sheet_vehicles_public on public.sheet_vehicles
  for all to anon, authenticated using (true) with check (true);
create policy sheet_results_public on public.sheet_results
  for all to anon, authenticated using (true) with check (true);

grant select, insert, update, delete on
  public.sheet_items, public.sheet_vehicles, public.sheet_results
to anon, authenticated, service_role;

grant select on public.sheet_vehicle_progress to anon, authenticated, service_role;

grant execute on function public.sheet_add_vehicles(text[], text, date) to anon, authenticated, service_role;

-- ───────────────────────── 시트 기본 항목 (사진 기준) ─────────────────────────
insert into public.sheet_items
  (section, section_hint, group_label, part, criteria, expected, kind, sort_order)
select * from (values
  -- DTC 여부
  ('DTC 여부', 'GDS 고장코드', '', '전방레이더', 'No DTC, 과거 고장도 확인 필요', '', 'check', 10),
  ('DTC 여부', 'GDS 고장코드', '', '전방카메라', 'No DTC, 과거 고장도 확인 필요', '', 'check', 20),
  ('DTC 여부', 'GDS 고장코드', '', '코너레이더', 'No DTC, 과거 고장도 확인 필요', '', 'check', 30),
  -- 버전 확인
  ('버전 확인', 'GDS 사양정보', '', '전방레이더', 'HW : 1.00 / SW : 1.00 / 내부버전 : 2661.XB26.FR_RDR00000000', '', 'version', 110),
  ('버전 확인', 'GDS 사양정보', '', '코너레이더', 'HW : 1.00 / SW : 1.01 / 내부버전 : 26A1.9R26.RR_C_RDR_LH000', '', 'version', 120),
  ('버전 확인', 'GDS 사양정보', '', '전방카메라', 'HW : 1.00 / SW : 1.01 / 내부버전 : 26A1.9R26.FR_CMR_2-00000', '', 'version', 130),
  ('버전 확인', 'GDS 사양정보', '', 'ICC카메라', 'HW : 1.01 / SW - Unit1 : 1.02, Unit2 : 1.02', '', 'version', 140),
  -- 보정값 확인 (값 입력 전용)
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '상하', '전방카메라 상하 보정값', '', 'value', 150),
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '좌우', '전방카메라 좌우 보정값', '', 'value', 155),
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '회전', '전방카메라 회전 보정값', '', 'value', 160),
  ('보정값 확인', 'GDS 부가기능', '전방레이더', '수직', '전방레이더 수직 보정값', '', 'value', 165),
  ('보정값 확인', 'GDS 부가기능', '전방레이더', '수평', '전방레이더 수평 보정값', '', 'value', 170),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'FL', '코너레이더 FL 보정값', '', 'value', 175),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'FR', '코너레이더 FR 보정값', '', 'value', 180),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'RL', '코너레이더 RL 보정값', '', 'value', 185),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'RR', '코너레이더 RR 보정값', '', 'value', 190),
  -- USM 점검
  ('USM 점검', '설정 › 차량 › 운전자 보조', '1. 기본', '', '차로이탈방지 보조 Off/On + Off', '이전', 'check', 210),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '1. 기본', '', '(A2 Only) 후측방 모니터 Off/On + Off', '이전', 'check', 220),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '2. 경고 - 경고 상세설정', '', '[운전자 주의 경고] 전방 차량 출발 알림 On/Off', '이전', 'check', 230),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '3. 주행', '', '[주행속도 제한보조] Off/On', E'이전\n(''끄기''인 경우 속도제한 경고 설정)', 'check', 240),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '3. 주행', '', E'[주행 상세 설정] Off/On 후 Off\n- A2 : 차로변경 보조, 충돌 방지 보조 - 전방, 전측방, 후측방\n- A1 : 충돌방지 보조 - 전방, 후측방', E'차로변경 보조 : 이전\n충돌 방지 보조 : Default On', 'check', 250),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '4. 주행편의', '', '고속도로 주행보조 차로 변경 보조 Off/On + On', '이전', 'check', 260),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '5. 주차안전', '', E'충돌방지 보조 Off/On\n- A2 : 전방, 후방, 후방교차\n- A1 : 후방교차', 'Default On', 'check', 270),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '5. 주차안전', '', '안전하차 경고 On/Off', 'Default On', 'check', 280),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '5. 주차안전', '', '페달 오조작 안전 보조 On/Off', 'Default On', 'check', 290),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '6. 스피커 아이콘 (유럽사양만 해당)', '', '과속 경고음', 'Default On', 'check', 300),
  ('USM 점검', '설정 › 차량 › 운전자 보조', '6. 스피커 아이콘 (유럽사양만 해당)', '', '제한 속도 변경 알림', '이전', 'check', 310),
  -- 스위치 동작
  ('스위치 동작', '핸들 스위치', '', '전방카메라', '차선유지 심볼 롱키 - LKA심볼 (On - 회색 / Off - 황색)', '', 'check', 410),
  ('스위치 동작', '핸들 스위치', '', '전방카메라', '차선유지 심볼 숏키 - LFA심볼 (On-차선 미인식:회색, 인식:녹색 / Off - 점멸)', '', 'check', 420),
  -- USM 초기화
  ('USM 초기화', '', '', '초기 설정', '초기화 후 On 확인 (설정-일반-초기화)', 'USM On', 'check', 510),
  -- PDW (사진에서 메모로 가려진 부분 - 필요에 맞게 '항목' 탭에서 수정하세요)
  -- ※ SVM / BVM / RSPA 는 점검 대상이 아니라 제외했다.
  ('PDW', '', '', '주차 거리 경고', '경고음/화면 표시 정상 확인', '', 'check', 810)
) as seed(section, section_hint, group_label, part, criteria, expected, kind, sort_order)
where not exists (select 1 from public.sheet_items);
