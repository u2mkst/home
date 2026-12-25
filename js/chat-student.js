/* 학생 대화방 — 담당 선생님과의 1:1 대화(전체 화면). 마스터가 "새 대화"를 켰을 때만 index.html 이 연결한다.
   데이터: chatMeta/{uid}(요약) · chatMsgs/{uid}/{id}(글) · chatImages/{uid}/{id}(사진)  — Firebase 규칙은 database.rules.json 참고.
   사용: KpChatStudent.init({ database, firebase, uid, getStudent, encrypt, decrypt, toast, onUnread }); KpChatStudent.open(); */
(function () {
    'use strict';
    const { el, icon } = KpChat;
    const PAGE = 40;                 // 처음 불러오는 글 수(더 보기로 이전 대화)
    const COOLDOWN_MS = 3000;        // 규칙과 같은 값(연속 전송 간격)
    const MAX_CHARS = 1000;

    let deps = null, built = false, opened = false, started = false;
    let root, panel, listEl, inputEl, sendBtn, attachBtn, fileInput, attachBox, attachImg, headName, headAvatar, headSub, moreBtn, emptyEl;
    const items = new Map();         // id → { id, from, text, img, at, teacher, pending, failed }
    const images = new Map();        // id → data URL | 'EXPIRED'
    const asked = new Set();         // 사진을 이미 요청한 id
    let meta = {}, metaSeen = false, teacher = '', oldestKey = null, hasMore = false, firstFlushDone = false;
    let attachment = null, lastSendAt = 0, incoming = [], flushTimer = 0, decryptCache = null, unsubs = [];
    // Firebase SDK는 서버가 받아들이기 전에 내가 쓴 글을 먼저 이벤트로 알려 준다. 서버가 확인(또는 거절)하기 전까지는 "전송 중"으로 둔다.
    const sending = new Set();

    const ts = () => deps.firebase.database.ServerValue.TIMESTAMP;
    const inc = () => deps.firebase.database.ServerValue.increment(1);

    // ---------- 화면 만들기 ----------
    function build() {
        if (built) return;
        built = true;
        root = el('div', 'kc-root kc-screen');
        root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', '선생님과 대화');
        panel = el('div', 'kc-panel');

        const head = el('div', 'kc-head');
        const back = el('button', 'kc-iconbtn'); back.type = 'button'; back.setAttribute('aria-label', '대화 닫기'); back.appendChild(icon('back'));
        back.addEventListener('click', close);
        headAvatar = el('div', 'kc-head-avatar', '선');
        const ht = el('div', 'kc-head-text');
        headName = el('div', 'kc-head-name', '선생님'); headSub = el('div', 'kc-head-sub', '담당 선생님');
        ht.append(headName, headSub);
        head.append(back, headAvatar, ht);

        listEl = el('div', 'kc-list'); listEl.setAttribute('role', 'log'); listEl.setAttribute('aria-live', 'polite'); listEl.setAttribute('aria-label', '대화 내용');

        const compose = el('div', 'kc-compose');
        attachBox = el('div', 'kc-attach');
        attachImg = document.createElement('img'); attachImg.alt = '첨부한 사진';
        const attachLabel = el('span', '', '사진 1장을 함께 보내요');
        const attachX = el('button', 'kc-iconbtn'); attachX.type = 'button'; attachX.setAttribute('aria-label', '사진 빼기'); attachX.appendChild(icon('close'));
        attachX.addEventListener('click', clearAttachment);
        attachBox.append(attachImg, attachLabel, attachX);

        const row = el('div', 'kc-inputrow');
        attachBtn = el('button', 'kc-iconbtn'); attachBtn.type = 'button'; attachBtn.setAttribute('aria-label', '사진 보내기'); attachBtn.appendChild(icon('image'));
        fileInput = document.createElement('input'); fileInput.type = 'file'; fileInput.accept = 'image/*'; fileInput.hidden = true;
        attachBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', onPickFile);
        const field = el('div', 'kc-field');
        inputEl = document.createElement('textarea'); inputEl.rows = 1; inputEl.maxLength = MAX_CHARS; inputEl.placeholder = '메시지를 입력하세요'; inputEl.setAttribute('aria-label', '메시지 입력');
        inputEl.addEventListener('input', () => { KpChat.autoGrow(inputEl); updateSend(); });
        inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
        field.appendChild(inputEl);
        sendBtn = el('button', 'kc-send'); sendBtn.type = 'button'; sendBtn.setAttribute('aria-label', '보내기'); sendBtn.appendChild(icon('send')); sendBtn.disabled = true;
        sendBtn.addEventListener('click', () => send());
        row.append(attachBtn, field, sendBtn, fileInput);
        compose.append(attachBox, row);

        moreBtn = el('button', 'kc-more', '이전 대화 더 보기'); moreBtn.type = 'button'; moreBtn.addEventListener('click', loadOlder);
        panel.append(head, listEl, compose);
        root.appendChild(panel);
        document.body.appendChild(root);
        root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.kc-viewer')) close(); });
        document.addEventListener('visibilitychange', () => { if (opened && document.visibilityState === 'visible') markRead(); });
    }

    function updateSend() { sendBtn.disabled = !(inputEl.value.trim() || attachment); }

    function clearAttachment() { attachment = null; attachBox.classList.remove('on'); fileInput.value = ''; updateSend(); }

    async function onPickFile() {
        const f = fileInput.files && fileInput.files[0];
        if (!f) return;
        try {
            attachment = await KpChat.compressImage(f);
            attachImg.src = attachment; attachBox.classList.add('on'); updateSend();
        } catch (e) {
            attachment = null; fileInput.value = '';
            deps.toast(e.message === 'not_image' ? '사진 파일만 보낼 수 있어요.' : '사진을 줄이지 못했어요. 다른 사진으로 해 보세요.');
        }
    }

    // ---------- 그리기 ----------
    function sorted() { return [...items.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); }

    function render(stick) {
        const list = sorted();
        const nearBottom = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 140;
        headName.textContent = teacher ? `${teacher} 선생님` : '선생님';
        headAvatar.textContent = teacher ? teacher.charAt(0) : '선';
        headSub.textContent = teacher ? '담당 선생님' : '담당 선생님이 아직 정해지지 않았어요';
        if (!list.length) {
            listEl.replaceChildren(emptyView());
        } else {
            KpChat.renderThread(listEl, list, {
                me: 'student', peerName: teacher, peerReadAt: meta.teacherReadAt || 0,
                peerLabel: (it) => `${it.teacher || teacher || ''} 선생님`.trim(),
                images, requestImage, openImage: KpChat.openImageViewer, retry,
            });
            if (hasMore) listEl.insertBefore(moreBtn, listEl.firstChild);
        }
        if (stick || nearBottom) listEl.scrollTop = listEl.scrollHeight;
    }

    function emptyView() {
        const box = el('div', 'kc-empty');
        const ic = el('div', 'kc-empty-icon'); ic.appendChild(icon('chat'));
        if (!teacher) {
            box.append(ic, el('h3', '', '담당 선생님을 정해 주세요'), el('p', '', '프로필에서 담당 선생님을 고르면 여기서 대화할 수 있어요.'));
        } else {
            box.append(ic, el('h3', '', `${teacher} 선생님께 물어보세요`), el('p', '', '궁금한 것을 적거나, 풀다 막힌 문제를 사진으로 찍어 보내 보세요.'));
        }
        return box;
    }

    // ---------- 사진 ----------
    function requestImage(id) {
        if (asked.has(id)) return;
        asked.add(id);
        deps.database.ref(`chatImages/${deps.uid}/${id}`).once('value').then((s) => {
            images.set(id, s.val() || 'EXPIRED');
            KpChat.fillImage(listEl, id, images.get(id), KpChat.openImageViewer);
        }).catch(() => { images.set(id, 'EXPIRED'); KpChat.fillImage(listEl, id, 'EXPIRED'); });
    }

    // ---------- 글 받기 ----------
    function start() {
        if (started) return;
        started = true;
        const q = deps.database.ref(`chatMsgs/${deps.uid}`).orderByKey().limitToLast(PAGE);
        const onAdd = (snap) => { incoming.push({ id: snap.key, ...snap.val() }); schedule(); };
        const onRemoved = (snap) => {
            const it = items.get(snap.key);
            if (!it || it.local) return;                 // 내가 보낸 글이 서버 거절로 되돌려진 경우 — send()의 오류 처리가 "실패"로 표시한다(이벤트가 늦게 와도 지우지 않음)
            items.delete(snap.key); render(false);       // 그 밖의 삭제(관리자 정리 등)는 화면에서도 뺀다
        };
        q.on('child_added', onAdd); q.on('child_changed', onAdd); q.on('child_removed', onRemoved);
        unsubs.push(() => { q.off('child_added', onAdd); q.off('child_changed', onAdd); q.off('child_removed', onRemoved); });
        // 글이 하나도 없어도 "비어 있음" 화면을 보여 주려고, 첫 로드가 끝난 시점을 한 번 알아낸다.
        q.once('value').then((s) => { if (!s.exists()) { firstFlushDone = true; render(true); } });
    }

    function schedule() { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 30); }

    async function flush() {
        const batch = incoming; incoming = [];
        if (!batch.length) return;
        const need = batch.filter((m) => m.text && !(items.get(m.id) && items.get(m.id).plain));
        const plains = await decryptCache.many(need.map((m) => ({ text: m.text, chatId: m.id })));
        const plainById = new Map(need.map((m, i) => [m.id, plains[i]]));
        let newTeacher = false;
        for (const m of batch) {
            const local = items.get(m.id);
            if (local && (sending.has(m.id) || local.failed)) continue;   // 내가 보내는 중이거나 이미 실패로 확정된 글: 서버 확인 전의 임시 이벤트는 무시
            const plain = local && local.plain ? local.plain : (plainById.get(m.id) || '');
            const isNew = !local;
            items.set(m.id, { id: m.id, from: m.from, text: m.text ? (plain || '(읽을 수 없는 메시지)') : '', plain, img: m.img === true, at: m.at, teacher: m.teacher, pending: false, failed: false, local: !!(local && local.local) });
            if (isNew && m.from === 'teacher') newTeacher = true;
            if (!oldestKey || m.id < oldestKey) oldestKey = m.id;
        }
        if (!firstFlushDone) { firstFlushDone = true; hasMore = items.size >= PAGE; }
        render(!opened || newTeacher || batch.length > 1);
        if (opened && newTeacher) markRead();
    }

    async function loadOlder() {
        if (!oldestKey) return;
        moreBtn.disabled = true;
        const before = listEl.scrollHeight;
        try {
            const s = await deps.database.ref(`chatMsgs/${deps.uid}`).orderByKey().endAt(oldestKey).limitToLast(PAGE + 1).once('value');
            const older = []; s.forEach((c) => { if (c.key !== oldestKey) older.push({ id: c.key, ...c.val() }); });
            hasMore = older.length >= PAGE;
            const plains = await decryptCache.many(older.map((m) => ({ text: m.text, chatId: m.id })));
            older.forEach((m, i) => {
                items.set(m.id, { id: m.id, from: m.from, text: m.text ? (plains[i] || '(읽을 수 없는 메시지)') : '', plain: plains[i], img: m.img === true, at: m.at, teacher: m.teacher });
                if (m.id < oldestKey) oldestKey = m.id;
            });
            render(false);
            listEl.scrollTop = listEl.scrollHeight - before;   // 보던 자리를 유지
        } catch (e) { deps.toast('이전 대화를 불러오지 못했어요.'); }
        moreBtn.disabled = false;
    }

    // ---------- 요약(meta): 안 읽은 수 · 선생님이 읽은 시각 ----------
    function watchMeta() {
        const ref = deps.database.ref(`chatMeta/${deps.uid}`);
        const cb = (snap) => {
            const prev = meta;
            meta = snap.val() || {};
            const t = meta.teacher || (deps.getStudent() || {}).teacher || '';
            if (t !== teacher) { teacher = t; if (built) render(false); }
            else if (built && opened) render(false);   // 읽음 표시 갱신
            if (deps.onUnread) deps.onUnread(meta.unreadForStudent || 0);
            // 대화창이 닫혀 있을 때 선생님 답장이 오면 조용히 알려 준다(팝업 없이 작은 안내만)
            if (metaSeen && !opened && meta.lastFrom === 'teacher' && (meta.lastAt || 0) > (prev.lastAt || 0)) deps.toast(`💬 ${teacher || '선생님'} 선생님의 새 메시지가 왔어요`);
            metaSeen = true;
        };
        ref.on('value', cb);
        unsubs.push(() => ref.off('value', cb));
    }

    function markRead() {
        if (!opened || document.visibilityState !== 'visible') return;
        const needs = (meta.unreadForStudent || 0) > 0 || (meta.lastFrom === 'teacher' && (meta.lastAt || 0) > (meta.studentReadAt || 0));
        if (!needs) return;
        deps.database.ref().update({ [`chatMeta/${deps.uid}/studentReadAt`]: ts(), [`chatMeta/${deps.uid}/unreadForStudent`]: 0 }).catch(() => { /* 읽음 표시는 실패해도 대화에는 영향 없음 */ });
    }

    // ---------- 보내기 ----------
    function friendly(err) {
        const denied = err && (err.code === 'PERMISSION_DENIED' || /permission/i.test(err.message || ''));
        return denied ? '메시지를 너무 빨리 보내고 있어요. 잠시 후 다시 시도해 주세요.' : '메시지를 보내지 못했어요. 인터넷 연결을 확인해 주세요.';
    }

    async function send(retryItem) {
        const text = retryItem ? retryItem.text : inputEl.value.trim();
        const img = retryItem ? retryItem.imgData : attachment;
        if (!text && !img) return;
        const student = deps.getStudent() || {};
        if (!teacher) { deps.toast('담당 선생님이 정해지면 메시지를 보낼 수 있어요.'); return; }
        const wait = lastSendAt + COOLDOWN_MS - Date.now();
        if (wait > 0) { deps.toast(`⏳ ${Math.ceil(wait / 1000)}초 뒤에 다시 보낼 수 있어요.`); return; }
        if (retryItem) items.delete(retryItem.id);

        const id = deps.database.ref(`chatMsgs/${deps.uid}`).push().key;
        lastSendAt = Date.now();
        items.set(id, { id, from: 'student', text, plain: text, img: !!img, imgData: img, at: Date.now(), pending: true, local: true });
        sending.add(id);
        if (img) images.set(id, img);
        if (!retryItem) { inputEl.value = ''; KpChat.autoGrow(inputEl); clearAttachment(); }
        render(true);

        try {
            const preview = KpChat.previewOf(text, !!img);
            const [encText, encPreview] = await deps.encrypt(text ? [text, preview] : [preview]).then((r) => (text ? r : [null, r[0]]));
            const msg = { from: 'student', at: ts() };
            if (encText) msg.text = encText;
            if (img) msg.img = true;
            const updates = {
                [`chatMsgs/${deps.uid}/${id}`]: msg,
                [`chatMeta/${deps.uid}/teacher`]: student.teacher || teacher,
                [`chatMeta/${deps.uid}/lastAt`]: ts(),
                [`chatMeta/${deps.uid}/lastFrom`]: 'student',
                [`chatMeta/${deps.uid}/lastText`]: encPreview,
                [`chatMeta/${deps.uid}/unreadForTeacher`]: inc(),
                [`writeThrottle/${deps.uid}/messages`]: ts(),
            };
            const rawName = student.name || student.studentName || student.userName;
            if (typeof rawName === 'string' && rawName.length < 400) updates[`chatMeta/${deps.uid}/studentName`] = rawName;
            if (img) updates[`chatImages/${deps.uid}/${id}`] = img;
            await deps.database.ref().update(updates);
            sending.delete(id);
            const done = items.get(id);
            if (done) { done.pending = false; render(false); }   // 서버가 받아 줌. 서버 시각은 child_changed 로 따라온다.
        } catch (e) {
            sending.delete(id);
            const it = items.get(id);
            if (it) { it.pending = false; it.failed = true; }
            render(true);
            deps.toast(friendly(e));
        }
    }

    function retry(id) { const it = items.get(id); if (it && it.failed) send(it); }

    // ---------- 열고 닫기 ----------
    function open() {
        if (!deps) return;
        build();
        start();
        opened = true;
        root.classList.add('open');
        render(true);
        markRead();
        setTimeout(() => inputEl.focus({ preventScroll: true }), 120);
    }

    function close() {
        if (!built) return;
        opened = false;
        root.classList.remove('open');
        inputEl.blur();
    }

    function init(d) {
        destroy();
        deps = d;
        decryptCache = KpChat.makeDecryptCache(d.decrypt);
        watchMeta();   // 닫혀 있어도 안 읽은 수는 계속 알아야 해서 처음부터 켠다
    }

    function destroy() {
        unsubs.forEach((u) => { try { u(); } catch (e) { /* 이미 정리됨 */ } });
        unsubs = []; started = false; items.clear(); images.clear(); asked.clear(); sending.clear();
        meta = {}; metaSeen = false; oldestKey = null; hasMore = false; firstFlushDone = false; incoming = [];
        if (root) { root.remove(); root = null; built = false; opened = false; }
    }

    window.KpChatStudent = { init, open, close, destroy, isOpen: () => opened };
})();
