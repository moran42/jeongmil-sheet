// Supabase REST(PostgREST) 호출 모듈. 공개(publishable) 키만 사용합니다.
const SUPABASE_URL = 'https://vxcvczpjuhreleofoftd.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_yes7_9gZJgy9Z6hHTYnKUw_LWBScXMh';

async function req(path, { method = 'GET', body, prefer } = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: PUBLISHABLE_KEY,
        Authorization: `Bearer ${PUBLISHABLE_KEY}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    const err = new Error('네트워크에 연결할 수 없습니다.');
    err.network = true;
    err.cause = cause;
    throw err;
  }
  if (!res.ok) {
    let info = {};
    try { info = await res.json(); } catch { /* 본문 없음 */ }
    const err = new Error(info.message || res.statusText || '요청에 실패했습니다.');
    err.status = res.status;
    err.code = info.code;
    throw err;
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export const listVehicles = () =>
  req('sheet_vehicle_progress?select=*&order=last_activity.desc');

export const getVehicle = async (id) =>
  (await req(`sheet_vehicle_progress?select=*&id=eq.${encodeURIComponent(id)}`))?.[0] ?? null;

export const listItems = () =>
  req('sheet_items?select=*&active=eq.true&order=sort_order.asc,created_at.asc');

export const listResults = (vehicleId) =>
  req(`sheet_results?select=item_id,status,value_text,note&vehicle_id=eq.${encodeURIComponent(vehicleId)}&limit=1000`);

export async function listAllResults() {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await req(
      `sheet_results?select=vehicle_id,item_id,status,value_text,note&order=id.asc&limit=1000&offset=${offset}`,
    );
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// 메모가 적힌 칸만 가져옵니다(차량 목록의 특이사항 표시용).
export async function listNotedResults() {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await req(
      `sheet_results?select=vehicle_id,item_id,note&note=neq.&order=id.asc&limit=1000&offset=${offset}`,
    );
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export const addVehicles = (bodyNos, region, inspectedOn) =>
  req('rpc/sheet_add_vehicles', {
    method: 'POST',
    body: { p_body_nos: bodyNos, p_region: region, p_inspected_on: inspectedOn },
  });

export const updateVehicle = (id, patch) =>
  req(`sheet_vehicles?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });

export const deleteVehicle = (id) =>
  req(`sheet_vehicles?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });

// 항상 같은 키를 가진 완전한 행만 보냅니다(bulk upsert 규칙).
export const upsertResults = (rows) =>
  req('sheet_results?on_conflict=vehicle_id,item_id', {
    method: 'POST',
    body: rows,
    prefer: 'resolution=merge-duplicates,return=minimal',
  });

export const createItem = (row) =>
  req('sheet_items', { method: 'POST', body: row, prefer: 'return=representation' });

export const updateItem = (id, patch) =>
  req(`sheet_items?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
