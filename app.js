"use strict";
// 카드 순서: 동명 가는 버스 = 키 dongmyeong(학명리 건너2에서 탑승), 학명리 가는 버스 = 키 hakmyeong
var DIRS = ["dongmyeong", "hakmyeong"];
var CARD_INFO = {
  dongmyeong: { title: "동명 가는 버스", sub: "학명리 건너2 정류장에서 타기" },
  hakmyeong: { title: "학명리 가는 버스", sub: "동명 정류장(행정복지센터·우체국·동명교통)에서 타기" }
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}

function validEta(v) {
  // Number(null) and Number("") are 0, which would wrongly read as "곧 도착".
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return false;
  if (typeof v !== "number" && typeof v !== "string") return false;
  return isFinite(Number(v));
}

function formatEta(etaMin) {
  if (!validEta(etaMin)) return "알 수 없음";
  var n = Number(etaMin);
  if (n < 1) return "곧 도착";
  var min = Math.round(n);
  if (min >= 60) return Math.floor(min / 60) + "시간 " + (min % 60 ? (min % 60) + "분 " : "") + "뒤";
  return min + "분 뒤";
}

// 도착 시각(ms)까지 남은 시간을 초 단위로. 0 이하면 "곧 도착".
function countdownText(endMs, nowMs) {
  var sec = Math.round((endMs - nowMs) / 1000);
  if (sec <= 0) return "곧 도착";
  if (sec < 60) return sec + "초 뒤";
  if (sec >= 3600) return Math.floor(sec / 3600) + "시간 " + Math.floor((sec % 3600) / 60) + "분 " + pad2(sec % 60) + "초 뒤";
  return Math.floor(sec / 60) + "분 " + pad2(sec % 60) + "초 뒤";
}

// TAGO 가 알려준 남은 시간(eta_min)을 "도착 시각"(eta_end, ms)으로 바꿔서 화면이 초 단위로 줄여 보여줄 수 있게 한다.
// 규칙(사용자 요청 2026-10-23): 버스마다 처음 받은 시간에서 카운트다운을 시작하고, 값이 달라져 오면 그 값으로 다시 시작한다.
// 한 번 시작한 시간은 사라지지 않는다 - 갱신에 시간이 안 와도, 위치 호출이 잠깐 빠져도, 0 을 지나도("곧 도착") 그대로 둔다.
// TAGO 는 버스가 멈추거나 지나간 뒤에도 같은 값을 반복해서 내보낸다. 값(초)이 이전과 똑같이 오면 새로 시작하지 않고 계속 줄인다.
// memo[key] = {end, raw, seen}. key = 방향:노선:차량번호(차량번호가 없는 줄은 같은 노선 안의 순서)[:다음 승차 정류장].
// 위치로 확인되지 않는 줄(차량번호 없음)은 같은 값이 시간이 다 지난 뒤(+30초)에도 반복되면 낡은 값이라 b.stale 로 표시한다.
// ageMs: 중계가 이 정보를 받아 둔 지 얼마나 됐는지(캐시 나이). 그만큼 이미 흐른 시간으로 친다.
// 버스정보시스템에서 붙인 시간(eta_src "bis")은 그 캐시와 무관해서 나이를 빼지 않고, 낡은 값 표시(stale)도 하지 않는다
// (분 단위 값이라 "곧 도착"이 여러 번 오는 게 정상이다).
// 버스가 잠깐(위치 호출 실패 등) 안 보여도 받은 시각은 지우지 않는다 - 다시 나타나면 이어서 줄인다(사용자 규칙 2026-10-24).
// 기억은 도착 시각 + 10분이 지나야 버린다. 화면은 이 기억을 기기에 저장해서 앱을 다시 열어도 쓴다(loadEtaMemo).
var ETA_OVERDUE_HOLD_MS = 600000, ETA_STALE_AFTER_MS = 30000;
function applyCountdown(buses, memo, dirKey, now, ageMs) {
  var rank = {};
  buses.forEach(function (b) {
    var rk = b.routeid + "|" + (b.stop_name || "");
    var id = b.vehicleno || "~" + (rank[rk] = rank[rk] === undefined ? 0 : rank[rk] + 1);
    var key = dirKey + ":" + b.routeid + ":" + id + (b.stop_name ? ":" + b.stop_name : "");
    var m = memo[key];
    if (b.eta_min !== null && b.eta_min !== undefined && validEta(b.eta_min)) {
      var raw = Math.round(Number(b.eta_min) * 60);
      if (m && m.raw === raw) {
        b.eta_end = m.end; m.seen = now;
        if (!b.vehicleno && b.eta_src !== "bis" && now - m.end > ETA_STALE_AFTER_MS) b.stale = true;
      } else {
        var inherited = null;
        if (b.vehicleno) {  // 위치가 따라잡아 차량번호가 생긴 줄: 같은 시간으로 먼저 보이던 줄의 시작을 이어받는다(되감지 않는다)
          var pre = dirKey + ":" + b.routeid + ":~";
          Object.keys(memo).some(function (k) {
            if (k.indexOf(pre) !== 0 || memo[k].raw !== raw) return false;
            inherited = memo[k]; delete memo[k]; return true;
          });
        }
        b.eta_end = inherited ? inherited.end : now - (b.eta_src === "bis" ? 0 : ageMs) + raw * 1000;
        memo[key] = { end: b.eta_end, raw: raw, seen: now };
      }
    } else if (m && now - m.end <= ETA_OVERDUE_HOLD_MS) {
      b.eta_end = m.end; m.seen = now;
    } else if (m) {
      delete memo[key];
    } else if (b.vehicleno) {
      // 도착정보로만 받아 둔 시간(차량번호 없는 줄)이 이 노선에 하나뿐이면, 위치로 잡힌 이 차가 그 버스다 - 이어받는다
      var pre2 = dirKey + ":" + b.routeid + ":~", only = Object.keys(memo).filter(function (k) { return k.indexOf(pre2) === 0; });
      if (only.length === 1 && now - memo[only[0]].end <= ETA_OVERDUE_HOLD_MS) {
        memo[key] = memo[only[0]]; delete memo[only[0]];
        b.eta_end = memo[key].end; memo[key].seen = now;
      }
    }
  });
  Object.keys(memo).forEach(function (k) {
    if (k.indexOf(dirKey + ":") === 0 && now - memo[k].end > ETA_OVERDUE_HOLD_MS) delete memo[k];
  });
}

