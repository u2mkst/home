"use strict";
/* 노션 "웹에 공개" 페이지에서 시험 순위를 만든다 (로그인 화면 대시보드용 공개 데이터).
   ※ 노션의 공식 API가 아니라 공개 페이지가 화면을 그릴 때 쓰는 내부 주소(loadCachedPageChunkV2 / queryCollection /
     syncRecordValuesMain)를 읽는다. 토큰은 필요 없지만 노션이 바꾸면 깨질 수 있고, 페이지가 계속 "웹에 공개"여야 한다.
     그래서 ①필요한 열이 없으면 바로 schema_changed 로 실패하고(잘못된 값을 내보내지 않는다), ②상위 코드(examRanking.js)가
     직전 성공 결과를 계속 보여 주며, ③결과를 서버·엣지에 오래 캐시한다.
   - 점수는 노션의 수식 열이라 공개 데이터에 값이 없다. 그래서 점수 = 총문항 − 오답(맞은 문항 수),
     정답률 = 맞은 수 ÷ 총문항 으로 우리가 계산한다. 순위는 정답률 기준.
   - 화면에는 닉네임과 정답률만 나간다. **닉네임이 비어 있거나 실명과 같은/실명을 담은 닉네임이면** 학생 페이지 제목(이름)을
     읽어 서버에서 "홍*동"처럼 가운데 글자를 가린 값으로 바꾼다. 이름을 확인하지 못하면 닉네임이 있어도 "익명"으로 내보내고,
     이름 조회가 통째로 실패하면 순위를 내보내지 않는다(안전 쪽으로 실패). 실명은 요청 처리 중 지역 변수로만 존재하고
     응답·캐시·로그 어디에도 남지 않는다.
   - fetch를 주입할 수 있어서 네트워크 없이 단위 테스트가 가능하다(notionPublic.test.js). */

const DEFAULTS = {
    host: "cool-sailboat-c27.notion.site",
    scoresPageId: "207ddfb92ee280f49a8cde3a55e905fd", // 학생별성적
    examsPageId: "207ddfb92ee28019bc0feb71b7ce73fe", // 시험DB
};

const REQUIRED_SCORE_PROPS = ["시험지", "학생이름", "닉네임", "총문항", "오답"];
const REQUIRED_EXAM_PROPS = ["이름", "날짜", "학년"];

const GRADE_ORDER = ["중1", "중2", "중3", "고1", "고2", "고3"];
const ANONYMOUS_NICKNAME = "익명";
const MAX_NICKNAME_LENGTH = 12;
const TOP_N = 10;
const MIN_PARTICIPANTS = 5; // 같은 학년의 해당 일정에 유효한 성적이 합계 5건 이상일 때 표시한다.
const MAX_EXAM_AGE_DAYS = 10; // 오늘을 포함해 최근 10일 동안 입력된 성적만 표시한다.
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const MAX_ROWS = 20000;
const REQUEST_TIMEOUT_MS = 25000;
const NAME_LOOKUP_BATCH = 100;

class PublicNotionError extends Error {
    constructor(message, code = "notion_unavailable") {
        super(message);
        this.name = "PublicNotionError";
        this.code = code;
    }
}

function configFromEnv(env = process.env) {
    return {
        host: env.NOTION_PUBLIC_HOST || DEFAULTS.host,
        scoresPageId: env.NOTION_PUBLIC_SCORES_PAGE_ID || DEFAULTS.scoresPageId,
        examsPageId: env.NOTION_PUBLIC_EXAMS_PAGE_ID || DEFAULTS.examsPageId,
    };
}

