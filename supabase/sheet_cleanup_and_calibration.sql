-- 불필요 항목 정리 + 보정값 입력 항목 추가
--  · SVM / BVM / RSPA 는 점검 대상이 아니므로 삭제
--  · DTC 여부의 '주차카메라' → '코너레이더' (GDS 고장코드 전체검색 대상: 전방카메라/전방레이더/코너레이더)
--  · 값 입력 전용 종류 'value' 추가, '보정값 확인' 섹션(9항목) 추가

alter table public.sheet_items drop constraint if exists sheet_items_kind;
alter table public.sheet_items
  add constraint sheet_items_kind check (kind in ('check', 'version', 'value'));

delete from public.sheet_items where section in ('SVM 점검', 'BVM', 'RSPA');

update public.sheet_items
   set part = '코너레이더'
 where section = 'DTC 여부' and part = '주차카메라';

insert into public.sheet_items (section, section_hint, group_label, part, criteria, expected, kind, sort_order)
select v.* from (values
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '상하', '전방카메라 상하 보정값', '', 'value', 150),
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '좌우', '전방카메라 좌우 보정값', '', 'value', 155),
  ('보정값 확인', 'GDS 부가기능', '전방카메라', '회전', '전방카메라 회전 보정값', '', 'value', 160),
  ('보정값 확인', 'GDS 부가기능', '전방레이더', '수직', '전방레이더 수직 보정값', '', 'value', 165),
  ('보정값 확인', 'GDS 부가기능', '전방레이더', '수평', '전방레이더 수평 보정값', '', 'value', 170),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'FL', '코너레이더 FL 보정값', '', 'value', 175),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'FR', '코너레이더 FR 보정값', '', 'value', 180),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'RL', '코너레이더 RL 보정값', '', 'value', 185),
  ('보정값 확인', 'GDS 부가기능', '코너레이더', 'RR', '코너레이더 RR 보정값', '', 'value', 190)
) as v(section, section_hint, group_label, part, criteria, expected, kind, sort_order)
where not exists (select 1 from public.sheet_items where section = '보정값 확인');

update public.sheet_items set part = '코너레이더' where section = '버전 확인' and part = '측방레이더';