// 기기에 저장해 둔 기억(JSON 문자열) -> memo. 깨졌거나 없으면 빈 기억, 도착 시각에서 10분 넘게 지난 것은 버린다.
function loadEtaMemo(text, now) {
  var out = {}, j;
  try { j = JSON.parse(text); } catch (e) { return out; }
  if (!j || typeof j !== "object") return out;
  Object.keys(j).forEach(function (k) {
    var m = j[k];
    if (m && typeof m.end === "number" && now - m.end <= ETA_OVERDUE_HOLD_MS) out[k] = m;
  });
  return out;
}

// 위치 호출(/loc)이 일부 노선을 못 받아도(TAGO 요청 제한) 그 노선의 직전 위치를 maxAgeMs 동안 이어 쓴다.
// 안 그러면 버스가 줄에서 사라졌다 나타나며 시간이 끊긴다. last 는 호출 사이에 유지되는 {노선키: {list, at}} (여기서 갱신한다).
function mergeLastLoc(byRoute, last, now, maxAgeMs) {
  var merged = {}, carried = 0;
  Object.keys(byRoute).forEach(function (k) {
    var e = byRoute[k];
    // 중계가 이어 준 위치(age)보다 이 기기가 나중에 받은 위치가 있으면 그걸 쓴다
    if (e && e.ok && e.age && last[k] && last[k].at > now - e.age) merged[k] = { ok: false };
    else if (e && e.ok) {
      merged[k] = e.age ? { ok: true, list: e.list, carried: true } : e;
      if (e.age) carried++;
      last[k] = { list: e.list, at: now - (e.age || 0) };
    } else { merged[k] = e || { ok: false }; }
  });
  Object.keys(last).forEach(function (k) {
    if (merged[k] && merged[k].ok) return;
    if (now - last[k].at <= maxAgeMs) { merged[k] = { ok: true, list: last[k].list, carried: true }; carried++; }
  });
  return { byRoute: merged, carried: carried };
}

// 기기에 저장해 둔 직전 위치(JSON 문자열) -> last. 앱을 다시 열자마자 위치 호출이 늦거나 실패해도 버스가 다 사라지지 않게.
// 깨졌거나 없으면 빈 값, maxAgeMs 보다 오래된 노선은 버린다(mergeLastLoc 과 같은 기준).
function loadLastLoc(text, now, maxAgeMs) {
  var out = {}, j;
  try { j = JSON.parse(text); } catch (e) { return out; }
  if (!j || typeof j !== "object") return out;
  Object.keys(j).forEach(function (k) {
    var e = j[k];
    if (e && Array.isArray(e.list) && typeof e.at === "number" && now - e.at <= maxAgeMs) out[k] = e;
  });
  return out;
}

// 위치를 못 받았을 때: 도착정보(observations)만으로 같은 모양의 줄을 만든다(그래도 초 단위로 줄여 보여줄 수 있게).
function liveRows(observations) {
  return observations.map(function (o) {
    return { routeno: o.routeno, routeid: o.routeid, vehicleno: null, nodenm: null,
      stops_away: isFinite(o.stops) ? o.stops : null, stop_name: "", eta_min: o.eta_min };
  });
}

// 위치를 한 노선이라도 받았으면 쓴다(전부 실패면 null). 도착정보로 받은 버스는 위치 결과 안에 그대로 들어 있고(buildTracking),
// 못 받은 노선이 있으면 카드가 "없음" 대신 "다 받지 못했어요"라고 한다. 2026-10-24: 절반 넘게 실패하면 통째로 버리던 것을 바꿨다
// (가까운 버스만 남아 "지금 운행 중인 버스 없음"으로 보였다 - "새로고침하니 버스 다 사라졌어").
function trackingUsable(res, dirCfg) {
  return !!res && res.errors < ((dirCfg && dirCfg.tracked) || []).length;
}

// ---- 시간이 없는 버스에 버스정보시스템 시간 붙이기 (2026-10-24, 사용자: "시간 표시 안되는건 똑같아 제발 고쳐") ----
// TAGO 는 버스가 가까워져야 시간을 준다. 칠곡군 버스정보시스템(칠곡3·급행9-3 은 대구 버스정보시스템)은 멀어도 준다.
// bisRows = bis/bis.js directionRows 결과(같은 방향, 기억 적용 전 - 학명리행은 이미 학명리 정류소 시간 −10분). 받은 값만 붙인다:
// - TAGO 시간이 없는 버스: 같은 노선 번호, 남은 정류장 수 차이 2 이내 중 가장 가까운 줄의 분(출처 표시).
// - 885 왕복(arriving): 같은 노선의 왕복 줄 시간(학명리 건너2 지나는 시간). 두 시스템의 종점까지 정류장 수가 달라 8 까지 본다.
// - 짝이 없는 줄: 같은 노선 TAGO 줄이 가까이(3정류장, 왕복은 8) 없으면 새 줄로 더한다(TAGO 가 그 노선을 안 주거나 위치를 못 받았을 때).
// - 급행9-3 시간표 기준(sched, bis.js applyScheduleFloor): 시간표보다 이르면 정류장에서 기다리는 버스라 TAGO 시간이 있어도
//   더 늦은 시간표 값으로 바꾼다(2026-10-25 실측, 사용자 승인).
// 붙인 뒤 가까운 버스부터 다시 정렬한다(왕복 줄은 맨 뒤).
function bisNo(no) { return String(no).replace(/^급행/, ""); }
function bisSource(r) { return String(r.station_id || "").indexOf("dgb:") === 0 ? "대구 버스정보시스템" : "칠곡군 버스정보시스템"; }
function fillFromBis(buses, bisRows) {
  var used = [];
  function hasAway(x) { return x.stops_away !== null && x.stops_away !== undefined; }
  function closest(b, ok, slack) {
    var best = -1;
    bisRows.forEach(function (r, i) {
      if (used[i] || !ok(r) || bisNo(r.route_no) !== bisNo(b.routeno) || !hasAway(r)) return;
      var d = Math.abs(r.stops_away - b.stops_away);
      if (d <= slack && (best < 0 || d < Math.abs(bisRows[best].stops_away - b.stops_away))) best = i;
    });
    if (best >= 0) used[best] = true;
    return best < 0 ? null : bisRows[best];
  }
  buses.forEach(function (b) {
    if (!validEta(b.eta_min) || !hasAway(b) || b.arriving) return;
    var s = closest(b, function (x) { return !x.turn && x.sched && x.minutes !== null && x.minutes > Number(b.eta_min); }, 2);
    if (!s) return;
    b.eta_min = s.minutes; b.eta_src = "bis"; b.bis_src = bisSource(s); b.sched = s.sched;
  });
  buses.forEach(function (b) {
    if (validEta(b.eta_min) || !hasAway(b)) return;
    var r = b.arriving ? closest(b, function (x) { return x.turn && x.minutes !== null; }, 8)
                       : closest(b, function (x) { return !x.turn && x.minutes !== null; }, 2);
    if (!r) return;
    b.eta_min = r.minutes; b.eta_src = "bis"; b.bis_src = bisSource(r);
    if (r.sched) b.sched = r.sched;
    if (r.estimated) b.offset_min = r.offset_min;
    if (r.turn) b.pass_name = r.turn.pass;
  });
  bisRows.forEach(function (r, i) {
    if (used[i]) return;
    var near = buses.some(function (b) {
      return !b.arriving === !r.turn && bisNo(b.routeno) === bisNo(r.route_no) &&
        (!hasAway(b) || !hasAway(r) || Math.abs(b.stops_away - r.stops_away) <= (r.turn ? 8 : 3));
    });
    if (near) return;
    var row = { routeno: r.route_no, routeid: "bis:" + r.route_id, vehicleno: null, nodenm: null, stops_away: hasAway(r) ? r.stops_away : null,
      stop_name: r.turn ? "" : (r.station_name || ""), eta_min: r.minutes, eta_src: "bis", bis_src: bisSource(r) };
    if (r.estimated) row.offset_min = r.offset_min;
    if (r.sched) row.sched = r.sched;
    if (r.turn) { row.arriving = true; row.terminal = "동명"; row.pass_name = r.turn.pass; }
    buses.push(row);
  });
  function byAway(x, y) { return (hasAway(x) ? x.stops_away : 1e9) - (hasAway(y) ? y.stops_away : 1e9); }
  var normal = buses.filter(function (b) { return !b.arriving; }).sort(byAway), arr = buses.filter(function (b) { return b.arriving; }).sort(byAway);
  buses.length = 0;
  normal.concat(arr).forEach(function (b) { buses.push(b); });
  return buses;
}

