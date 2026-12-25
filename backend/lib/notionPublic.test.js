/* notionPublic.js / examRanking.js 단위 테스트. 네트워크 없이 가짜 fetch/client로 돈다.
   실행: node backend/lib/notionPublic.test.js
   fixture는 전부 가상의 이름·닉네임·점수다. 응답 모양은 실제 공개 페이지(2026-11 확인)의 형식을 따른다. */
"use strict";
const N = require("./notionPublic");
const { handleExamRanking, resetForTest } = require("./examRanking");
const { setCached } = require("./cache");

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.log("  ✗ FAIL:", msg); } }

const NOW = new Date("2026-11-25T03:00:00Z"); // KST 2026-11-25 12:00
const HISTORY_OPTIONS = { now: NOW, maxAgeDays: 90 }; // 과거 날짜의 공통 테스트 데이터도 포함한다.

// ---- 공개 페이지 속성 형식 만들기 ------------------------------------------
const txt = (s) => [[String(s)]];
const rel = (id) => [["‣", [["p", id]]]];
const date = (d) => [["‣", [["d", { type: "date", start_date: d }]]]];

// ---- 가짜 공개 노션 ------------------------------------------------------
// exams: [{id,name,grade,date}], scores: { examId: [{nick,total,wrong,real}] }
function makeClient({ exams = [], scores = {}, hideNames = [], dropExamColumn = null, spaceId = "space-1" } = {}) {
    const calls = [];
    const EXAMS_PAGE = "207ddfb9-2ee2-8019-bc0f-eb71b7ce73fe";
    const SCORES_PAGE = "207ddfb9-2ee2-80f4-9a8c-de3a55e905fd";
    const examSchema = { e1: { name: "이름" }, e2: { name: "날짜" }, e3: { name: "학년" }, e4: { name: "평균" } };
    if (dropExamColumn) for (const k of Object.keys(examSchema)) if (examSchema[k].name === dropExamColumn) delete examSchema[k];
    const scoreSchema = { s1: { name: "시험지" }, s2: { name: "학생이름" }, s3: { name: "닉네임" }, s4: { name: "총문항" }, s5: { name: "오답" }, s6: { name: "수강반" } };

    const examBlocks = {};
    for (const e of exams) examBlocks[e.id] = { value: { value: { alive: true, properties: { e1: txt(e.name), e2: e.date ? date(e.date) : undefined, e3: e.grade ? txt(e.grade) : undefined } } } };
    const scoreBlocks = {};
    const studentBlocks = {};
    let n = 0;
    for (const [examId, rows] of Object.entries(scores)) {
        for (const r of rows) {
            const id = "row-" + (n++);
            const sid = "stu-" + (r.real || "none");
            scoreBlocks[id] = { value: { value: { alive: r.alive !== false, created_time: r.createdAt, properties: { s1: rel(examId), s2: rel(sid), s3: txt(r.nick || ""), s4: txt(r.total), s5: txt(r.wrong), s6: txt("실명반_" + (r.real || "x")) } } } };
            if (r.real && !hideNames.includes(r.real)) studentBlocks[sid] = { value: { value: { properties: { title: txt(r.real) } } } };
        }
    }

    // 시험DB와 성적 페이지를 병렬로 부르므로 컬렉션 id로 구분한다: 페이지마다 다른 컬렉션 id를 돌려준다.
    const post = async (endpoint, body) => {
        calls.push({ endpoint, body });
        if (endpoint === "loadCachedPageChunkV2") {
            const isExams = body.page.id === EXAMS_PAGE;
            const cid = isExams ? "c-exams" : "c-scores";
            return { spaceId, recordMap: { collection: { [cid]: { value: { value: { schema: isExams ? examSchema : scoreSchema } } } }, collection_view: { v1: {} } } };
        }
        if (endpoint === "queryCollection") {
            const isExams = body.collection.id === "c-exams";
            const blocks = isExams ? examBlocks : scoreBlocks;
            return { result: { reducerResults: { collection_group_results: { blockIds: Object.keys(blocks), hasMore: false } } }, recordMap: { block: blocks } };
        }
        if (endpoint === "syncRecordValuesMain") {
            const block = {};
            for (const rq of body.requests) if (studentBlocks[rq.pointer.id]) block[rq.pointer.id] = studentBlocks[rq.pointer.id];
            return { recordMap: { block } };
        }
        throw new Error("unexpected endpoint " + endpoint);
    };
    return { post, calls };
}

