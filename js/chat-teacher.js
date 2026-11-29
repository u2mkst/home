/* 선생님 대화 화면 — 왼쪽 "대화 목록"(안 읽음·답변 대기·검색) + 오른쪽 대화창(사진·읽음·자주 쓰는 답변) + 새 메시지 알림(소리·탭 표시·바탕화면 알림).
   마스터가 "새 대화"를 켰을 때만 admin.html 이 연결한다. 담당 선생님의 학생(chatMeta.teacher)만 목록에 보인다.
   데이터: chatMeta/{uid} · chatMsgs/{uid}/{id} · chatImages/{uid}/{id} · chatTemplates/{선생님}/{id} (규칙은 database.rules.json)
   사용: KpChatTeacher.init({ database, firebase, teacher, container, getStudents, decrypt, encrypt, toast, onUnread }) */
(function () {
    'use strict';
    const { el, icon } = KpChat;
    const PAGE = 40;
    const MAX_CHARS = 1000;
    const MAX_TEMPLATES = 30;
    const DEFAULT_TEMPLATES = ['확인했어요! 조금만 기다려 주세요.', '사진을 한 번 더 보내 줄래요?', '어디까지 풀어 봤는지 알려 줄래요?', '좋아요, 잘했어요 👍', '내일 수업 때 같이 풀어 봐요.'];

    let deps = null, root = null, built = false;
    // 목록
    let rooms = new Map();            // uid → meta
    let prevLastAt = new Map();       // 새 메시지 알림용: uid → 직전 lastAt
    let roomsLoaded = false;
    let nameOf = new Map();           // uid → { name, id, grade }  (이름 복호화 결과 + 학생 목록)
    let decryptCache = null, filter = 'all', query = '';
    let templates = [];               // [{id, text}]
    // 열린 대화
    let currentUid = null, items = new Map(), images = new Map(), asked = new Set(), sending = new Set();
    let oldestKey = null, hasMore = false, firstFlush = false, incoming = [], flushTimer = 0, msgUnsubs = [], attachment = null;
    let unsubs = [], soundOn = true, audioCtx = null, lastTotal = -1;
    // DOM
    let listEl, chatPane, headName, headSub, threadEl, inputEl, sendBtn, fileInput, attachBox, attachImg, tplBtn, tplPop, wrap, searchEl, chipsEl, notifyBtn, soundBtn, moreBtn;

    const ts = () => deps.firebase.database.ServerValue.TIMESTAMP;
    const inc = () => deps.firebase.database.ServerValue.increment(1);

    // ---------- 소리 · 알림 ----------
    function unlockAudio() {
        try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { /* 소리 없이 계속 */ }
    }
    function beep() {
        if (!soundOn || !audioCtx) return;
        try {
            const now = audioCtx.currentTime;
            [[880, 0], [1175, 0.14]].forEach(([f, t]) => {
                const o = audioCtx.createOscillator(), g = audioCtx.createGain();
                o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(audioCtx.destination);
                g.gain.setValueAtTime(0.0001, now + t); g.gain.exponentialRampToValueAtTime(0.18, now + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.22);
                o.start(now + t); o.stop(now + t + 0.25);
            });
        } catch (e) { /* 소리 실패는 무시 */ }
    }
    function desktopNotify(uid, name) {
        if (!('Notification' in window) || Notification.permission !== 'granted') return;
        try {
            const n = new Notification(`${name || '학생'} 학생의 새 메시지`, { body: '대화를 열어 확인해 주세요.', tag: 'kp-chat-' + uid, silent: true });
            n.onclick = () => { window.focus(); openRoom(uid); n.close(); };
        } catch (e) { /* 알림 생성 실패는 무시 */ }
    }
    function updateNotifyBtn() {
        if (!notifyBtn) return;
        const perm = ('Notification' in window) ? Notification.permission : 'unsupported';
        notifyBtn.hidden = perm === 'granted' || perm === 'unsupported';
        notifyBtn.title = perm === 'denied' ? '브라우저 설정에서 알림을 허용해 주세요' : '새 메시지가 오면 바탕화면 알림을 받아요';
    }
    function updateSoundBtn() {
        if (!soundBtn) return;
        soundBtn.textContent = soundOn ? '🔔 소리 켜짐' : '🔕 소리 꺼짐';
        soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
    }

    // ---------- 화면 만들기 ----------
    function build() {
        if (built) return;
        built = true;
        root = el('div', 'kc-root kt-wrap');
        wrap = root;

        // 왼쪽: 대화 목록
        const left = el('div', 'kt-listpane');
        const lhead = el('div', 'kt-lhead');
        lhead.appendChild(el('div', 'kt-title', '대화'));
        const tools = el('div', 'kt-tools');
        soundBtn = el('button', 'kt-tool', ''); soundBtn.type = 'button';
        soundBtn.addEventListener('click', () => { soundOn = !soundOn; try { localStorage.setItem('kp_chat_sound', soundOn ? '1' : '0'); } catch (e) { /* 저장 실패는 무시 */ } unlockAudio(); if (soundOn) beep(); updateSoundBtn(); });
        notifyBtn = el('button', 'kt-tool primary', '🔔 바탕화면 알림 켜기'); notifyBtn.type = 'button';
        notifyBtn.addEventListener('click', async () => { try { await Notification.requestPermission(); } catch (e) { /* 요청 실패 */ } updateNotifyBtn(); if (Notification.permission === 'granted') deps.toast('이제 새 메시지가 오면 바탕화면에 알려 드려요.'); });
        tools.append(soundBtn, notifyBtn);
        lhead.appendChild(tools);
        const sw = el('div', 'kt-search');
        sw.appendChild(icon('search'));
        searchEl = document.createElement('input'); searchEl.type = 'search'; searchEl.placeholder = '학생 이름 검색'; searchEl.setAttribute('aria-label', '학생 이름 검색');
        searchEl.addEventListener('input', () => { query = searchEl.value.trim().toLowerCase(); renderList(); });
        sw.appendChild(searchEl);
        chipsEl = el('div', 'kt-chips');
        listEl = el('div', 'kt-list'); listEl.setAttribute('role', 'list');
        left.append(lhead, sw, chipsEl, listEl);

        // 오른쪽: 대화창
        chatPane = el('div', 'kt-chatpane');
        root.append(left, chatPane);
        renderChatEmpty();
        updateSoundBtn(); updateNotifyBtn();
        document.addEventListener('pointerdown', unlockAudio, { once: true });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') markRead(); });
    }

    function renderChatEmpty() {
        closeMessages();
        currentUid = null;
        wrap.classList.remove('show-chat');
        const box = el('div', 'kt-empty');
        const ic = el('div', 'kc-empty-icon'); ic.appendChild(icon('chat'));
        box.append(ic, el('h3', '', '학생을 골라 대화를 시작해요'), el('p', '', '왼쪽 목록에서 학생을 누르면 대화가 열려요. 학생이 보낸 메시지는 맨 위에 올라와요.'));
        chatPane.replaceChildren(box);
    }

    function buildChatPane(uid) {
        const info = nameOf.get(uid) || {};
        const head = el('div', 'kc-head kt-chead');
        const back = el('button', 'kc-iconbtn kt-back'); back.type = 'button'; back.setAttribute('aria-label', '대화 목록으로'); back.appendChild(icon('back'));
        back.addEventListener('click', renderChatEmpty);
        const av = el('div', 'kc-head-avatar', (info.name || '?').charAt(0));
        const ht = el('div', 'kc-head-text');
        headName = el('div', 'kc-head-name', info.name || '학생'); headSub = el('div', 'kc-head-sub', subLine(uid));
        ht.append(headName, headSub);
        head.append(back, av, ht);

        threadEl = el('div', 'kc-list'); threadEl.setAttribute('role', 'log'); threadEl.setAttribute('aria-live', 'polite'); threadEl.setAttribute('aria-label', '대화 내용');

        const compose = el('div', 'kc-compose');
        attachBox = el('div', 'kc-attach');
        attachImg = document.createElement('img'); attachImg.alt = '첨부한 사진';
        const attachX = el('button', 'kc-iconbtn'); attachX.type = 'button'; attachX.setAttribute('aria-label', '사진 빼기'); attachX.appendChild(icon('close'));
        attachX.addEventListener('click', clearAttachment);
        attachBox.append(attachImg, el('span', '', '사진 1장을 함께 보내요'), attachX);

        tplPop = el('div', 'kt-tplpop'); tplPop.hidden = true;
        const row = el('div', 'kc-inputrow');
        const photoBtn = el('button', 'kc-iconbtn'); photoBtn.type = 'button'; photoBtn.setAttribute('aria-label', '사진 보내기'); photoBtn.appendChild(icon('image'));
        fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.hidden = true;
        photoBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', onPickFile);
        tplBtn = el('button', 'kc-iconbtn kt-tplbtn'); tplBtn.type = 'button'; tplBtn.setAttribute('aria-label', '자주 쓰는 답변'); tplBtn.title = '자주 쓰는 답변'; tplBtn.appendChild(icon('bolt'));
        tplBtn.addEventListener('click', () => { tplPop.hidden = !tplPop.hidden; if (!tplPop.hidden) renderTemplates(); });
        const field = el('div', 'kc-field');
        inputEl = document.createElement('textarea'); inputEl.rows = 1; inputEl.maxLength = MAX_CHARS; inputEl.placeholder = '답장을 입력하세요 (Enter로 보내기, Shift+Enter 줄바꿈)'; inputEl.setAttribute('aria-label', '답장 입력');
        inputEl.addEventListener('input', () => { KpChat.autoGrow(inputEl); updateSend(); });
        inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
        field.appendChild(inputEl);
        sendBtn = el('button', 'kc-send'); sendBtn.type = 'button'; sendBtn.setAttribute('aria-label', '보내기'); sendBtn.appendChild(icon('send')); sendBtn.disabled = true;
        sendBtn.addEventListener('click', () => send());
        row.append(photoBtn, tplBtn, field, sendBtn, fileInput);
        compose.append(attachBox, tplPop, row);

        moreBtn = el('button', 'kc-more', '이전 대화 더 보기'); moreBtn.type = 'button'; moreBtn.addEventListener('click', loadOlder);
        chatPane.replaceChildren(head, threadEl, compose);
    }

    function subLine(uid) {
        const info = nameOf.get(uid) || {};
        return [info.id, info.grade].filter(Boolean).join(' · ') || '담당 학생';
    }
    function updateSend() { if (sendBtn) sendBtn.disabled = !(inputEl.value.trim() || attachment); }
    function clearAttachment() { attachment = null; if (attachBox) attachBox.classList.remove('on'); if (fileInput) fileInput.value = ''; updateSend(); }
    async function onPickFile() {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try { attachment = await KpChat.compressImage(f); attachImg.src = attachment; attachBox.classList.add('on'); updateSend(); }
        catch (e) { attachment = null; fileInput.value = ''; deps.toast(e.message === 'not_image' ? '사진 파일만 보낼 수 있어요.' : '사진을 줄이지 못했어요. 다른 사진으로 해 보세요.'); }
    }

    // ---------- 대화 목록 ----------
    // 목록에 보일 방: 대화방 요약이 있는 학생 + (요약이 없어도) 내 담당 학생 명단에 있는 학생
    function roomList() {
        const uids = new Set(rooms.keys());
        (deps.getStudents() || []).forEach((s) => uids.add(s.id));
        const list = [];
        uids.forEach((uid) => {
            const meta = rooms.get(uid) || {};
            const info = nameOf.get(uid) || {};
            list.push({ uid, meta, name: info.name || '', id: info.id || '', unread: meta.unreadForTeacher || 0, lastAt: meta.lastAt || 0, waiting: meta.lastFrom === 'student' && (meta.lastAt || 0) > (meta.teacherReadAt || 0) || (meta.lastFrom === 'student' && (meta.unreadForTeacher || 0) > 0) });
        });
        list.sort((a, b) => (b.lastAt - a.lastAt) || a.name.localeCompare(b.name, 'ko'));
        return list;
    }

    function totalUnread() { let n = 0; rooms.forEach((m) => { n += m.unreadForTeacher || 0; }); return n; }

    function renderChips(all) {
        const unread = all.filter((r) => r.unread > 0).length, waiting = all.filter((r) => r.meta.lastFrom === 'student').length;
        const defs = [['all', '전체', all.length], ['unread', '안 읽음', unread], ['waiting', '답변 대기', waiting]];
        chipsEl.replaceChildren(...defs.map(([key, label, n]) => {
            const b = el('button', 'kt-chip' + (filter === key ? ' on' : ''), `${label}${key !== 'all' && n ? ' ' + n : ''}`); b.type = 'button';
            b.setAttribute('aria-pressed', filter === key ? 'true' : 'false');
            b.addEventListener('click', () => { filter = key; renderList(); });
            return b;
        }));
    }

    function renderList() {
        if (!built) return;
        const all = roomList();
        renderChips(all);
        let shown = all;
        if (filter === 'unread') shown = shown.filter((r) => r.unread > 0);
        if (filter === 'waiting') shown = shown.filter((r) => r.meta.lastFrom === 'student');
        if (query) shown = shown.filter((r) => (r.name || '').toLowerCase().includes(query) || (r.id || '').toLowerCase().includes(query));
        if (!shown.length) {
            const msg = !roomsLoaded ? '대화 목록을 불러오는 중이에요…' : (query ? '일치하는 학생이 없어요.' : filter === 'unread' ? '안 읽은 메시지가 없어요 👍' : filter === 'waiting' ? '답변을 기다리는 학생이 없어요 👍' : '담당 학생이 아직 없어요.');
            listEl.replaceChildren(el('div', 'kt-none', msg));
            return;
        }
        const now = Date.now();
        listEl.replaceChildren(...shown.map((r) => {
            const row = el('button', 'kt-room' + (r.uid === currentUid ? ' active' : '') + (r.unread ? ' unread' : '')); row.type = 'button'; row.setAttribute('role', 'listitem');
            row.dataset.uid = r.uid;
            row.append(el('div', 'kt-avatar', (r.name || '?').charAt(0)));
            const mid = el('div', 'kt-mid');
            const top = el('div', 'kt-top');
            top.appendChild(el('span', 'kt-name', r.name || '이름 불러오는 중'));
            if (r.meta.lastFrom === 'student') top.appendChild(el('span', 'kt-wait', '답변 대기'));
            mid.appendChild(top);
            const prev = r.lastAt ? (previewOf(r) || '') : '대화를 시작해 보세요';
            mid.appendChild(el('div', 'kt-prev' + (r.lastAt ? '' : ' none'), (r.meta.lastFrom === 'teacher' && r.lastAt ? '나: ' : '') + prev));
            const side = el('div', 'kt-side');
            side.appendChild(el('div', 'kt-when', KpChat.shortWhen(r.lastAt, now)));
            if (r.unread) side.appendChild(el('div', 'kt-badge', r.unread > 99 ? '99+' : String(r.unread)));
            row.append(mid, side);
            row.addEventListener('click', () => openRoom(r.uid));
            return row;
        }));
    }

    const previewPlain = new Map();   // `${uid}|${cipher}` → 평문 미리보기
    function previewOf(r) {
        const key = `${r.uid}|${r.meta.lastText || ''}`;
        if (!r.meta.lastText) return r.meta.lastFrom ? '사진을 보냈어요' : '';
        return previewPlain.get(key) || '…';
    }

    // 이름·미리보기 복호화(캐시) 후 목록 다시 그리기
    async function hydrate() {
        const wantNames = [], wantPrev = [];
        rooms.forEach((m, uid) => {
            if (m.studentName && !(nameOf.get(uid) && nameOf.get(uid).fromCipher === m.studentName)) wantNames.push({ uid, text: m.studentName });
            if (m.lastText && !previewPlain.has(`${uid}|${m.lastText}`)) wantPrev.push({ uid, text: m.lastText });
        });
        if (wantNames.length || wantPrev.length) {
            const out = await decryptCache.many([...wantNames, ...wantPrev]);
            wantNames.forEach((w, i) => { if (out[i]) { const cur = nameOf.get(w.uid) || {}; nameOf.set(w.uid, { ...cur, name: cur.fromStudents ? cur.name : out[i], fromCipher: w.text }); } });
            wantPrev.forEach((w, i) => { previewPlain.set(`${w.uid}|${w.text}`, out[wantNames.length + i] || ''); });
        }
        applyStudentNames();
        renderList();
    }

    // 담당 학생 명단(admin.html 이 이미 복호화해 둔 이름·아이디)을 이름 정보에 합친다
    function applyStudentNames() {
        (deps.getStudents() || []).forEach((s) => {
            const cur = nameOf.get(s.id) || {};
            nameOf.set(s.id, { ...cur, name: s.name || cur.name, id: s.u2mId || cur.id, grade: s.grade || cur.grade, fromStudents: !!s.name });
        });
    }

    // ---------- 방 열기 · 글 받기 ----------
    function closeMessages() {
        msgUnsubs.forEach((u) => { try { u(); } catch (e) { /* 이미 정리됨 */ } });
        msgUnsubs = []; items = new Map(); images = new Map(); asked = new Set(); sending = new Set();
        oldestKey = null; hasMore = false; firstFlush = false; incoming = []; attachment = null;
        clearTimeout(flushTimer);
    }

    function openRoom(uid) {
        if (!built) return;
        closeMessages();
        currentUid = uid;
        buildChatPane(uid);
        wrap.classList.add('show-chat');
        renderList();
        const q = deps.database.ref(`chatMsgs/${uid}`).orderByKey().limitToLast(PAGE);
        const onAdd = (snap) => { if (currentUid !== uid) return; incoming.push({ id: snap.key, ...snap.val() }); schedule(); };
        const onRemoved = (snap) => { const it = items.get(snap.key); if (!it || it.local) return; items.delete(snap.key); renderThread(false); };
        q.on('child_added', onAdd); q.on('child_changed', onAdd); q.on('child_removed', onRemoved);
        msgUnsubs.push(() => { q.off('child_added', onAdd); q.off('child_changed', onAdd); q.off('child_removed', onRemoved); });
        q.once('value').then((s) => { if (currentUid === uid && !s.exists()) { firstFlush = true; renderThread(true); } });
        setTimeout(() => inputEl && inputEl.focus({ preventScroll: true }), 80);
        markRead();
    }

    function schedule() { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 30); }

    async function flush() {
        const uid = currentUid;
        const batch = incoming; incoming = [];
        if (!batch.length || !uid) return;
        const need = batch.filter((m) => m.text && !(items.get(m.id) && items.get(m.id).plain));
        const plains = await decryptCache.many(need.map((m) => ({ text: m.text, chatId: m.id })));
        if (currentUid !== uid) return;
        const byId = new Map(need.map((m, i) => [m.id, plains[i]]));
        let newStudent = false;
        for (const m of batch) {
            const local = items.get(m.id);
            if (local && (sending.has(m.id) || local.failed)) continue;
            const plain = local && local.plain ? local.plain : (byId.get(m.id) || '');
            if (!local && m.from === 'student') newStudent = true;
            items.set(m.id, { id: m.id, from: m.from, text: m.text ? (plain || '(읽을 수 없는 메시지)') : '', plain, img: m.img === true, at: m.at, teacher: m.teacher, pending: false, failed: false, local: !!(local && local.local) });
            if (!oldestKey || m.id < oldestKey) oldestKey = m.id;
        }
        if (!firstFlush) { firstFlush = true; hasMore = items.size >= PAGE; }
        renderThread(batch.length > 1 || newStudent);
        if (newStudent) markRead();
    }

    async function loadOlder() {
        if (!oldestKey || !currentUid) return;
        const uid = currentUid;
        moreBtn.disabled = true;
        const before = threadEl.scrollHeight;
        try {
            const s = await deps.database.ref(`chatMsgs/${uid}`).orderByKey().endAt(oldestKey).limitToLast(PAGE + 1).once('value');
            const older = []; s.forEach((c) => { if (c.key !== oldestKey) older.push({ id: c.key, ...c.val() }); });
            hasMore = older.length >= PAGE;
            const plains = await decryptCache.many(older.map((m) => ({ text: m.text, chatId: m.id })));
            if (currentUid !== uid) return;
            older.forEach((m, i) => { items.set(m.id, { id: m.id, from: m.from, text: m.text ? (plains[i] || '(읽을 수 없는 메시지)') : '', plain: plains[i], img: m.img === true, at: m.at, teacher: m.teacher }); if (m.id < oldestKey) oldestKey = m.id; });
            renderThread(false);
            threadEl.scrollTop = threadEl.scrollHeight - before;
        } catch (e) { deps.toast('이전 대화를 불러오지 못했어요.'); }
        if (moreBtn) moreBtn.disabled = false;
    }

    function requestImage(id) {
        if (asked.has(id) || !currentUid) return;
        asked.add(id);
        const uid = currentUid;
        deps.database.ref(`chatImages/${uid}/${id}`).once('value').then((s) => {
            images.set(id, s.val() || 'EXPIRED');
            if (currentUid === uid) KpChat.fillImage(threadEl, id, images.get(id), KpChat.openImageViewer);
        }).catch(() => { images.set(id, 'EXPIRED'); KpChat.fillImage(threadEl, id, 'EXPIRED'); });
    }

    function renderThread(stick) {
        if (!threadEl || !currentUid) return;
        const meta = rooms.get(currentUid) || {};
        const list = [...items.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const near = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 140;
        if (!list.length) {
            const box = el('div', 'kc-empty');
            const ic = el('div', 'kc-empty-icon'); ic.appendChild(icon('chat'));
            const nm = (nameOf.get(currentUid) || {}).name || '학생';
            box.append(ic, el('h3', '', `${nm} 학생과의 첫 대화예요`), el('p', '', '아래에서 먼저 인사를 건네 보세요. 자주 쓰는 답변(⚡)도 쓸 수 있어요.'));
            threadEl.replaceChildren(box);
        } else {
            KpChat.renderThread(threadEl, list, {
                me: 'teacher', peerName: (nameOf.get(currentUid) || {}).name || '학생', peerReadAt: meta.studentReadAt || 0,
                peerLabel: () => (nameOf.get(currentUid) || {}).name || '학생',
                images, requestImage, openImage: KpChat.openImageViewer, retry,
            });
            if (hasMore) threadEl.insertBefore(moreBtn, threadEl.firstChild);
        }
        if (stick || near) threadEl.scrollTop = threadEl.scrollHeight;
    }

    // ---------- 읽음 ----------
    function markRead() {
        if (!currentUid || document.visibilityState !== 'visible') return;
        const m = rooms.get(currentUid);
        if (m && (m.unreadForTeacher || 0) === 0 && (m.teacherReadAt || 0) >= (m.lastAt || 0)) return;
        if (!m) return;   // 아직 대화방 요약이 없으면(새 방) 읽음 처리할 게 없다
        deps.database.ref().update({ [`chatMeta/${currentUid}/teacherReadAt`]: ts(), [`chatMeta/${currentUid}/unreadForTeacher`]: 0 }).catch(() => { /* 읽음 표시는 실패해도 대화에는 영향 없음 */ });
    }

    // ---------- 보내기 ----------
    async function send(retryItem) {
        const text = retryItem ? retryItem.text : inputEl.value.trim();
        const img = retryItem ? retryItem.imgData : attachment;
        if (!text && !img) return;
        const uid = currentUid;
        if (!uid) return;
        if (retryItem) items.delete(retryItem.id);
        const id = deps.database.ref(`chatMsgs/${uid}`).push().key;
        items.set(id, { id, from: 'teacher', teacher: deps.teacher, text, plain: text, img: !!img, imgData: img, at: Date.now(), pending: true, local: true });
        sending.add(id);
        if (img) images.set(id, img);
        if (!retryItem) { inputEl.value = ''; KpChat.autoGrow(inputEl); clearAttachment(); }
        tplPop.hidden = true;
        renderThread(true);
        try {
            const preview = KpChat.previewOf(text, !!img);
            const enc = await deps.encrypt(text ? [text, preview] : [preview]);
            const encText = text ? enc[0] : null, encPreview = text ? enc[1] : enc[0];
            const msg = { from: 'teacher', teacher: deps.teacher, at: ts() };
            if (encText) msg.text = encText;
            if (img) msg.img = true;
            const meta = rooms.get(uid) || {};
            const updates = {
                [`chatMsgs/${uid}/${id}`]: msg,
                [`chatMeta/${uid}/lastAt`]: ts(), [`chatMeta/${uid}/lastFrom`]: 'teacher', [`chatMeta/${uid}/lastText`]: encPreview,
                [`chatMeta/${uid}/unreadForStudent`]: inc(), [`chatMeta/${uid}/teacherReadAt`]: ts(), [`chatMeta/${uid}/unreadForTeacher`]: 0,
                [`chatMeta/${uid}/teacher`]: deps.teacher,
            };
            if (!meta.studentName) { const s = (deps.getStudents() || []).find((x) => x.id === uid); if (s && s.nameCipher) updates[`chatMeta/${uid}/studentName`] = s.nameCipher; }
            if (img) updates[`chatImages/${uid}/${id}`] = img;
            await deps.database.ref().update(updates);
            sending.delete(id);
            const done = items.get(id); if (done) { done.pending = false; renderThread(false); }
        } catch (e) {
            sending.delete(id);
            const it = items.get(id); if (it) { it.pending = false; it.failed = true; }
            renderThread(true);
            deps.toast('메시지를 보내지 못했어요. 인터넷 연결을 확인해 주세요.');
        }
    }
    function retry(id) { const it = items.get(id); if (it && it.failed) send(it); }

    // ---------- 자주 쓰는 답변 ----------
    function renderTemplates() {
        if (!tplPop) return;
        const saved = templates.length > 0;
        const head = el('div', 'kt-tplhead');
        head.append(el('span', '', saved ? '자주 쓰는 답변' : '자주 쓰는 답변 (예시)'));
        const closeB = el('button', 'kc-iconbtn'); closeB.type = 'button'; closeB.setAttribute('aria-label', '닫기'); closeB.appendChild(icon('close')); closeB.addEventListener('click', () => { tplPop.hidden = true; });
        head.appendChild(closeB);
        const list = el('div', 'kt-tpllist');
        const src = saved ? templates : DEFAULT_TEMPLATES.map((t, i) => ({ id: 'd' + i, text: t, example: true }));
        src.forEach((t) => {
            const row = el('div', 'kt-tpl');
            const use = el('button', 'kt-tpltext', t.text); use.type = 'button';
            use.addEventListener('click', () => { insertText(t.text); tplPop.hidden = true; });
            row.appendChild(use);
            if (t.example) {
                const add = el('button', 'kt-tplact', '내 답변으로 저장'); add.type = 'button';
                add.addEventListener('click', () => saveTemplate(t.text));
                row.appendChild(add);
            } else {
                const del = el('button', 'kt-tplact danger', '삭제'); del.type = 'button';
                del.addEventListener('click', () => deleteTemplate(t.id));
                row.appendChild(del);
            }
            list.appendChild(row);
        });
        const foot = el('button', 'kt-tplsave', '＋ 지금 쓴 글을 자주 쓰는 답변으로 저장'); foot.type = 'button';
        foot.addEventListener('click', () => { const t = inputEl.value.trim(); if (!t) { deps.toast('먼저 입력칸에 저장할 답변을 적어 주세요.'); return; } saveTemplate(t); });
        tplPop.replaceChildren(head, list, foot);
    }
    function insertText(text) {
        const s = inputEl.selectionStart || 0, e = inputEl.selectionEnd || 0, v = inputEl.value;
        const joined = (v.slice(0, s) + text + v.slice(e)).slice(0, MAX_CHARS);
        inputEl.value = joined; inputEl.focus(); inputEl.selectionStart = inputEl.selectionEnd = Math.min(joined.length, s + text.length);
        KpChat.autoGrow(inputEl); updateSend();
    }
    function saveTemplate(text) {
        if (templates.length >= MAX_TEMPLATES) { deps.toast(`자주 쓰는 답변은 ${MAX_TEMPLATES}개까지 저장할 수 있어요.`); return; }
        if (templates.some((t) => t.text === text)) { deps.toast('이미 저장된 답변이에요.'); return; }
        const ref = deps.database.ref(`chatTemplates/${deps.teacher}`).push();
        ref.set(text.slice(0, 480)).then(() => deps.toast('저장했어요.')).catch(() => deps.toast('저장하지 못했어요.'));
    }
    function deleteTemplate(id) {
        deps.database.ref(`chatTemplates/${deps.teacher}/${id}`).remove().catch(() => deps.toast('삭제하지 못했어요.'));
    }

    // ---------- 목록 구독 · 새 메시지 알림 ----------
    function watchRooms() {
        const ref = deps.database.ref('chatMeta').orderByChild('teacher').equalTo(deps.teacher);
        const cb = (snap) => {
            const next = new Map();
            snap.forEach((c) => { next.set(c.key, c.val() || {}); });
            // 새 학생 메시지 감지(처음 불러올 때는 알리지 않는다)
            if (roomsLoaded) {
                next.forEach((m, uid) => {
                    const prev = prevLastAt.get(uid) || 0;
                    if (m.lastFrom === 'student' && (m.lastAt || 0) > prev && uid !== currentUid) notifyNew(uid);
                    else if (m.lastFrom === 'student' && (m.lastAt || 0) > prev && uid === currentUid && document.visibilityState !== 'visible') notifyNew(uid);
                });
            }
            next.forEach((m, uid) => prevLastAt.set(uid, m.lastAt || 0));
            rooms = next;
            roomsLoaded = true;
            const total = totalUnread();
            if (deps.onUnread && total !== lastTotal) { lastTotal = total; deps.onUnread(total); }
            hydrate();
            if (currentUid) { renderThread(false); markRead(); }
        };
        ref.on('value', cb);
        unsubs.push(() => ref.off('value', cb));
    }

    function notifyNew(uid) {
        beep();
        const name = (nameOf.get(uid) || {}).name || '학생';
        desktopNotify(uid, name);
        deps.toast(`💬 ${name} 학생의 새 메시지`);
    }

    function watchTemplates() {
        const ref = deps.database.ref(`chatTemplates/${deps.teacher}`);
        const cb = (snap) => { const out = []; snap.forEach((c) => { if (typeof c.val() === 'string') out.push({ id: c.key, text: c.val() }); }); templates = out; if (tplPop && !tplPop.hidden) renderTemplates(); };
        ref.on('value', cb);
        unsubs.push(() => ref.off('value', cb));
    }

    // ---------- 시작 · 정리 ----------
    function init(d) {
        destroy();
        deps = d;
        try { soundOn = localStorage.getItem('kp_chat_sound') !== '0'; } catch (e) { soundOn = true; }
        decryptCache = KpChat.makeDecryptCache(d.decrypt);
        build();
        d.container.replaceChildren(root);
        watchRooms();
        watchTemplates();
        renderList();
    }

    function refreshStudents() { if (!built) return; applyStudentNames(); renderList(); if (currentUid && headName) { headName.textContent = (nameOf.get(currentUid) || {}).name || '학생'; headSub.textContent = subLine(currentUid); } }

    function destroy() {
        unsubs.forEach((u) => { try { u(); } catch (e) { /* 이미 정리됨 */ } });
        unsubs = [];
        closeMessages();
        rooms = new Map(); prevLastAt = new Map(); roomsLoaded = false; nameOf = new Map(); previewPlain.clear(); templates = []; lastTotal = -1; currentUid = null;
        filter = 'all'; query = '';
        if (root && root.parentNode) root.parentNode.removeChild(root);
        root = null; built = false;
    }

    window.KpChatTeacher = { init, destroy, refreshStudents, openRoom: (uid) => openRoom(uid), isOpenRoom: () => currentUid };
})();