// collector/config.py is_allowed 의 정확한 JS 포트 (순수 함수). dirCfg = LIVE_CONFIG.directions[dir]
function isAllowed(routeid, routeno, dirCfg) {
  if (dirCfg && dirCfg.all_routes) return true;  // 학명리 건너2: 거기서 잡히는 건 전부 동명행
  routeid = String(routeid); routeno = String(routeno);
  if ((dirCfg.away_routeids || []).indexOf(routeid) !== -1) return false;  // 학명리를 지나 동명을 거쳐 멀어지는 방향
  if (routeno === "칠곡3") return dirCfg.chilgok3_routeids.indexOf(routeid) !== -1;
  return dirCfg.routenos.indexOf(routeno) !== -1;
}

// TAGO 응답 JSON -> [{routeid, routeno, eta_min}]. 오류 봉투/헤더 오류는 throw.
function parseArrivals(data) {
  if (!data || !data.response) {
    var h = (data && data.OpenAPI_ServiceResponse && data.OpenAPI_ServiceResponse.cmmMsgHeader) || {};
    throw new Error("TAGO error " + (h.returnReasonCode || "?"));
  }
  var hdr = data.response.header;
  if (hdr && hdr.resultCode && hdr.resultCode !== "00") throw new Error("TAGO error " + hdr.resultCode);
  var items = data.response.body && data.response.body.items;
  if (items === "" || items === undefined || items === null) return [];
  var list = items.item;
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) list = [list];
  return list.map(function (it) {
    return { routeid: String(it.routeid), routeno: String(it.routeno), eta_min: Number(it.arrtime) / 60, stops: Number(it.arrprevstationcnt) };
  });
}

// 허용 노선만 거르고 routeid별 최소 ETA로 중복 제거, 오름차순 정렬.
function selectArrivals(all, dirCfg) {
  var best = {};
  all.forEach(function (o) {
    if (!isAllowed(o.routeid, o.routeno, dirCfg) || !validEta(o.eta_min)) return;
    var cur = best[o.routeid];
    if (!cur || o.eta_min < cur.eta_min) best[o.routeid] = o;
  });
  return Object.keys(best).map(function (k) { return best[k]; })
    .sort(function (a, b) { return a.eta_min - b.eta_min; });
}

// byKey: { "city:node": {ok:true, list:[...]} | {ok:false} }  ->  { observations, errors } or null(전부 실패)
function buildDirection(dirCfg, byKey) {
  var all = [], errors = 0, total = dirCfg.registrations.length;
  dirCfg.registrations.forEach(function (r) {
    var e = byKey[r.city_code + ":" + r.node_id];
    if (e && e.ok) all = all.concat(e.list); else errors++;
  });
  if (errors >= total) return null;
  return { observations: selectArrivals(all, dirCfg), errors: errors };
}

// ---- 실시간 위치 (2026-10-22) ----
// TAGO "도착 예측"(arrtime)은 버스가 가까워져야(칠곡3 은 약 6정류장/8분 이내) 나온다. 위치 API 는 운행 중인
// 버스를 항상 준다. 그래서 위치로는 "N정류장 전"이라는 관측 사실만 보여주고 시간 예측은 하지 않는다.

// TAGO 위치 응답 JSON -> [{vehicleno, nodenm, nodeord}]. 오류 봉투/헤더 오류는 throw.
function parseBusLocations(data) {
  if (!data || !data.response) throw new Error("TAGO error");
  var hdr = data.response.header;
  if (hdr && hdr.resultCode && hdr.resultCode !== "00") throw new Error("TAGO error " + hdr.resultCode);
  var items = data.response.body && data.response.body.items;
  if (items === "" || items === undefined || items === null) return [];
  var list = items.item;
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) list = [list];
  return list.map(function (it) {
    return { vehicleno: String(it.vehicleno), nodenm: String(it.nodenm), nodeord: Number(it.nodeord) };
  }).filter(function (b) { return isFinite(b.nodeord); });
}

// /loc 응답 -> { "city:routeid": {ok:true, list:[...], age?} | {ok:false} }. age = 중계가 이어 준 직전 위치의 나이(ms)
function parseLocResponse(resp) {
  var byRoute = {};
  var results = (resp && resp.results) || {};
  Object.keys(results).forEach(function (k) {
    var r = results[k];
    if (!r || !r.ok) { byRoute[k] = { ok: false }; return; }
    try { byRoute[k] = { ok: true, list: parseBusLocations(r.body) }; } catch (e) { byRoute[k] = { ok: false }; return; }
    var age = r.at ? Date.parse(resp.fetched_at) - Date.parse(r.at) : 0;
    if (age > 0) byRoute[k].age = age;
  });
  return byRoute;
}

var MAX_SHOW = 8;