// ---------- 공개 페이지 내부 주소 호출 ----------
function createPublicClient({ host = DEFAULTS.host, fetchImpl } = {}) {
    const doFetch = fetchImpl || ((...args) => fetch(...args));
    async function post(endpoint, body) {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS) : null;
        try {
            const res = await doFetch(`https://${host}/api/v3/${endpoint}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
                signal: ctrl ? ctrl.signal : undefined,
            });
            if (!res.ok) throw new PublicNotionError(`Notion public ${endpoint} ${res.status}`);
            return await res.json();
        } catch (e) {
            if (e instanceof PublicNotionError) throw e;
            throw new PublicNotionError(`Notion public ${endpoint} failed: ${e && e.name === "AbortError" ? "timeout" : "network"}`);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
    return { post };
}

function uuid(hex) {
    const h = String(hex).replace(/-/g, "");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function blockValue(b) {
    if (!b) return null;
    const v = b.value && b.value.value ? b.value.value : b.value;
    return v || null;
}

// ---------- 속성 값 꺼내기 (공개 페이지 형식: [["글자"], ["‣", [["p", id]]], ["‣", [["d", {start_date}]]] ...]) ----------
function textOf(prop) {
    if (!Array.isArray(prop)) return "";
    return prop.map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" && seg[0] !== "‣" ? seg[0] : "")).join("");
}

function numberOf(prop) {
    const s = textOf(prop).trim().replace(/,/g, "");
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
}

function relationIds(prop) {
    const out = [];
    if (!Array.isArray(prop)) return out;
    for (const seg of prop) {
        if (!Array.isArray(seg) || !Array.isArray(seg[1])) continue;
        for (const ann of seg[1]) {
            if (Array.isArray(ann) && ann[0] === "p" && typeof ann[1] === "string") out.push(ann[1]);
        }
    }
    return out;
}

function dateOf(prop) {
    if (!Array.isArray(prop)) return null;
    for (const seg of prop) {
        if (!Array.isArray(seg) || !Array.isArray(seg[1])) continue;
        for (const ann of seg[1]) {
            if (Array.isArray(ann) && ann[0] === "d" && ann[1] && ann[1].start_date) return String(ann[1].start_date);
        }
    }
    return null;
}

// ---------- 닉네임 / 이름 가리기 ----------
// 닉네임은 공개 화면에 그대로 나가므로 제어문자를 지우고 길이를 제한한다. 비어 있으면 null(→ 가린 이름 사용).
function cleanNickname(raw) {
    const s = String(raw == null ? "" : raw).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NICKNAME_LENGTH).trim();
    return s || null;
}

// 실명을 "홍*동"처럼 가린다: 앞뒤 한 글자만 남기고 가운데를 *로(2글자는 "이*"). 이름 뒤 괄호(영문 표기 등)는 먼저 지운다.
function maskName(raw) {
    const s = String(raw == null ? "" : raw).normalize("NFC").replace(/[(\[（].*?[)\]）]/g, "").replace(/\s+/g, "");
    const chars = Array.from(s);
    if (chars.length === 0) return ANONYMOUS_NICKNAME;
    if (chars.length === 1) return "*";
    if (chars.length === 2) return chars[0] + "*";
    return chars[0] + "*".repeat(chars.length - 2) + chars[chars.length - 1];
}

// ---------- 데이터베이스(페이지) 읽기 ----------
async function loadDatabase(client, pageHexId, requiredProps, label) {
    const page = await client.post("loadCachedPageChunkV2", {
        page: { id: uuid(pageHexId) }, limit: 100, cursor: { stack: [] }, chunkNumber: 0, verticalColumns: false,
    });
    const rm = page && page.recordMap;
    const collections = rm && rm.collection ? Object.entries(rm.collection) : [];
    const views = rm && rm.collection_view ? Object.keys(rm.collection_view) : [];
    if (!collections.length || !views.length) throw new PublicNotionError(`${label}: no database on page`, "schema_changed");
    const [collectionId, rec] = collections[0];
    const schema = (blockValue(rec) || {}).schema || {};
    const keys = {};
    for (const [k, def] of Object.entries(schema)) keys[def.name] = k;
    for (const name of requiredProps) {
        if (!keys[name]) throw new PublicNotionError(`${label}: missing column "${name}"`, "schema_changed");
    }
    const q = await client.post("queryCollection", {
        collection: { id: collectionId, spaceId: page.spaceId },
        collectionView: { id: views[0], spaceId: page.spaceId },
        loader: { type: "reducer", reducers: { collection_group_results: { type: "results", limit: MAX_ROWS } }, searchQuery: "", userTimeZone: "Asia/Seoul" },
    });
    const result = q && q.result && q.result.reducerResults && q.result.reducerResults.collection_group_results;
    if (!result || !Array.isArray(result.blockIds)) throw new PublicNotionError(`${label}: unexpected query response`, "schema_changed");
    const blocks = (q.recordMap && q.recordMap.block) || {};
    const rows = [];
    for (const id of result.blockIds) {
        const v = blockValue(blocks[id]);
        if (!v || v.alive === false || !v.properties) continue;
        const createdAt = typeof v.created_time === "number" ? v.created_time : Date.parse(v.created_time);
        const kstDate = new Date(createdAt + KST_OFFSET_MS);
        rows.push({ id, props: v.properties, createdAt: Number.isFinite(kstDate.getTime()) ? createdAt : null });
    }
    return { keys, rows, spaceId: page.spaceId, truncated: result.hasMore === true };
}

function kstToday(now = new Date()) {
    return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

// 점수 = 맞은 문항 수(총문항 − 오답), 정답률(%) = 맞은 수 ÷ 총문항 (소수 첫째 자리). 말이 안 되는 값은 건너뛴다.
function computeResult(total, wrong) {
    if (!(total > 0) || wrong == null || wrong < 0 || wrong > total) return null;
    const correct = total - wrong;
    return { score: correct, total, rate: Math.round((correct / total) * 1000) / 10 };
}

// 정답률 내림차순, 동점은 같은 등수(1,2,2,4). 컷오프 등수에 걸린 동점자는 모두 포함한다.
function buildRanking(entries, topN = TOP_N) {
    const sorted = [...entries].sort((a, b) => b.rate - a.rate || b.score - a.score);
    const ranked = sorted.map((e) => ({ ...e, rank: 1 + sorted.filter((o) => o.rate > e.rate).length }));
    if (ranked.length <= topN) return ranked;
    const cutoffRank = ranked[topN - 1].rank;
    return ranked.filter((e) => e.rank <= cutoffRank);
}

// 시험 이름에 학년(중1·중2·중3·고1·고2·고3)이 들어 있으면 노션의 "학년" 칸보다 이름을 우선한다(칸을 잘못 적어도 탭이 어긋나지 않게).
// "중1-2"의 뒤 숫자는 학기라서 학년이 되면 안 되므로, 학교급 글자 바로 뒤의 숫자 한 자리만 학년으로 읽고 이름에서 가장 먼저 나온 것을 쓴다.
// 학교 이름의 "…중(2020)" 같은 글자는 뒤에 숫자가 바로 오지 않아 걸리지 않는다. 이름에서 못 찾으면 노션 칸의 값을 그대로 쓴다.
function gradeFromName(name, fallback) {
    const m = /(중|고)\s*([1-3])(?![0-9])/.exec(String(name == null ? "" : name));
    return m ? m[1] + m[2] : fallback;
}

function gradeSortKey(g) {
    const i = GRADE_ORDER.indexOf(g);
    return i === -1 ? GRADE_ORDER.length : i;
}

// ---------- 닉네임이 실명을 담고 있는지 / 학생 이름 조회 ----------
function normalizeForCompare(s) {
    return String(s == null ? "" : s).normalize("NFC").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
}

// 닉네임이 실명을 드러내는가: 실명과 같거나, 실명을 포함하거나, 이름(성을 뺀 두 글자)을 포함하거나, 실명의 일부(2글자 이상)이면 true.
// 오탐(우연히 겹치는 글자)은 안전 쪽이라 허용한다 — 걸리면 닉네임 대신 가린 이름이 나간다.
function leaksRealName(nickname, realName) {
    const n = normalizeForCompare(nickname);
    const r = normalizeForCompare(String(realName == null ? "" : realName).replace(/[(\[（].*?[)\]）]/g, ""));
    if (r.length < 2 || !n) return false;
    if (n.includes(r)) return true;
    if (r.length >= 3 && n.includes(r.slice(-2))) return true;
    if (n.length >= 2 && r.includes(n)) return true;
    return false;
}

// 닉네임이 (본인이 아닌) 다른 학생의 실명을 그대로 담았는가: 3글자 이상 실명과 같거나 포함하면 true.
// 흔한 낱말과 우연히 겹치는 일을 줄이려고 다른 학생과는 전체 이름 비교만 한다.
function leaksOtherRealName(nickname, otherNames) {
    const n = normalizeForCompare(nickname);
    if (!n) return false;
    for (const name of otherNames) if (name.length >= 3 && n.includes(name)) return true;
    return false;
}

// 학생 페이지들의 제목(이름)을 한 번에 읽는다(100개씩). 이 Map은 요청 처리 중에만 쓰고 버린다(캐시·저장 금지).
// 요청 자체가 실패하면 닉네임이 실명인지 확인할 수 없으므로 순위를 내보내지 않고 오류로 처리한다.
async function studentTitles(client, spaceId, pageIds) {
    const ids = [...new Set(pageIds.filter(Boolean))];
    const titles = new Map();
    for (let i = 0; i < ids.length; i += NAME_LOOKUP_BATCH) {
        const batch = ids.slice(i, i + NAME_LOOKUP_BATCH);
        let res;
        try {
            res = await client.post("syncRecordValuesMain", {
                requests: batch.map((id) => ({ pointer: { table: "block", id, spaceId }, version: -1 })),
            });
        } catch (e) {
            throw new PublicNotionError("student name lookup failed", "name_lookup_failed");
        }
        const blocks = (res && res.recordMap && res.recordMap.block) || {};
        for (const id of batch) {
            const v = blockValue(blocks[id]);
            const title = v && v.properties ? textOf(v.properties.title) : "";
            if (title.trim()) titles.set(id, title);
        }
    }
    return titles;
}

// 화면에 내보낼 이름: 이름을 확인 못 하면 익명 / 닉네임이 없거나 실명을 담았으면 가린 이름 / 아니면 닉네임.
function displayName(entry, titles, otherNames = []) {
    const real = titles.get(entry.studentPageId);
    if (!real) return ANONYMOUS_NICKNAME;
    if (!entry.nickname || leaksRealName(entry.nickname, real) || leaksOtherRealName(entry.nickname, otherNames)) return maskName(real);
    return entry.nickname;
}

// 한 시험에서 **같은 학생(노션 학생 페이지가 같음)**의 성적이 같은 점수(맞은 수·총 문항)로 두 번 이상 들어 있으면 한 줄만 남긴다(노션에 같은 성적이 중복 입력된 경우).
// 닉네임이 같아도 학생이 다르면 서로 다른 사람이므로 그대로 둔다(예: 닉네임이 같은 두 학생). 학생 연결이 없는 줄은 같은 사람인지 알 수 없어 합치지 않는다.
// 같은 학생이라도 점수가 다르면(재응시 등) 그대로 둔다.
function dedupeEntries(entries) {
    const seen = new Set();
    return entries.filter((e) => {
        if (!e.studentPageId) return true;
        const key = `${e.studentPageId}|${e.score}|${e.total}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

// 화면에 나가는 순위 안에서 같은 이름을 쓰는 서로 다른 학생이 있으면 이름 뒤에 ①②…를 붙여 구분한다(순위가 높은 학생부터 ①).
// 학생 구분은 노션 학생 페이지 기준이라, 같은 학생이 여러 줄이면 같은 번호를 쓰고, 이름이 겹치지 않는 학생에게는 아무것도 붙이지 않는다.
function numberSameNames(rows) { // rows: [{ name, studentPageId }]
    const groups = new Map(); // 이름 -> 순위 순으로 본 서로 다른 학생 키 목록
    const keyOf = (r, i) => r.studentPageId || `#${i}`; // 학생 연결이 없으면 줄마다 다른 사람으로 본다
    rows.forEach((r, i) => {
        if (!groups.has(r.name)) groups.set(r.name, []);
        const g = groups.get(r.name), k = keyOf(r, i);
        if (!g.includes(k)) g.push(k);
    });
    return rows.map((r, i) => {
        const g = groups.get(r.name);
        if (g.length < 2 || r.name === ANONYMOUS_NICKNAME) return r.name; // 확인되지 않은 익명 이름은 번호를 붙이지 않는다
        const n = g.indexOf(keyOf(r, i)) + 1;
        return `${r.name} ${n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`}`;
    });
}

// ---------- 학년별 최근 시험 순위 ----------
function examSessions(exam, scoresByDate) {
    const dates = [...scoresByDate.keys()].sort().reverse();
    const sessions = [];
    while (dates.length) {
        const endDate = dates.shift();
        const endDay = new Date(endDate);
        const weekday = endDay.getUTCDay(); // endDate는 한국 시간 기준 달력 날짜다.
        const previousDay = new Date(endDay.getTime() - DAY_MS).toISOString().slice(0, 10);
        // 같은 시험지의 월·화와 수·목만 이틀 일정으로 묶는다.
        const joinsPreviousDay = (weekday === 2 || weekday === 4) && dates[0] === previousDay;
        const startDate = joinsPreviousDay ? dates.shift() : endDate;
        const entries = scoresByDate.get(endDate);
        sessions.push({
            exam, startDate, endDate,
            entries: dedupeEntries(startDate === endDate ? entries : [...entries, ...scoresByDate.get(startDate)]),
        });
    }
    return sessions;
}

function pickRecentSessions(sessions, minParticipants) {
    sessions.sort((a, b) => b.endDate.localeCompare(a.endDate) || a.startDate.localeCompare(b.startDate));
    const seenWindows = new Set();
    for (const anchor of sessions) {
        const windowKey = `${anchor.startDate}:${anchor.endDate}`;
        if (seenWindows.has(windowKey)) continue;
        seenWindows.add(windowKey);

        // 같은 학년의 다른 시험도 기준 일정 안에 있는 성적만 합친다.
        const combined = sessions.filter((session) => session.startDate >= anchor.startDate && session.endDate <= anchor.endDate);
        if (combined.reduce((count, s) => count + s.entries.length, 0) >= minParticipants) {
            return { examDate: anchor.exam.date || anchor.endDate, sessions: combined.sort((a, b) => a.exam.name.localeCompare(b.exam.name, "ko")) };
        }
    }
    return null;
}

function oldestRankingDate(today, maxAgeDays = MAX_EXAM_AGE_DAYS) {
    return new Date(Date.parse(today) - (maxAgeDays - 1) * DAY_MS).toISOString().slice(0, 10);
}

async function getExamRankings(client, config = DEFAULTS, { now = new Date(), topN = TOP_N, minParticipants = MIN_PARTICIPANTS, maxAgeDays = MAX_EXAM_AGE_DAYS } = {}) {
    const [examsDb, scoresDb] = await Promise.all([
        loadDatabase(client, config.examsPageId, REQUIRED_EXAM_PROPS, "시험DB"),
        loadDatabase(client, config.scoresPageId, REQUIRED_SCORE_PROPS, "학생별성적"),
    ]);
    if (scoresDb.truncated) console.error("exam ranking: score rows truncated at", MAX_ROWS);

    const today = kstToday(now);
    const oldestDate = oldestRankingDate(today, maxAgeDays);
    const exams = new Map();
    const examDates = new Map();
    for (const r of examsDb.rows) {
        const name = textOf(r.props[examsDb.keys["이름"]]).trim();
        const grade = gradeFromName(name, textOf(r.props[examsDb.keys["학년"]]).trim());
        const rawDate = dateOf(r.props[examsDb.keys["날짜"]]);
        const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && Number.isFinite(Date.parse(rawDate)) ? rawDate : null;
        examDates.set(r.id, date);
        if (!grade || !name || (date && date > today)) continue;
        exams.set(r.id, { id: r.id, grade, name, date });
    }

    // 빈 닉네임에는 가장 최근 성적 행의 닉네임을 이어 쓴다.
    const latestNick = new Map();
    const byExam = new Map();
    const scoreKeys = scoresDb.keys;
    for (const r of scoresDb.rows) {
        const examId = relationIds(r.props[scoreKeys["시험지"]])[0];
        const examDate = examDates.get(examId);
        const studentPageId = relationIds(r.props[scoreKeys["학생이름"]])[0] || null;
        const nickname = cleanNickname(textOf(r.props[scoreKeys["닉네임"]]));
        const createdDate = r.createdAt === null ? null : kstToday(new Date(r.createdAt));
        const inputDate = createdDate || examDate;
        if (studentPageId && nickname) {
            const timestamp = r.createdAt ?? (examDate ? Date.parse(`${examDate}T00:00:00+09:00`) : 0);
            const previous = latestNick.get(studentPageId);
            if (!previous || timestamp > previous.timestamp) latestNick.set(studentPageId, { timestamp, nickname });
        }

        if (!exams.has(examId) || !inputDate || inputDate > today || inputDate < oldestDate) continue;
        const result = computeResult(numberOf(r.props[scoreKeys["총문항"]]), numberOf(r.props[scoreKeys["오답"]]));
        if (!result) continue;
        if (!byExam.has(examId)) byExam.set(examId, new Map());
        const scoresByDate = byExam.get(examId);
        if (!scoresByDate.has(inputDate)) scoresByDate.set(inputDate, []);
        scoresByDate.get(inputDate).push({ nickname, studentPageId, ...result });
    }

    const byGrade = new Map();
    for (const [examId, scoresByDate] of byExam) {
        const exam = exams.get(examId);
        if (!byGrade.has(exam.grade)) byGrade.set(exam.grade, []);
        byGrade.get(exam.grade).push(...examSessions(exam, scoresByDate));
    }

    const picked = [];
    for (const grade of [...byGrade.keys()].sort((a, b) => gradeSortKey(a) - gradeSortKey(b) || a.localeCompare(b, "ko"))) {
        const selected = pickRecentSessions(byGrade.get(grade), minParticipants);
        if (selected) picked.push({ grade, ...selected });
    }

    // 닉네임에 다른 학생의 실명이 있어도 가릴 수 있도록 성적표의 학생 이름을 대조한다.
    const rosterIds = scoresDb.rows.map((r) => relationIds(r.props[scoreKeys["학생이름"]])[0]);
    const titles = await studentTitles(client, scoresDb.spaceId, rosterIds);
    const otherNames = [...titles.values()].map((t) => normalizeForCompare(String(t).replace(/[(\[（].*?[)\]）]/g, ""))).filter((n) => n.length >= 3);

    const grades = picked.map(({ grade, examDate, sessions }) => {
        const entries = sessions.flatMap(({ exam, entries }) => entries.map((entry) => ({
            ...entry,
            nickname: entry.nickname || latestNick.get(entry.studentPageId)?.nickname || "",
            examName: exam.name,
        })));
        const ranked = buildRanking(entries, topN);
        const shownNames = numberSameNames(ranked.map((e) => ({ name: displayName(e, titles, otherNames), studentPageId: e.studentPageId })));
        const rates = entries.map((e) => e.rate);
        const names = sessions.map(({ exam }) => exam.name);
        return {
            grade,
            exam: {
                name: names.join(" · "),
                names,
                date: examDate,
                inputStartDate: sessions.map((s) => s.startDate).sort()[0],
                inputEndDate: sessions.map((s) => s.endDate).sort().at(-1),
                participants: entries.length,
                avgRate: Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10,
                maxRate: Math.max(...rates),
                minRate: Math.min(...rates),
            },
            ranking: ranked.map((e, i) => ({
                rank: e.rank,
                nickname: shownNames[i],
                score: e.score,
                total: e.total,
                rate: e.rate,
                examName: e.examName,
            })),
        };
    });
    return { updatedAt: now.getTime(), grades };
}

module.exports = {
    MAX_EXAM_AGE_DAYS,
    PublicNotionError,
    DEFAULTS,
    configFromEnv,
    createPublicClient,
    textOf,
    numberOf,
    relationIds,
    dateOf,
    cleanNickname,
    maskName,
    computeResult,
    gradeFromName,
    buildRanking,
    dedupeEntries,
    numberSameNames,
    kstToday,
    oldestRankingDate,
    getExamRankings,
    leaksRealName,
    leaksOtherRealName,
    displayName,
};