(async () => {
    console.log("[공개 페이지 속성 읽기]");
    {
        ok(N.textOf(txt("25")) === "25" && N.textOf(null) === "", "글자");
        ok(N.numberOf(txt(" 1,234 ")) === 1234 && N.numberOf(txt("")) === null && N.numberOf(txt("abc")) === null, "숫자");
        ok(N.relationIds(rel("abc")).join() === "abc" && N.relationIds(undefined).length === 0, "연결 id");
        ok(N.dateOf(date("2026-10-05")) === "2026-10-05" && N.dateOf(txt("x")) === null, "날짜");
        ok(N.textOf([["‣", [["p", "x"]]]]) === "", "연결 표시 글자는 글자로 읽지 않는다");
    }

    console.log("[점수 계산: 맞은 문항 수 · 정답률]");
    {
        const r = N.computeResult(25, 3);
        ok(r.score === 22 && r.total === 25 && r.rate === 88, "25문항 오답 3 → 22점, 88%: " + JSON.stringify(r));
        ok(N.computeResult(22, 0).rate === 100 && N.computeResult(22, 22).score === 0, "만점/0점");
        ok(N.computeResult(23, 1).rate === 95.7, "소수 첫째 자리: " + N.computeResult(23, 1).rate);
        ok(N.computeResult(0, 0) === null && N.computeResult(20, -1) === null && N.computeResult(20, 21) === null && N.computeResult(20, null) === null && N.computeResult(null, 2) === null, "말이 안 되는 값은 건너뜀");
    }

    console.log("[닉네임 정리 / 이름 가리기]");
    {
        ok(N.cleanNickname("  별빛  ") === "별빛", "공백 제거");
        ok(N.cleanNickname("") === null && N.cleanNickname(null) === null && N.cleanNickname("  ") === null, "비면 null");
        ok(N.cleanNickname("가나다라마바사아자차카타파하") === "가나다라마바사아자차카타", "12자 제한");
        ok(N.cleanNickname("a\u0000b\nc") === "abc", "제어문자 제거");
        ok(N.maskName("홍길동") === "홍*동" && N.maskName("남궁민수") === "남**수" && N.maskName("이수") === "이*" && N.maskName("김") === "*", "가리기 규칙");
        ok(N.maskName("홍길동(Gildong)") === "홍*동" && N.maskName(" 홍 길 동 ") === "홍*동", "괄호 영문·공백 처리");
        ok(N.maskName("") === "익명" && N.maskName(null) === "익명", "빈 이름 → 익명");
    }

    console.log("[순위 계산]");
    {
        const e = (nickname, score, total, rate) => ({ nickname, score, total, rate });
        const r = N.buildRanking([e("a", 20, 22, 90.9), e("b", 22, 22, 100), e("c", 20, 22, 90.9), e("d", 15, 22, 68.2)]);
        ok(r.map((x) => x.nickname).join() === "b,a,c,d" && r.map((x) => x.rank).join() === "1,2,2,4", "정답률 내림차순·동점 같은 등수: " + r.map((x) => x.rank).join());
        const many = Array.from({ length: 15 }, (_, i) => e("n" + i, 22 - (i >> 1), 22, 100 - i));
        ok(N.buildRanking(many, 10).length === 10, "상위 10명");
        const tie = [...Array.from({ length: 9 }, (_, i) => e("n" + i, 22, 22, 100 - i)), e("t1", 10, 22, 45.5), e("t2", 10, 22, 45.5), e("t3", 10, 22, 45.5), e("low", 1, 22, 4.5)];
        ok(N.buildRanking(tie, 10).length === 12, "10위에 걸린 동점자는 모두 포함: " + N.buildRanking(tie, 10).length);
    }

    console.log("[시험 이름으로 학년 정하기]");
    {
        ok(N.gradeFromName("중1-2 내정중(2020) 기말 기출 유사", "중2") === "중1", "이름에 중1이 있으면 칸이 중2여도 중1");
        ok(N.gradeFromName("중1-2 이매중(2022) 기말 기출 유사", "중2") === "중1", "뒤의 '-2'(학기) 때문에 2학년이 되지 않음");
        ok(N.gradeFromName("중2-1 중간 가상", "중1") === "중2", "이름에 중2가 있으면 중2");
        ok(N.gradeFromName("중2 2학기 기말", "") === "중2", "칸이 비어 있어도 이름으로 정함");
        ok(N.gradeFromName("고1-2 기말", "중3") === "고1" && N.gradeFromName("고3 모의", "") === "고3", "고등 학년도 이름 우선");
        ok(N.gradeFromName("중 3-1 중간", "중1") === "중3", "글자 사이 공백이 있어도 인식");
        ok(N.gradeFromName("내정중(2020) 기말 기출", "중2") === "중2", "이름에 학년이 없으면 노션 칸의 값을 씀");
        ok(N.gradeFromName("중1-2 기말 / 중2 범위 포함", "") === "중1", "이름에서 가장 먼저 나온 학년을 씀");
        ok(N.gradeFromName("중12 특강", "중2") === "중2", "중12처럼 두 자리 숫자는 학년으로 읽지 않음");
        ok(N.gradeFromName(null, "중2") === "중2" && N.gradeFromName("", "") === "", "이름이 비어 있어도 안전");
    }

    console.log("[같은 학생의 같은 점수 중복 줄만 한 줄로]");
    {
        const e = (nickname, score, total, sid) => ({ nickname, score, total, rate: Math.round((score / total) * 1000) / 10, studentPageId: sid });
        const d = N.dedupeEntries([e("제우스", 16, 22, "s1"), e("제우스", 16, 22, "s1"), e("제우스", 16, 22, "s2"), e("제우스", 15, 22, "s1"), e("제우스", 16, 24, "s1")]);
        ok(d.length === 4 && d.filter((x) => x.studentPageId === "s1").length === 3, "같은 학생·같은 점수·같은 총문항만 합침: " + d.map((x) => x.studentPageId + ":" + x.score + "/" + x.total).join());
        ok(N.dedupeEntries([e("제우스", 16, 22, "s1"), e("제우스", 16, 22, "s2")]).length === 2, "닉네임·점수가 같아도 학생이 다르면 둘 다 남김");
        ok(N.dedupeEntries([e("제우스", 16, 22, "s1"), e("제우스", 15, 22, "s1")]).length === 2, "같은 학생이라도 점수가 다르면 둘 다 남김");
        ok(N.dedupeEntries([e("a", 16, 22, null), e("a", 16, 22, null)]).length === 2, "학생 연결이 없는 줄은 합치지 않음");
        const flow = [
            { nick: "제우스", total: 22, wrong: 6, real: "김가" },
            { nick: "제우스", total: 22, wrong: 6, real: "이나" },   // 닉네임·점수가 같지만 다른 학생 → 둘 다 남김
            { nick: "손", total: 22, wrong: 3, real: "정마" },
            { nick: "손", total: 22, wrong: 3, real: "정마" },       // 같은 학생이 같은 점수로 두 번 입력 → 한 줄
            { nick: "원숭이", total: 22, wrong: 2, real: "최라" },
            { nick: "별", total: 22, wrong: 8, real: "한바" },
        ];
        const client = makeClient({ exams: [{ id: "d1", name: "중2 중복 시험", grade: "중2", date: "2026-11-20" }], scores: { d1: flow } });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const g = out.grades[0];
        ok(g.ranking.map((r) => r.nickname + r.score).join() === "원숭이20,손19,제우스 ①16,제우스 ②16,별14", "다른 두 제우스는 남고(①②로 구분) 같은 학생의 중복만 빠짐: " + g.ranking.map((r) => r.nickname + r.score).join());
        ok(g.exam.participants === 5, "응시 인원은 중복 입력만 뺀 수: " + g.exam.participants);
        ok(g.ranking.map((r) => r.rank).join() === "1,2,3,3,5", "등수: " + g.ranking.map((r) => r.rank).join());
    }

    console.log("[같은 이름의 서로 다른 학생은 ①②로 구분]");
    {
        const r = (name, sid) => ({ name, studentPageId: sid });
        ok(N.numberSameNames([r("제우스", "s1"), r("별", "s3"), r("제우스", "s2")]).join() === "제우스 ①,별,제우스 ②", "이름이 같은 두 학생: 순위 순으로 ①②, 겹치지 않는 이름은 그대로");
        ok(N.numberSameNames([r("제우스", "s1"), r("제우스", "s1"), r("제우스", "s2")]).join() === "제우스 ①,제우스 ①,제우스 ②", "같은 학생이 두 줄이면 같은 번호");
        ok(N.numberSameNames([r("손", "s1"), r("아", "s2")]).join() === "손,아", "겹치는 이름이 없으면 아무것도 붙이지 않음");
        ok(N.numberSameNames([r("a", null), r("a", null)]).join() === "a ①,a ②", "학생 연결이 없으면 줄마다 다른 사람으로 봄");
        const many = Array.from({ length: 22 }, (_, i) => r("동명", "s" + i));
        const out = N.numberSameNames(many);
        ok(out[0] === "동명 ①" && out[19] === "동명 ⑳" && out[20] === "동명 (21)", "20명을 넘으면 (21)처럼 숫자로");
        const flow = [
            { nick: "제우스", total: 22, wrong: 6, real: "김가" },
            { nick: "제우스", total: 22, wrong: 6, real: "이나" },
            { nick: "제우스", total: 22, wrong: 3, real: "박다" },
            { nick: "손", total: 22, wrong: 2, real: "정마" },
            { nick: "원숭이", total: 22, wrong: 1, real: "최라" },
            { nick: "별", total: 22, wrong: 9, real: "한바" },
        ];
        const client = makeClient({ exams: [{ id: "n1", name: "중2 동명 시험", grade: "중2", date: "2026-11-20" }], scores: { n1: flow } });
        const res = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        ok(res.grades[0].ranking.map((x) => x.nickname).join() === "원숭이,손,제우스 ①,제우스 ②,제우스 ③,별", "실제 흐름: 이름이 같은 세 학생에게 ①②③: " + res.grades[0].ranking.map((x) => x.nickname).join());
    }

    console.log("[학년 칸이 이름과 달라도 이름의 학년 탭으로]");
    {
        const five = (p) => [1, 2, 3, 4, 5].map((i) => ({ nick: p + i, total: 22, wrong: i, real: p + "실명" + i }));
        const client = makeClient({
            exams: [
                { id: "m-a", name: "중1-2 내정중(2020) 기말 기출 유사", grade: "중1", date: "2026-11-10" },
                { id: "m-b", name: "중1-2 이매중(2022) 기말 기출 유사", grade: "중2", date: "2026-11-23" }, // 칸이 잘못 중2
                { id: "m-c", name: "중2-2 기말 기출 유사", grade: "중2", date: "2026-11-20" },
            ],
            scores: { "m-a": five("a"), "m-b": five("b"), "m-c": five("c") },
        });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const g1 = out.grades.find((g) => g.grade === "중1"), g2 = out.grades.find((g) => g.grade === "중2");
        ok(out.grades.map((g) => g.grade).join() === "중1,중2", "탭은 중1·중2 두 개뿐: " + out.grades.map((g) => g.grade).join());
        ok(g1 && g1.exam.name === "중1-2 이매중(2022) 기말 기출 유사", "중1 탭에는 이름에 중1이 든 가장 최근 시험: " + (g1 && g1.exam.name));
        ok(g2 && g2.exam.name === "중2-2 기말 기출 유사", "'중1-2' 시험이 중2 탭에 끼지 않음: " + (g2 && g2.exam.name));
    }

    console.log("[같은 학년·같은 날 시험은 함께 묶기(실력별로 나눠 본 시험) — 탭을 나누지 않고 한 순위로 합치고, 줄마다 어느 시험인지 표시]");
    {
        const five = (p) => [1, 2, 3, 4, 5].map((i) => ({ nick: p + i, total: 20, wrong: i, real: p + "실명" + i })); // 정답률 95,90,85,80,75
        const lowFive = (p) => [10, 11, 12, 13, 14].map((i) => ({ nick: p + (i - 9), total: 20, wrong: i, real: p + "실명" + (i - 9) })); // 정답률 50,45,40,35,30
        const client = makeClient({
            exams: [
                { id: "s-up", name: "중2 기말(상위반)", grade: "중2", date: "2026-11-20" },
                { id: "s-low", name: "중2 기말(하위반)", grade: "중2", date: "2026-11-20" },
                { id: "s-prev", name: "중2 지난 시험", grade: "중2", date: "2026-10-01" },
            ],
            scores: { "s-up": five("u"), "s-low": lowFive("l"), "s-prev": five("p") },
        });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const g = out.grades.find((x) => x.grade === "중2");
        ok(out.grades.map((x) => x.grade).join() === "중2", "학년 탭은 하나(중2)뿐: " + out.grades.map((x) => x.grade).join());
        ok(g.exam.name === "중2 기말(상위반) · 중2 기말(하위반)", "제목에 두 시험 이름이 함께 보임(가나다순): " + g.exam.name);
        ok(g.exam.date === "2026-11-20", "날짜도 함께 표시: " + g.exam.date);
        ok(g.exam.participants === 10, "참여 인원은 두 시험을 합친 수: " + g.exam.participants);
        ok(g.ranking.length === 10, "순위도 상위반·하위반을 나누지 않고 한 표로 합침(10명): " + g.ranking.length);
        ok(g.ranking.map((r) => r.rank).join() === "1,2,3,4,5,6,7,8,9,10", "등수는 전체를 통틀어 한 번에 매김: " + g.ranking.map((r) => r.rank).join());
        ok(g.ranking.slice(0, 5).every((r) => r.examName === "중2 기말(상위반)") && g.ranking.slice(5).every((r) => r.examName === "중2 기말(하위반)"),
            "줄마다 어느 시험을 봤는지 나오고, 정답률 순서와도 맞음: " + g.ranking.map((r) => r.examName).join());
        ok(!out.grades.some((x) => x.exam.name.includes("중2 지난 시험")), "지난 시험(다른 날)은 함께 묶이지 않고 아예 제외됨(더 최근 날짜가 있으므로)");

        console.log("  (같은 날 다른 시험은 인원이 적어도 함께 집계)");
        const client2 = makeClient({
            exams: [
                { id: "t-up", name: "중3 기말(상위반)", grade: "중3", date: "2026-11-20" },
                { id: "t-low", name: "중3 기말(하위반·2명뿐)", grade: "중3", date: "2026-11-20" },
            ],
            scores: { "t-up": five("u"), "t-low": [1, 2].map((i) => ({ nick: "l" + i, total: 20, wrong: i, real: "l실명" + i })) },
        });
        const out2 = await N.getExamRankings(client2, N.DEFAULTS, HISTORY_OPTIONS);
        const g3 = out2.grades.find((x) => x.grade === "중3");
        ok(g3.exam.names.length === 2, "같은 날 학년 전체가 기준을 채우면 2명인 시험도 제목에 포함");
        ok(g3.exam.participants === 7 && g3.ranking.some((r) => r.examName === "중3 기말(하위반·2명뿐)"), "순위에도 소규모 시험의 성적이 포함");

        console.log("  (최신 날짜가 둘 다 기준 미달이면 그 전 날짜로)");
        const client3 = makeClient({
            exams: [
                { id: "u-up", name: "중1 기말(상위반·입력중)", grade: "중1", date: "2026-11-24" },
                { id: "u-low", name: "중1 기말(하위반·입력중)", grade: "중1", date: "2026-11-24" },
                { id: "u-prevA", name: "중1 중간(A)", grade: "중1", date: "2026-10-10" },
                { id: "u-prevB", name: "중1 중간(B)", grade: "중1", date: "2026-10-10" },
            ],
            scores: {
                "u-up": [1, 2].map((i) => ({ nick: "x" + i, total: 20, wrong: i, real: "x실명" + i })),
                "u-low": [1, 2].map((i) => ({ nick: "y" + i, total: 20, wrong: i, real: "y실명" + i })),
                "u-prevA": five("a"), "u-prevB": lowFive("b"),
            },
        });
        const out3 = await N.getExamRankings(client3, N.DEFAULTS, HISTORY_OPTIONS);
        const g4 = out3.grades.find((x) => x.grade === "중1");
        ok(g4.exam.date === "2026-10-10" && g4.exam.name === "중1 중간(A) · 중1 중간(B)", "최신 날짜(입력 중, 둘 다 2명)는 건너뛰고 그 전 날짜 두 시험이 합쳐짐: " + JSON.stringify(g4.exam));
        ok(g4.exam.participants === 10 && g4.ranking.length === 10, "그 전 날짜 두 시험의 인원·순위가 합쳐짐");

        console.log("  (중복 줄 정리는 시험마다 따로 — 다른 시험 문서의 우연히 같은 점수는 합치지 않음)");
        const client4 = makeClient({
            exams: [
                { id: "d-up", name: "중2 중간(상위반)", grade: "중2", date: "2026-11-15" },
                { id: "d-low", name: "중2 중간(하위반)", grade: "중2", date: "2026-11-15" },
            ],
            scores: {
                "d-up": [
                    { nick: "손", total: 20, wrong: 2, real: "손실명" },
                    { nick: "손", total: 20, wrong: 2, real: "손실명" }, // 진짜 중복(같은 시험·같은 학생·같은 점수) → 한 줄만
                    ...[1, 2, 3].map((i) => ({ nick: "u" + i, total: 20, wrong: i + 3, real: "u실명" + i })),
                ],
                "d-low": [
                    { nick: "제우스", total: 20, wrong: 2, real: "최유진" }, // d-up의 손과 점수(18/20)는 같지만 다른 사람·다른 시험 → 그대로 둘 다 남음(닉네임이 실명과 안 겹치게 real을 따로 둠)
                    ...[1, 2, 3, 4].map((i) => ({ nick: "l" + i, total: 20, wrong: i + 3, real: "l실명" + i })),
                ],
            },
        });
        const out4 = await N.getExamRankings(client4, N.DEFAULTS, HISTORY_OPTIONS);
        const g5 = out4.grades.find((x) => x.grade === "중2");
        ok(g5.exam.participants === 9, "d-up의 진짜 중복(같은 시험 안)만 한 줄 빠지고 나머지는 합산(4+5=9): " + g5.exam.participants);
        ok(g5.ranking.filter((r) => r.nickname.startsWith("손") || r.nickname.startsWith("제우스")).length === 2,
            "서로 다른 시험 문서의 우연히 같은 점수는 중복으로 보지 않고 둘 다 남음");
    }

    console.log("[생성 일시 기준: 연속 이틀의 같은 시험지와 겹치는 날의 학년별 시험 합치기]");
    {
        const rows = (prefix, createdAt, count) => Array.from({ length: count }, (_, i) => ({
            nick: prefix + i, real: prefix + "이름" + i, total: 20, wrong: i, createdAt
        }));
        const client = makeClient({
            exams: [
                { id: "split", name: "중1 시험 A", grade: "중1", date: "2026-09-01" },
                { id: "other", name: "중1 시험 B", grade: "중1", date: "2026-11-01" },
                { id: "newer-paper", name: "중1 시험 C", grade: "중1", date: "2026-11-25" },
                { id: "different-grade", name: "중2 시험", grade: "중2", date: "2026-11-22" },
            ],
            scores: {
                split: [
                    ...rows("오래된", "2026-11-22T10:00:00+09:00", 5),
                    ...rows("첫날", Date.parse("2026-11-23T14:59:00Z"), 2), // KST 월요일 23:59
                    ...rows("둘째", "2026-11-23T15:01:00Z", 2), // KST 화요일 00:01
                ],
                other: rows("별도", "2026-11-23T15:00:00+09:00", 1),
                "newer-paper": rows("시험지날짜", "2026-11-20T11:00:00+09:00", 5),
                "different-grade": rows("다른학년", "2026-11-24T14:00:00+09:00", 5),
            },
        });
        const { grades } = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const [grade1, grade2] = grades;
        ok(grade1.exam.names.join() === "중1 시험 A,중1 시험 B", "시험지 날짜가 오래돼도 최근 성적 입력 기준으로 선택하고, 겹치는 날의 같은 학년 시험도 묶음");
        ok(grade1.exam.inputStartDate === "2026-11-23" && grade1.exam.inputEndDate === "2026-11-24", "UTC 날짜가 같아도 KST 자정 경계로 두 날짜 구분");
        ok(grade1.exam.participants === 5 && !grade1.ranking.some((r) => r.nickname.startsWith("오래된")), "같은 시험지라도 3일 연속 이어 붙이지 않음");
        ok(grade1.ranking.some((r) => r.examName === "중1 시험 B") && grade2.exam.name === "중2 시험", "다른 학년은 날짜가 겹쳐도 별도 탭");
        ok(!JSON.stringify(grades).includes("createdAt"), "정확한 생성 시각은 공개 응답에 넣지 않음");
    }

    console.log("[학년별 최근 시험 순위: 실제 흐름]");
    {
        const mid2Rows = [
            { nick: "하늘", total: 24, wrong: 0, real: "이실명" },
            { nick: "구름", total: 24, wrong: 3, real: "박실명" },
            { nick: "", total: 24, wrong: 3, real: "최실명" }, // 닉네임 없음 → 가린 이름
            { nick: "바다", total: 24, wrong: 8, real: "정실명" },
            { nick: "별", total: 24, wrong: 12, real: "한실명" },
            { nick: "삭제됨", total: 24, wrong: 0, real: "삭제실명", alive: false },
            { nick: "이상값", total: 24, wrong: 99, real: "이상실명" }, // 오답>총문항 → 제외
        ];
        const client = makeClient({
            exams: [
                { id: "x-mid2-new", name: "중2 기말 (입력 중)", grade: "중2", date: "2026-11-24" },
                { id: "x-mid2", name: "중2-2 중간 가상A", grade: "중2", date: "2026-10-05" },
                { id: "x-mid1", name: "중1-2 중간 가상B", grade: "중1", date: "2026-10-01" },
                { id: "x-future", name: "미래 시험", grade: "중3", date: "2026-12-30" },
                { id: "x-nodate", name: "날짜 없음", grade: "중3", date: null },
                { id: "x-nograde", name: "학년 없음", grade: "", date: "2026-10-01" },
                { id: "x-mid3", name: "중3-2 중간 가상C", grade: "중3", date: "2026-09-20" },
            ],
            scores: {
                "x-mid2-new": [{ nick: "별", total: 24, wrong: 2, real: "김실명" }, { nick: "달", total: 24, wrong: 1, real: "김실명2" }], // 2명뿐 → 건너뜀
                "x-mid2": mid2Rows,
                "x-mid1": [1, 2, 3, 4, 5].map((i) => ({ nick: "a" + i, total: 20, wrong: i, real: "x" + i })),
                "x-mid3": [{ nick: "z1", total: 25, wrong: 0 }, { nick: "z2", total: 25, wrong: 1 }], // 2명뿐 → 제외
                "x-nograde": [1, 2, 3, 4, 5].map((i) => ({ nick: "g" + i, total: 20, wrong: i })),
            },
        });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);

        ok(out.grades.map((g) => g.grade).join() === "중1,중2", "점수가 충분한 학년만(중3은 2명뿐 → 제외): " + out.grades.map((g) => g.grade).join());
        const g2 = out.grades.find((g) => g.grade === "중2");
        ok(g2.exam.name === "중2-2 중간 가상A", "입력 중(2명)인 최신 시험은 건너뛰고 그 전 시험: " + g2.exam.name);
        ok(g2.exam.participants === 5, "참여 수는 유효한 행만(삭제·이상값 제외): " + g2.exam.participants);
        ok(g2.ranking.map((r) => r.nickname).join() === "하늘,구름,최*명,바다,별", "닉네임 순위(닉네임 없으면 가린 실명): " + g2.ranking.map((r) => r.nickname).join());
        ok(g2.ranking.map((r) => r.rank).join() === "1,2,2,4,5", "동점 같은 등수: " + g2.ranking.map((r) => r.rank).join());
        const top = g2.ranking[0];
        ok(top.score === 24 && top.total === 24 && top.rate === 100, "점수=맞은 문항 수, 정답률: " + JSON.stringify(top));
        ok(g2.ranking[1].score === 21 && g2.ranking[1].rate === 87.5, "21/24 = 87.5%: " + JSON.stringify(g2.ranking[1]));
        ok(g2.exam.maxRate === 100 && g2.exam.minRate === 50 && g2.exam.avgRate === 78.3, "시험 최고/최저/평균 정답률: " + JSON.stringify(g2.exam));

        const nameCalls = client.calls.filter((c) => c.endpoint === "syncRecordValuesMain");
        ok(nameCalls.length === 1 && nameCalls[0].body.requests.length === 14, "성적표의 모든 학생 이름을 한 번에 조회(다른 학생 실명 대조용): " + nameCalls.map((c) => c.body.requests.length).join());
        ok(!/실명|stu-/.test(JSON.stringify(out).replace(/최\*명/g, "")), "응답 어디에도 실명 전체/학생 페이지 id가 없다");
    }

    console.log("[닉네임에 실명이 들어간 경우 가리기]");
    {
        ok(N.leaksRealName("김가상", "김가상"), "닉네임 == 실명");
        ok(N.leaksRealName("김가상짱", "김가상") && N.leaksRealName("★김가상★", "김가상"), "실명을 포함한 닉네임");
        ok(N.leaksRealName("가상이", "김가상"), "이름(성 뺀 두 글자)을 담은 닉네임");
        ok(N.leaksRealName("가상", "김가상") && N.leaksRealName("김가", "김가상"), "실명의 일부(2글자 이상)인 닉네임");
        ok(N.leaksRealName(" 김 가 상 ", "김가상") && N.leaksRealName("GILDONG", "Gildong") && N.leaksRealName("김가상", "김가상(Gasang)"), "공백·대소문자·괄호 표기 무시");
        ok(!N.leaksRealName("하늘", "김가상") && !N.leaksRealName("수학왕", "김가상"), "무관한 닉네임은 그대로");
        ok(!N.leaksRealName("김", "김가상") && !N.leaksRealName("", "김가상") && !N.leaksRealName("하늘", ""), "한 글자·빈 값은 판정하지 않는다(성만 적은 한 글자 닉네임도 그대로 보여 준다)");
        ok(N.leaksOtherRealName("엄태윤", ["김가상", "엄태윤"]) && N.leaksOtherRealName("★엄태윤★", ["엄태윤"]), "다른 학생의 실명을 담은 닉네임");
        ok(!N.leaksOtherRealName("하늘", ["김하늘"]) && !N.leaksOtherRealName("지우개", ["이지우"]) && !N.leaksOtherRealName("", ["엄태윤"]), "다른 학생과는 전체 이름 비교만(흔한 낱말은 유지)");
    }

    console.log("[이름 확인: 실명 닉네임 가림 · 확인 실패 시 안전하게]");
    {
        const rows = [
            { nick: "김실명", total: 20, wrong: 0, real: "김실명" },     // 닉네임 == 실명 → 가림
            { nick: "실명이", total: 20, wrong: 1, real: "박실명" },     // 이름을 담은 닉네임 → 가림
            { nick: "하늘", total: 20, wrong: 2, real: "이실명" },       // 무관 → 닉네임 그대로
            { nick: "", total: 20, wrong: 3, real: "최실명" },           // 닉네임 없음 → 가림
            { nick: "바다", total: 20, wrong: 4, real: "정실명" },       // 무관 → 그대로
            { nick: "별", total: 20, wrong: 5, real: "숨김실명" },        // 이름을 읽을 수 없음 → 닉네임이 있어도 익명
            { nick: "", total: 20, wrong: 6, real: "숨김실명2" },        // 읽을 수 없음 + 닉네임 없음 → 익명
        ];
        const client = makeClient({ exams: [{ id: "x1", name: "중2 시험", grade: "중2", date: "2026-10-05" }], scores: { x1: rows }, hideNames: ["숨김실명", "숨김실명2"] });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const rk = out.grades[0].ranking;
        ok(rk.map((r) => r.nickname).join() === "김*명,박*명,하늘,최*명,바다,익명,익명", "실명 닉네임은 가리고 무관한 닉네임은 유지: " + rk.map((r) => r.nickname).join());
        ok(!/김실명|박실명|최실명|이실명|정실명|숨김실명|실명이/.test(JSON.stringify(out)), "응답에 실명 전체나 실명을 담은 닉네임이 없다");
        const lookups = client.calls.filter((c) => c.endpoint === "syncRecordValuesMain");
        ok(lookups.length === 1, "이름 조회는 순위 계산당 한 번(묶음)");
        await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        ok(client.calls.filter((c) => c.endpoint === "syncRecordValuesMain").length === 2, "실명은 캐시하지 않는다(매번 새로 읽고 버린다)");

        // 이름 조회 요청 자체가 실패하면 순위를 내보내지 않는다(닉네임이 실명인지 확인할 수 없으므로)
        const failing = makeClient({ exams: [{ id: "x3", name: "중1 시험", grade: "중1", date: "2026-10-05" }], scores: { x3: [1, 2, 3, 4, 5].map((i) => ({ nick: "닉" + i, total: 20, wrong: i, real: "학생" + i })) } });
        const realPost = failing.post;
        failing.post = async (ep, body) => { if (ep === "syncRecordValuesMain") throw new Error("boom"); return realPost(ep, body); };
        let err = null;
        try { await N.getExamRankings(failing, N.DEFAULTS, HISTORY_OPTIONS); } catch (e) { err = e; }
        ok(err && err.code === "name_lookup_failed", "이름 조회 실패 → 순위를 내보내지 않고 오류: " + (err && err.code));
    }

    console.log("[순위 10명: 이름 조회 · 순위 밖 학생은 조회하지 않음]");
    {
        const rows = Array.from({ length: 12 }, (_, i) => ({ nick: i < 9 ? "닉" + i : "", total: 24, wrong: i, real: i < 9 ? "다른" + i : ["가나다", "라마바", "사아자"][i - 9] }));
        const client = makeClient({ exams: [{ id: "x1", name: "중2 시험", grade: "중2", date: "2026-10-05" }], scores: { x1: rows } });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const rk = out.grades[0].ranking;
        ok(rk.length === 10 && rk[9].nickname === "가*다", "상위 10명, 10위(닉네임 없음)는 가린 이름: " + rk[9].nickname);
        const req = client.calls.find((c) => c.endpoint === "syncRecordValuesMain").body.requests;
        ok(req.length === 12, "성적표의 모든 학생(12명)의 이름을 조회: " + req.length);
    }

    console.log("[새 시험에 닉네임이 비어 있으면 이전 시험의 닉네임을 이어 쓴다]");
    {
        const six = (nicks) => nicks.map((n, i) => ({ nick: n, total: 20, wrong: i, real: "학생" + i + "실" }));
        const client = makeClient({
            exams: [
                { id: "x-new", name: "중1 새 시험", grade: "중1", date: "2026-11-25" },
                { id: "x-prev", name: "중1 지난 시험", grade: "중1", date: "2026-11-18" },
                { id: "x-old", name: "중1 더 지난 시험", grade: "중1", date: "2026-11-10" },
            ],
            scores: {
                "x-new": six(["", "", "직접적은닉", "", "", ""]), // 0,1,3,4,5번은 비어 있음 / 2번은 이번에 직접 적음
                "x-prev": six(["하늘", "구름", "예전닉", "", "", ""]), // 3~5번은 지난 시험에도 없음
                "x-old": six(["옛하늘", "", "", "", "", ""]),
            },
        });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const rk = out.grades[0].ranking.map((r) => r.nickname);
        ok(rk.slice(0, 2).join() === "하늘,구름", "이번 닉네임이 비면 가장 최근 시험의 닉네임: " + rk.slice(0, 2).join());
        ok(rk[2] === "직접적은닉", "이번 시험에 직접 적은 닉네임이 우선: " + rk[2]);
        ok(rk.slice(3).every((x) => /\*/.test(x)), "어느 시험에도 닉네임이 없으면 가린 이름: " + rk.slice(3).join());
        ok(!/학생\d실/.test(JSON.stringify(out)), "이어 쓴 경우에도 실명 전체는 나가지 않는다");
        // 이어 쓸 닉네임이 실명이면 가린다(새 시험에도 5명을 채워야 새 시험이 선택된다)
        const c3 = makeClient({
            exams: [{ id: "n", name: "새", grade: "중2", date: "2026-11-25" }, { id: "p", name: "지난", grade: "중2", date: "2026-11-18" }],
            scores: {
                n: [{ nick: "", total: 20, wrong: 0, real: "김가상" }, ...[1, 2, 3, 4].map((i) => ({ nick: "", total: 20, wrong: i, real: "타인" + i }))],
                p: [{ nick: "김가상", total: 20, wrong: 0, real: "김가상" }, ...[1, 2, 3, 4].map((i) => ({ nick: "닉" + i, total: 20, wrong: i, real: "타인" + i }))],
            },
        });
        const o3 = await N.getExamRankings(c3, N.DEFAULTS, HISTORY_OPTIONS);
        const r3 = o3.grades[0].ranking.map((r) => r.nickname);
        ok(r3[0] === "김*상" && !JSON.stringify(o3).includes("김가상"), "이어 쓸 닉네임이 실명이면 가린다: " + r3[0]);
        ok(r3.slice(1).join() === "닉1,닉2,닉3,닉4", "나머지는 이어 쓴 닉네임: " + r3.slice(1).join());
    }

    console.log("[닉네임이 다른 학생의 실명]");
    {
        const rows = [
            { nick: "엄태윤", total: 20, wrong: 0, real: "김실명" },   // 다른 학생(엄태윤)의 실명 → 가림
            { nick: "박", total: 20, wrong: 1, real: "박가상" },        // 본인 성만 적은 한 글자 → 그대로 보여 줌
            { nick: "지우개", total: 20, wrong: 2, real: "최아무" },    // 다른 학생(이지우) 이름의 일부일 뿐 → 유지
            { nick: "달", total: 20, wrong: 5, real: "이지우" },
            { nick: "하늘", total: 20, wrong: 3, real: "정실명" },
            { nick: "구름", total: 20, wrong: 4, real: "엄태윤" },
        ];
        const client = makeClient({ exams: [{ id: "x", name: "중2 시험", grade: "중2", date: "2026-10-05" }], scores: { x: rows } });
        const out = await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS);
        const rk = out.grades[0].ranking.map((r) => r.nickname);
        ok(rk.join() === "김*명,박,지우개,하늘,구름,달", "다른 학생 실명은 가리고 나머지(한 글자 성 포함)는 유지: " + rk.join());
        ok(!/엄태윤|김실명|박가상/.test(JSON.stringify(out)), "응답에 실명이 없다");
    }

    console.log("[화요일과 목요일을 수요일 성적으로 이어 붙이지 않음]");
    {
        const exam = (id, name, date) => ({ id, name, date, grade: "중2" });
        const scoreRows = (day, count) => Array.from({ length: count }, (_, i) => ({
            real: `가상 학생 ${day}일 ${i}번`, total: 20, wrong: i, createdAt: `2026-12-0${day}T15:00:00+09:00`,
        }));
        const client = makeClient({
            exams: [
                exam("tue", "중2 화요일 시험", "2026-12-01"),
                exam("wed-thu", "중2 수목 시험", "2026-12-02"),
                exam("thu-2", "중2 목요일 별도 시험", "2026-12-03"),
            ],
            scores: {
                tue: [...scoreRows(1, 5), ...scoreRows(2, 1)],
                "wed-thu": [...scoreRows(2, 3), ...scoreRows(3, 2)],
                "thu-2": scoreRows(3, 2),
            },
        });
        const { grades: [grade] } = await N.getExamRankings(client, N.DEFAULTS, { now: new Date("2026-12-06T03:00:00Z") });
        ok(grade.exam.inputStartDate === "2026-12-02" && grade.exam.inputEndDate === "2026-12-03", "수·목 범위에 화요일이 포함되지 않음");
        ok(grade.exam.participants === 8 && grade.exam.names.length === 3, "수요일의 같은 학년 성적과 목요일 별도 시험을 포함");
        ok(grade.ranking.filter((r) => r.examName === "중2 화요일 시험").length === 1, "두 일정에 쓰인 시험지는 수요일 입력분만 이번 순위에 남김");
    }

    console.log("[10일 이상 지난 성적은 순위에서 제외]");
    {
        const six = (pre) => [1, 2, 3, 4, 5, 6].map((i) => ({ nick: pre + i, total: 20, wrong: i }));
        const client = makeClient({
            exams: [
                { id: "x-old", name: "중3-1 지난 시험(6월)", grade: "중3", date: "2026-06-25" },
                { id: "x-edge", name: "중2 9일 전", grade: "중2", date: "2026-11-16" },
                { id: "x-over", name: "중1 10일 전", grade: "중1", date: "2026-11-15" },
            ],
            scores: { "x-old": six("o"), "x-edge": six("e"), "x-over": six("v") },
        });
        const out = await N.getExamRankings(client, N.DEFAULTS, { now: NOW });
        ok(N.MAX_EXAM_AGE_DAYS === 10, "기본 기준은 오늘을 포함한 최근 10일");
        ok(out.grades.map((g) => g.grade).join() === "중2", "9일 전은 표시하고 10일 전부터 숨김: " + out.grades.map((g) => g.grade).join());
        const wide = await N.getExamRankings(client, N.DEFAULTS, { now: NOW, maxAgeDays: 365 });
        ok(wide.grades.map((g) => g.grade).join() === "중1,중2,중3", "기준을 늘리면 다시 나온다: " + wide.grades.map((g) => g.grade).join());
    }

    console.log("[노션 화면 구조가 바뀐 경우]");
    {
        const client = makeClient({ exams: [{ id: "x", name: "시험", grade: "중1", date: "2026-10-05" }], dropExamColumn: "학년" });
        let err = null;
        try { await N.getExamRankings(client, N.DEFAULTS, HISTORY_OPTIONS); } catch (e) { err = e; }
        ok(err && err.code === "schema_changed" && /학년/.test(err.message), "필요한 열이 없으면 schema_changed: " + (err && err.message));

        const down = N.createPublicClient({ fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
        let e2 = null;
        try { await down.post("queryCollection", {}); } catch (e) { e2 = e; }
        ok(e2 && e2.code === "notion_unavailable", "HTTP 오류 → notion_unavailable");

        const net = N.createPublicClient({ fetchImpl: async () => { throw new Error("ECONNRESET"); } });
        let e3 = null;
        try { await net.post("queryCollection", {}); } catch (e) { e3 = e; }
        ok(e3 && e3.code === "notion_unavailable", "네트워크 오류 → notion_unavailable");
    }

    console.log("[공개 API 처리: 캐시·한도·오류]");
    {
        const mkRes = () => {
            const res = { headers: {}, statusCode: null, body: null };
            res.setHeader = (k, v) => { res.headers[k] = v; };
            res.status = (c) => { res.statusCode = c; return res; };
            res.json = (b) => { res.body = b; return res; };
            return res;
        };
        const goodClient = () => makeClient({
            exams: [{ id: "x1", name: "중2 시험", grade: "중2", date: "2026-11-16" }],
            scores: { x1: [1, 2, 3, 4, 5].map((i) => ({ nick: "n" + i, total: 20, wrong: i })) },
        });

        resetForTest(); setCached("examRanking", null, 1);
        let res = mkRes();
        let usedClient = false;
        await handleExamRanking({}, res, { rejectIfRateLimited: async (_q, r) => { r.status(429).json({ error: "ip_limited" }); return true; }, createClient: () => { usedClient = true; return goodClient(); } });
        ok(res.statusCode === 429 && !usedClient, "한도 초과 → 노션 호출 없이 429");

        resetForTest(); setCached("examRanking", null, 1);
        res = mkRes();
        let created = 0;
        const deps = { clock: () => NOW, rejectIfRateLimited: async () => false, createClient: () => { created++; return goodClient(); } };
        await handleExamRanking({}, res, deps);
        ok(res.statusCode === 200 && res.body.ok === true && res.body.grades.length === 1, "성공 200: " + res.statusCode);
        ok(/s-maxage=300/.test(res.headers["Cache-Control"] || ""), "엣지 캐시 헤더: " + res.headers["Cache-Control"]);
        const res2 = mkRes();
        await handleExamRanking({}, res2, deps);
        ok(res2.statusCode === 200 && res2.headers["X-KST-Cache"] === "hit" && created === 1, "두 번째는 메모리 캐시(노션 호출 없음)");

        setCached("examRanking", null, 1);
        const res3 = mkRes();
        const unavailable = {
            ...deps,
            createClient: () => N.createPublicClient({ fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) }),
        };
        await handleExamRanking({}, res3, unavailable);
        ok(res3.statusCode === 200 && res3.body.stale === true && res3.body.grades.length === 1, "노션 장애 → 기간 안에 있는 직전 결과 유지");

        const nearMidnight = mkRes();
        await handleExamRanking({}, nearMidnight, { ...unavailable, clock: () => new Date("2026-11-25T14:59:56Z") });
        ok(nearMidnight.headers["Cache-Control"] === "public, s-maxage=4, stale-while-revalidate=0", "엣지 캐시가 한국 자정을 넘지 않음");
        const expired = mkRes();
        setCached("examRanking", res.body, 60000);
        await handleExamRanking({}, expired, { ...unavailable, clock: () => new Date("2026-11-25T15:00:01Z") });
        ok(expired.body.stale === true && expired.body.grades.length === 0, "한국 자정을 넘기면 메모리와 장애 대체 응답에서 오래된 시험을 모두 숨김");

        resetForTest(); setCached("examRanking", null, 1);
        const res4 = mkRes();
        await handleExamRanking({}, res4, { rejectIfRateLimited: async () => false, createClient: () => N.createPublicClient({ fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) }) });
        ok(res4.statusCode === 502 && res4.body.error === "notion_unavailable" && res4.headers["Cache-Control"] === "no-store", "처음부터 실패 → 502, 캐시 안 함");
    }

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})();