// dirCfg.tracked = [{city_code, routeid, routeno, last_ord, boarding:[{node_id, name, ord}]}], byRoute = parseLocResponse 결과,
// byKey = parseAllResponse 결과(TAGO 도착정보, 없으면 null).
// 버스의 현재 nodeord 에서 앞으로 가장 먼저 만나는 승차 정류장까지의 정류장 수. 이미 지나친 정류장은 건너뛴다.
// 종점(last_ord)은 승차 정류장으로 치지 않는다(거기서 운행이 끝난다). 전 노선 실패면 null.
// 시간(eta_min)은 TAGO 가 도착정보로 준 값만 붙인다: 같은 노선·같은 승차 정류장에서 남은 정류장 수(arrprevstationcnt)가
// 위치로 센 값과 같은 항목이 그 버스다. TAGO 가 시간을 안 주는 버스는 eta_min=null(위치만). 시간을 만들어 내지 않는다.
function buildTracking(dirCfg, byRoute, byKey) {
  var out = [], okRoutes = 0, tracked = dirCfg.tracked || [];
  // 도착정보 풀: "도시:정류소" -> [{a, used}] (이 방향의 정류소만)
  var pool = {};
  (dirCfg.registrations || []).forEach(function (r) {
    var k = r.city_code + ":" + r.node_id, e = byKey && byKey[k];
    if (e && e.ok) pool[k] = e.list.map(function (a) { return { a: a, used: false }; });
  });
  // 같은 노선, 남은 정류장 수가 slack 이내인 아직 안 쓴 도착 항목 중 가장 가까운 것을 "이 위치 버스의 도착정보"로 가져온다.
  // 위치(/loc)와 도착정보(/all)는 몇 초 간격으로 따로 받아서 버스가 한 정류장 움직이는 사이에 1정류장 어긋날 수 있다(slack 1).
  function take(key, routeid, stops, slack) {
    var arr = pool[key] || [], best = null;
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i], d = Math.abs(it.a.stops - stops);
      if (!it.used && it.a.routeid === routeid && validEta(it.a.eta_min) && d <= slack && (best === null || d < Math.abs(best.a.stops - stops))) best = it;
    }
    if (best) best.used = true;
    return best && best.a;
  }
  var cands = [];
  tracked.forEach(function (t) {
    var e = byRoute[t.city_code + ":" + t.routeid];
    if (!e || !e.ok) return;
    okRoutes++;
    var stops = t.boarding.filter(function (b) { return b.ord !== t.last_ord; });
    e.list.forEach(function (bus) {
      var next = null;
      stops.forEach(function (b) { if (b.ord >= bus.nodeord && (!next || b.ord < next.ord)) next = b; });
      if (!next) return;
      cands.push({ t: t, bus: bus, stops: stops, next: next, away: next.ord - bus.nodeord, eta: null });
    });
  });
  cands.sort(function (x, y) { return x.away - y.away; });
  // 먼저 정류장 수까지 정확히 맞는 것끼리, 그다음 1정류장 어긋난 것끼리 짝짓는다. 2대가 동시에 와도(885) 각자 자기 항목을 가져간다.
  [0, 1].forEach(function (slack) {
    cands.forEach(function (c) {
      if (slack && c.eta !== null) return;
      // 이 버스가 앞으로 지나갈 모든 승차 정류장의 도착 항목을 소비한다(같은 버스가 정류장마다 따로 나오므로 별도 행으로 새지 않게)
      c.stops.forEach(function (b) {
        if (b.ord < c.bus.nodeord || (slack && c.eta !== null)) return;
        var a = take(c.t.city_code + ":" + b.node_id, c.t.routeid, b.ord - c.bus.nodeord, slack);
        if (a && b === c.next) c.eta = Number(a.eta_min);
      });
    });
  });
  cands.forEach(function (c) {
    // 시간이 없는 차 중 이것만 숨긴다(운행 중이면 멀어도 보여준다 - 2026-10-24 885 가 47정류장 전이라 숨겨졌었다):
    // - 출발지(노선 첫 정류장)에 서 있는데 거기가 승차 정류장이 아닌 차(차고지 대기). 출발지가 곧 승차 정류장이면(885 동명면우체국) 보여준다.
    // - 대구 노선의 반대 방향 차: 순번 천 단위가 방향이라(1012 가는 쪽 / 2031 오는 쪽) 둘을 빼면 엉터리 정류장 수가 나온다.
    if (c.eta === null && ((c.bus.nodeord <= 1 && c.away > 0) || Math.floor(c.bus.nodeord / 1000) !== Math.floor(c.next.ord / 1000))) return;
    out.push({ routeno: c.t.routeno, routeid: c.t.routeid, vehicleno: c.bus.vehicleno, nodenm: c.bus.nodenm, stops_away: c.away, stop_name: c.next.name, eta_min: c.eta });
  });
  if (!okRoutes) return null;
  // 위치와 짝이 안 맞은 도착 항목도 버리지 않는다(TAGO 가 시간을 줬다 - 위치 API 가 그 버스를 빼먹거나 두 정보가 어긋날 수 있다).
  // 낡은 값(버스가 지나간 뒤에도 TAGO 가 같은 시간을 반복)은 화면이 시간이 다 지난 뒤에 숨긴다(applyCountdown 의 stale).
  // 같은 정류장의 항목은 항상 별개 버스다(885 는 구미에서 와서 2대가 같이 오기도 한다). 이웃 정류장마다 나온 같은 버스만 접는다
  // (다른 정류장, 1~3정류장 뒤, 0~2.5분 뒤).
  var left = [];
  Object.keys(pool).forEach(function (k) {
    pool[k].forEach(function (it) {
      if (!it.used && validEta(it.a.eta_min) && isAllowed(it.a.routeid, it.a.routeno, dirCfg)) left.push({ key: k, a: it.a });
    });
  });
  function stopsOf(x) { return isFinite(x.a.stops) ? x.a.stops : 1e9; }
  left.sort(function (x, y) { return stopsOf(x) - stopsOf(y); });
  var kept = [];
  left.forEach(function (x) {
    var dup = kept.some(function (y) {
      var ds = x.a.stops - y.a.stops, de = x.a.eta_min - y.a.eta_min;
      return y.a.routeid === x.a.routeid && y.key !== x.key && ds >= 1 && ds <= 3 && de >= 0 && de <= 2.5;
    });
    if (!dup) kept.push(x);
  });
  kept.forEach(function (x) {
    out.push({ routeno: x.a.routeno, routeid: x.a.routeid, vehicleno: null, nodenm: null, stops_away: isFinite(x.a.stops) ? x.a.stops : null, stop_name: "", eta_min: Number(x.a.eta_min) });
  });
  out.sort(function (x, y) {
    return (x.stops_away === null ? 1e9 : x.stops_away) - (y.stops_away === null ? 1e9 : y.stops_away);
  });
  // 종점에서 되돌아가는 왕복 노선(885): 종점에 다가오는 버스는 곧 이 방향 버스가 된다(사용자 확인 - 멀어도 보여준다).
  // 출발지(구미역)에 서 있는 차만 뺀다. 시간은 만들지 않고 위치만 보여준다.
  var arriving = [];
  (dirCfg.arriving || []).forEach(function (a) {
    var e = byRoute[a.city_code + ":" + a.routeid];
    if (!e || !e.ok) return;
    e.list.forEach(function (bus) {
      var away = a.last_ord - bus.nodeord;
      if (away < 0 || bus.nodeord <= 1) return;
      arriving.push({ routeno: a.routeno, routeid: a.routeid, vehicleno: bus.vehicleno, nodenm: bus.nodenm, stops_away: away,
        stop_name: "", eta_min: null, arriving: true, terminal: a.terminal });
    });
  });
  arriving.sort(function (x, y) { return x.stops_away - y.stops_away; });
  return { buses: out.slice(0, MAX_SHOW).concat(arriving), errors: tracked.length - okRoutes };
}

function formatAway(n) { return n === 0 ? "정류장에 있음" : n + "정류장 전"; }

function renderTracking(dir, res) {
  var info = CARD_INFO[dir];
  var html = "<h2>" + esc(info.title) + '</h2><p class="sub">' + esc(info.sub) + "</p>";
  if (res.buses.length) {
    html += res.buses.map(function (b) {
      if (b.arriving) {
        var tn = b.terminal || "종점";
        // 시간은 버스정보시스템이 준 "학명리 건너2 지나는 시간"만 보여준다(받은 값에서 줄인다). 종점 도착 시각은 만들지 않는다.
        var pass = typeof b.eta_end === "number" && b.pass_name ?
          esc(b.pass_name + " 지나는 시간 ") + '<span role="timer" data-end="' + b.eta_end + '">' + esc(countdownText(b.eta_end, Date.now())) + "</span>" : null;
        return '<div class="bus"><span>' + esc(b.routeno) + '번</span><span class="when">' +
          esc(b.stops_away === 0 ? tn + " 도착" : tn + " " + b.stops_away + "정류장 전") + "</span></div>" +
          '<div class="where">' + [pass].concat(["구미에서 오는 버스", b.nodenm ? "지금 " + b.nodenm : null, "도착하면 학명리 방향으로 가요",
            pass && b.bis_src ? b.bis_src + " 시간" : null].filter(Boolean).map(esc)).filter(Boolean).join(" · ") + "</div>";
      }
      var hasEnd = typeof b.eta_end === "number";
      var hasEta = hasEnd || (b.eta_min !== null && b.eta_min !== undefined && validEta(b.eta_min));
      var hasAway = b.stops_away !== null && b.stops_away !== undefined;
      var big = hasEnd ? countdownText(b.eta_end, Date.now()) : (hasEta ? formatEta(b.eta_min) : (hasAway ? formatAway(b.stops_away) : ""));
      // 매초 바뀌는 숫자라 role=timer(화면 낭독이 매초 읽지 않는다). data-end 는 1초마다 갱신하는 타이머가 쓴다.
      var whenAttr = hasEnd ? ' role="timer" data-end="' + b.eta_end + '"' : "";
      var where = [b.nodenm ? "지금 " + b.nodenm : null, hasEta && hasAway ? formatAway(b.stops_away) : null,
        b.stop_name ? b.stop_name + "에서 타기" : null,
        hasEta && b.eta_src === "bis" && b.sched ? "시간표 기준(" + b.sched + ")" : null,
        hasEta && b.eta_src === "bis" && !b.sched ? b.bis_src + " 시간" + (b.offset_min ? "(학명리 정류소 시간 −" + b.offset_min + "분)" : "") : null].filter(Boolean).map(esc).join(" · ");
      return '<div class="bus"><span>' + esc(b.routeno) + '번</span><span class="when"' + whenAttr + ">" + esc(big) + "</span></div>" +
        (where ? '<div class="where">' + where + "</div>" : "");
    }).join("");
    html += '<p class="note">시간은 국토부(TAGO)·버스정보시스템이 알려준 값에서 초 단위로 줄여 보여줘요. 시간이 없는 버스는 지금 위치만 보여요</p>';
    if (res.fallback) html += '<p class="note">버스 위치를 아직 못 받아서 도착 정보만 보여줘요</p>';
    if (res.carried) html += '<p class="note">일부 버스 위치는 잠깐 전에 받은 정보예요</p>';
  } else if (res.errors > 0 || res.fallback) {
    // 못 받은 노선이 있거나 위치를 못 받았으면 버스가 없다고 하지 않는다
    html += '<div class="warn">버스 정보를 다 받지 못했어요. 잠시 후 다시 확인해요</div>';
  } else {
    html += '<div class="none">지금 운행 중인 버스 없음</div>';
  }
  if (res.buses.length && res.errors > 0) html += '<p class="note">일부 노선 정보가 늦어요</p>';
  if (res.snapshotAt) html += '<p class="note">지금은 연결이 늦어 ' + esc(res.snapshotAt) + ' 정보를 보여드려요</p>';
  return html;
}

// /all 응답 -> byKey
function parseAllResponse(resp) {
  var byKey = {};
  var results = (resp && resp.results) || {};
  Object.keys(results).forEach(function (k) {
    var r = results[k];
    if (!r || !r.ok) { byKey[k] = { ok: false }; return; }
    try { byKey[k] = { ok: true, list: parseArrivals(r.body) }; } catch (e) { byKey[k] = { ok: false }; }
  });
  return byKey;
}

function pad2(n) { return (n < 10 ? "0" : "") + n; }
function clockHMS(ms) {
  var d = new Date(ms);
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
}
function clockHM(ms) {
  var d = new Date(ms);
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

// res = { observations, errors, snapshotAt? } | null
function renderCard(dir, res) {
  if (res && res.buses) return renderTracking(dir, res);
  var info = CARD_INFO[dir];
  var html = "<h2>" + esc(info.title) + '</h2><p class="sub">' + esc(info.sub) + "</p>";
  if (!res) return html + '<p class="note">확인 중…</p>';
  if (res.snapshotAt) html += '<p class="note">지금은 실시간 정보를 못 받아 ' + esc(res.snapshotAt) + ' 기록을 보여드려요</p>';
  var hasErr = res.errors > 0;
  if (hasErr && !res.observations.length) html += '<div class="warn">버스 정보를 다 받지 못했어요. 잠시 후 다시 확인해요</div>';
  if (res.observations.length) {
    html += res.observations.map(function (o) {
      return '<div class="bus"><span>' + esc(o.routeno) + '번</span><span class="when">' + esc(formatEta(o.eta_min)) + "</span></div>";
    }).join("");
    if (hasErr) html += '<p class="note">일부 정류장 정보가 늦어요</p>';
  } else if (!hasErr) {
    html += '<div class="none">지금 오는 버스 없음</div>';
  }
  return html;
}

var TIME_TITLE = { dongmyeong: "동명행", hakmyeong: "학명리행" };

function renderSlots(rows) {
  if (!rows || !rows.length) return '<p class="note">아직 기록이 모이는 중이에요</p>';
  // 버스 번호 | 평균 시각 | 최소~최대 시각 (한 표). 노선별 집계(collector/stats.py)라 행마다 번호가 있다.
  // 예전 stats.json(번호 없음)이 남아 있어도 깨지지 않게 "-" 로 표시한다.
  return '<table class="times"><thead><tr><th>버스</th><th>평균</th><th>최소~최대</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr><td>' + (r.routeno ? esc(r.routeno) + "번" : "-") + '</td><td>' + esc(r.avg_time) + '</td><td>' +
        esc(r.min_time) + "~" + esc(r.max_time) + '<small>' + esc(r.sample_count) + '일 기록</small></td></tr>';
    }).join("") + "</tbody></table>";
}

// 시간표는 방향별 박스로 항상 보여준다(동명행 / 학명리행). 박스를 터치하면 펴고 접는다(접으면 표를 숨긴다).
function renderTimeBox(dir, stats, folded) {
  var rows = stats ? stats[dir] : null;
  return '<section class="card" data-fold="' + dir + '" role="button" tabindex="0" aria-expanded="' + (folded ? "false" : "true") + '"><h2>' +
    esc(TIME_TITLE[dir]) + "</h2>" + (folded ? '<p class="note">눌러서 펼치기</p>' : renderSlots(rows)) + "</section>";
}

// 기점·종점 기준 참고 시간표. 변환·보정 없이 원본 시각 그대로 표시한다.
function renderReference(tt) {
  if (!tt || !Array.isArray(tt.routes) || !tt.routes.length) return "";
  var html = "";
  if (tt.note) html += '<div class="notice stale">' + esc(tt.note) + '</div>';
  html += tt.routes.map(function (r) {
    var trips = (r.trips || []).map(function (t) {
      var v = t.variant ? ' (' + esc(t.variant) + ')' : '';
      if (t.arrive) return '<div class="trip">' + esc(t.from) + ' <b>' + esc(t.depart) + '</b> → ' + esc(t.to) + ' ' + esc(t.arrive) + v + '</div>';
      return '<div class="trip">' + esc(t.from) + ' <b>' + esc(t.depart) + '</b> 출발 → ' + esc(t.to) + v + '</div>';
    }).join("");
    var stops = (r.stop_times || []).map(function (s) {
      return '<div class="trip">' + esc(s.stop) + ' (' + esc(s.direction) + ') 통과: ' + (s.times || []).map(esc).join(", ") + '</div>';
    }).join("");
    return '<div class="rt"><div><b>' + esc(r.routeno) + '번</b> <span class="muted">' + esc(r.path) + '</span>' + (r.source ? '<br><small class="muted">' + esc(r.source) + '</small>' : '') + '</div>' + trips + stops + '</div>';
  }).join("");
  if (Array.isArray(tt.missing) && tt.missing.length) {
    html += '<p class="muted">시간표 없음: ' + tt.missing.map(esc).join(", ") + '</p>';
  }
  if (tt.source) html += '<p class="muted">' + esc(tt.source) + '</p>';
  return html;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { isAllowed: isAllowed, parseArrivals: parseArrivals, selectArrivals: selectArrivals, buildDirection: buildDirection, parseAllResponse: parseAllResponse, renderCard: renderCard, renderSlots: renderSlots, renderTimeBox: renderTimeBox, validEta: validEta, formatEta: formatEta, countdownText: countdownText, applyCountdown: applyCountdown, loadEtaMemo: loadEtaMemo, trackingUsable: trackingUsable, mergeLastLoc: mergeLastLoc, loadLastLoc: loadLastLoc, fillFromBis: fillFromBis, liveRows: liveRows, renderReference: renderReference, parseBusLocations: parseBusLocations, parseLocResponse: parseLocResponse, buildTracking: buildTracking, formatAway: formatAway };
}

if (typeof document !== "undefined") {
  (function () {
    var LOC_CARRY_MS = 240000;  // 위치를 못 받은 노선은 직전 위치를 4분까지 이어 쓴다
    var state = { stats: null, latest: null, res: { dongmyeong: null, hakmyeong: null },
      checkedAt: null, loading: false, refOpen: false, etaEnd: readEtaMemo(), good: {}, lastLoc: readStored("lastLoc", function (t) { return loadLastLoc(t, Date.now(), LOC_CARRY_MS); }), fold: readFold(),
      bisCfg: null };
    var MAX_INFLIGHT = 3, MAX_ATTEMPTS = 3;
    // 버스정보시스템 정류장 설정(② 와 같은 bis/routes.json). 못 읽거나 bis.js 가 없으면 TAGO 만으로 동작한다.
    var bisCfgReady = window.BisLive ? getJson("bis/routes.json").then(function (r) { if (r.data && r.data.stops) state.bisCfg = r.data; }) : Promise.resolve();
    var elRefresh = document.getElementById("refresh");
    var elChecked = document.getElementById("checked");
    var elTimes = document.getElementById("times");

    function drawCards() {
      DIRS.forEach(function (d) {
        document.getElementById("card-" + d).innerHTML = renderCard(d, state.res[d]);
      });
      elRefresh.disabled = state.loading;
      elRefresh.textContent = state.loading ? "확인 중…" : "새로고침";
      elChecked.textContent = state.checkedAt ? (state.live ? "실시간 확인 " : "실시간 연결 안 됨 · ") + clockHMS(state.checkedAt) : "";
    }
    function drawTimes() {
      elTimes.innerHTML = DIRS.map(function (d) { return renderTimeBox(d, state.stats, state.fold[d]); }).join("");
    }
    // 펴기/접기 상태는 이 기기에만 기억한다(못 읽으면 펼친 채로 시작)
    function readFold() {
      try { return JSON.parse(localStorage.getItem("timesFold")) || {}; } catch (e) { return {}; }
    }
    // 받은 도착 시각 기억도 이 기기에 저장해 앱을 다시 열어도 이어서 줄인다(못 읽으면 빈 기억으로 시작)
    function readEtaMemo() {
      try { return loadEtaMemo(localStorage.getItem("etaMemo"), Date.now()); } catch (e) { return {}; }
    }
    function readStored(key, load) {
      try { return load(localStorage.getItem(key)); } catch (e) { return {}; }
    }
    // 받은 시간 기억 + 직전 버스 위치를 저장한다(앱을 다시 열어도 이어 쓴다)
    function saveEtaMemo() {
      try {
        localStorage.setItem("etaMemo", JSON.stringify(state.etaEnd));
        localStorage.setItem("lastLoc", JSON.stringify(state.lastLoc));
      } catch (e) { /* 저장 못 해도 동작은 한다 */ }
    }
    function toggleFold(el) {
      var box = el.closest ? el.closest("[data-fold]") : null;
      if (!box) return;
      var d = box.getAttribute("data-fold");
      state.fold[d] = !state.fold[d];
      try { localStorage.setItem("timesFold", JSON.stringify(state.fold)); } catch (e) { /* 기억 못 해도 동작은 한다 */ }
      drawTimes();
      var again = elTimes.querySelector('[data-fold="' + d + '"]');
      if (again) again.focus();
    }
    function onKey(fn) {
      return function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(e); } };
    }

    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    function getJson(url) {
      var bust = url + (url.includes("?") ? "&" : "?") + "t=" + Date.now();
      return fetch(bust, { cache: "no-store" }).then(function (r) {
        if (r.status === 404) return { missing: true };
        if (!r.ok) return { failed: true };
        return r.json().then(function (data) { return { data: data }; });
      }).catch(function () { return { failed: true }; });
    }
    function retrying(fn, maxAttempts) {
      function attempt(n) {
        return fn().catch(function (e) {
          if (n >= maxAttempts) throw e;
          return sleep(n * 1000).then(function () { return attempt(n + 1); });
        });
      }
      return attempt(1);
    }

    function cfg() {
      var c = window.LIVE_CONFIG;
      return c && c.relayUrl && c.directions ? c : null;
    }

    // 1순위: 중계 /all 한 번으로 전부 (재시도는 중계가 한다). 12초 안에 못 받으면 null.
    function fetchAll(c, fresh, meta) {
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, 15000); // 중계 최악 ~12.5초(9초 예산 + 진행 중 1회 3.5초)보다 길게
      return fetch(c.relayUrl + "/all" + (fresh ? "?fresh=1" : ""), { cache: "no-store", signal: ctl.signal }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).then(function (j) {
        if (!j || !j.results) throw new Error("bad /all");
        if (meta) meta.arrAt = j.fetched_at;  // 중계가 TAGO 에서 받은 시각 - 카운트다운 기준(캐시 나이 보정)
        return parseAllResponse(j);
      }).catch(function () { return null; }).then(function (m) { clearTimeout(timer); return m; });
    }

    // 0순위: 중계 /loc — 운행 중인 버스의 현재 위치. 중계에 /loc 가 없거나 전부 실패하면 null(기존 /all 로 대체).
    function fetchLoc(c, fresh) {
      var ctl = new AbortController();
      var timer = setTimeout(function () { ctl.abort(); }, 15000);
      return fetch(c.relayUrl + "/loc" + (fresh ? "?fresh=1" : ""), { cache: "no-store", signal: ctl.signal }).then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      }).then(function (j) {
        if (!j || !j.results) throw new Error("bad /loc");
        var m = parseLocResponse(j);
        var anyOk = Object.keys(m).some(function (k) { return m[k].ok; });
        return anyOk ? m : null;
      }).catch(function () { return null; }).then(function (m) { clearTimeout(timer); return m; });
    }

    // 2순위: 정류소별 /arrivals (동시 3개)
    function fetchEach(c) {
      var seen = {}, regs = [];
      DIRS.forEach(function (d) {
        ((c.directions[d] || {}).registrations || []).forEach(function (r) {
          var k = r.city_code + ":" + r.node_id;
          if (!seen[k]) { seen[k] = 1; regs.push(r); }
        });
      });
      var byKey = {}, next = 0;
      function worker() {
        if (next >= regs.length) return Promise.resolve();
        var reg = regs[next++], k = reg.city_code + ":" + reg.node_id;
        var url = c.relayUrl + "/arrivals?city=" + encodeURIComponent(reg.city_code) + "&node=" + encodeURIComponent(reg.node_id);
        return retrying(function () {
          return fetch(url, { cache: "no-store" }).then(function (r) { return r.json(); }).then(parseArrivals);
        }, MAX_ATTEMPTS).then(function (list) { byKey[k] = { ok: true, list: list }; })
          .catch(function () { byKey[k] = { ok: false }; })
          .then(worker);
      }
      var ws = [];
      for (var i = 0; i < Math.min(MAX_INFLIGHT, regs.length); i++) ws.push(worker());
      return Promise.all(ws).then(function () { return byKey; });
    }

    function snapshot(dir) {
      var e = state.latest && state.latest[dir];
      if (!e) return null;
      var t = Date.parse(e.polled_at);
      var obs = (e.observations || []).filter(function (o) { return validEta(o.eta_min); })
        .sort(function (a, b) { return Number(a.eta_min) - Number(b.eta_min); });
      return { observations: obs, errors: (e.errors && e.errors.length) || 0, snapshotAt: isNaN(t) ? "이전" : clockHM(t) };
    }

    var seq = 0;
    function load(fresh) {
      var my = ++seq;
      state.loading = true;
      drawCards();
      var c = cfg();
      var got = { loc: null, arr: null, arrAt: null, locDone: false, bis: null };
      // 위치(/loc)와 도착정보(/all)는 먼저 오는 것부터 그린다(전부 기다리면 느리다). 이전에 받은 시간은 계속 줄고 있어서
      // 갱신하는 동안에도 사라지지 않는다. /loc 가 안 되면 도착정보만, 둘 다 안 되면 정류소별 /arrivals, 그래도 안 되면 저장된 기록.
      function paint(final) {
        if (my !== seq) return;
        var now = Date.now(), t = Date.parse(got.arrAt), age = isNaN(t) ? 0 : now - t;
        if (age < 0 || age > 90000) age = 0;  // 기기 시계가 어긋났거나 너무 오래된 값은 믿지 않는다
        DIRS.forEach(function (d) {
          var dc = c && c.directions[d];
          // 위치는 받은 것 + (못 받은 노선은) 직전에 받은 위치를 잠깐 이어 쓴다. 앱을 막 열어 위치가 아직 안 왔어도
          // 기기에 저장해 둔 직전 위치(4분 이내)가 있으면 그걸로 먼저 보여준다.
          var tracked = null;
          if (dc && (got.locDone || Object.keys(state.lastLoc).length)) {
            var mg = mergeLastLoc(got.loc || {}, state.lastLoc, now, LOC_CARRY_MS);
            if (Object.keys(mg.byRoute).some(function (k) { return mg.byRoute[k].ok; })) {
              tracked = buildTracking(dc, mg.byRoute, got.arr);
              if (!trackingUsable(tracked, dc)) tracked = null;
              else tracked.carried = (dc.tracked || []).filter(function (t) { var e = mg.byRoute[t.city_code + ":" + t.routeid]; return e && e.carried; }).length;
            }
          }
          var live = got.arr && dc ? buildDirection(dc, got.arr) : null;
          var bisRows = got.bis && state.bisCfg ? window.BisLive.directionRows(state.bisCfg, d, got.bis) : null;
          // 위치가 아직 안 왔는데 도착정보만 먼저 왔으면: 이미 보이는 화면은 도착정보만의 모양으로 바꾸지 않고(위치가 오면 바로 그려진다),
          // 처음 여는 중이면 보여줄 버스가 있을 때만 그린다 - 위치도 안 보고 "버스 없음"이라고 먼저 말하지 않는다
          // (2026-10-24 "새로고침하니 버스 다 사라졌어 ... 다시 또 나타나긴 했는데").
          if (!tracked && live && !final && !got.locDone && (state.res[d] || (!live.observations.length && !(bisRows && bisRows.length)))) return;
          if (!tracked && live) { live.buses = liveRows(live.observations); live.fallback = got.locDone; }
          var r = tracked || live;
          // TAGO 를 하나도 못 받았어도 버스정보시스템 줄이 있으면 그걸로 보여준다(TAGO 를 못 받은 건 "늦어요"로 알린다)
          if (!r && bisRows && bisRows.length) r = { buses: [], errors: got.locDone || final ? 1 : 0 };
          if (r) {
            if (bisRows) fillFromBis(r.buses, bisRows);
            applyCountdown(r.buses || [], state.etaEnd, d, now, age);
            if (r.buses) r.buses = r.buses.filter(function (b) { return !b.stale; });
            state.good[d] = { res: r, at: now };
          } else if (final) {
            // 이번에 못 받았으면 5분 안에 받아 둔 실시간 결과를 계속 보여준다(시간도 계속 줄어든다). 그보다 오래됐으면 저장된 기록.
            var g = state.good[d];
            r = g && now - g.at < 300000 ? Object.assign({}, g.res, { snapshotAt: clockHMS(g.at) }) : (snapshot(d) || { observations: [], errors: 1 });
          } else {
            return;
          }
          state.res[d] = r;
        });
        state.checkedAt = now;
        state.live = !!(got.loc || got.arr || got.bis);
        saveEtaMemo();
        drawCards();
      }
      var pLoc = c ? fetchLoc(c, fresh).then(function (m) { got.loc = m; got.locDone = true; paint(false); }) : Promise.resolve();
      var pArr = c ? fetchAll(c, fresh, got).then(function (m) { got.arr = m; if (m) paint(false); }) : Promise.resolve();
      var pStats = getJson("data/stats.json").then(function (r) {
        if (my === seq && !r.failed) { state.stats = r.missing ? null : r.data; drawTimes(); }
      });
      var pLatest = getJson("data/latest.json").then(function (r) { if (!r.failed) state.latest = r.missing ? null : r.data; });
      // 버스정보시스템(칠곡군, 칠곡3·급행9-3 은 대구): TAGO 가 시간을 안 주는 버스의 시간. 느려서(10초 안팎) 기다리지 않고 오는 대로 그린다.
      if (c) bisCfgReady.then(function () {
        if (my !== seq || !state.bisCfg) return;
        var sids = Object.keys(state.bisCfg.stops);
        return Promise.all(sids.map(function (sid) { return window.BisLive.fetchStop(c.relayUrl, state.bisCfg, sid); })).then(function (lists) {
          var p = {}, n = 0;
          sids.forEach(function (sid, i) { if (lists[i]) { p[sid] = lists[i]; n++; } });
          if (n) { got.bis = p; paint(false); }
        });
      });
      return Promise.all([pLoc, pArr, pStats, pLatest]).then(function () {
        if (my !== seq) return;
        if (c && !got.loc && !got.arr) return fetchEach(c).then(function (m) { got.arr = m; });
      }).then(function () {
        if (my !== seq) return;
        state.loading = false;
        paint(true);
      });
    }

    // 버튼은 중계 캐시를 건너뛰고 지금 바로 다시 받는다. 자동 새로고침(30초)은 캐시를 써도 된다.
    elRefresh.addEventListener("click", function () { load(true); });
    // 방향 카드를 터치해도 새로고침(확인 중이면 무시). 위 시간표 박스는 터치하면 펴고 접는다.
    DIRS.forEach(function (d) {
      var card = document.getElementById("card-" + d);
      card.setAttribute("role", "button");
      card.tabIndex = 0;
      function tap() { if (!state.loading) load(true); }
      card.addEventListener("click", tap);
      card.addEventListener("keydown", onKey(tap));
    });
    elTimes.addEventListener("click", function (e) { toggleFold(e.target); });
    elTimes.addEventListener("keydown", onKey(function (e) { toggleFold(e.target); }));
    document.getElementById("refbtn").addEventListener("click", function () {
      state.refOpen = !state.refOpen;
      document.getElementById("refbody").hidden = !state.refOpen;
      this.setAttribute("aria-expanded", String(state.refOpen));
    });
    // 참고 시간표는 정적 데이터라 한 번만 불러온다. 없거나 실패하면 숨긴 채 둔다.
    getJson("timetable.json").then(function (res) {
      var html = res.data ? renderReference(res.data) : "";
      if (!html) return;
      document.getElementById("refbody").innerHTML = html;
      document.getElementById("reference").hidden = false;
    });

    // 30초마다 자동 새로고침 (화면이 보일 때만). 돌아오면 즉시 새로고침. 이전 결과는 계속 보인다.
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(); });
    setInterval(function () { if (!document.hidden) load(); }, 30000);
    // 1초마다 남은 시간 숫자만 갱신한다(카드를 다시 그리지 않는다).
    setInterval(function () {
      if (document.hidden) return;
      var now = Date.now();
      Array.prototype.forEach.call(document.querySelectorAll("[data-end]"), function (el) {
        el.textContent = countdownText(Number(el.getAttribute("data-end")), now);
      });
    }, 1000);
    drawTimes();
    load();
  })();
}
