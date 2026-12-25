/* 대화 화면 공용 도구 (학생 화면 chat-student.js · 선생님 화면 chat-teacher.js 가 같이 쓴다).
   - 모든 글·이름은 textContent / DOM API로만 넣는다(HTML 주입 없음).
   - 사진은 브라우저에서 줄인 JPEG(data URL)로만 다룬다. */
(function () {
    'use strict';
    const KpChat = {};
    const MAX_IMAGE_CHARS = 280000;   // Firebase 규칙: 사진 한 장은 30만 자 미만

    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }
    KpChat.el = el;

    // ---------- 시간 ----------
    const pad = (n) => String(n).padStart(2, '0');
    KpChat.timeLabel = (ts) => {
        const d = new Date(ts), h = d.getHours();
        return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${pad(d.getMinutes())}`;
    };
    KpChat.dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
    KpChat.dateLabel = (ts) => {
        const d = new Date(ts), days = ['일', '월', '화', '수', '목', '금', '토'];
        return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${days[d.getDay()]}요일`;
    };
    // 대화 목록에 쓰는 짧은 시각: 오늘이면 시각, 어제면 "어제", 올해면 "월/일", 아니면 "년.월.일"
    KpChat.shortWhen = (ts, now = Date.now()) => {
        if (!ts) return '';
        const d = new Date(ts), n = new Date(now);
        if (KpChat.dayKey(ts) === KpChat.dayKey(now)) return KpChat.timeLabel(ts);
        const y = new Date(now - 86400000);
        if (KpChat.dayKey(ts) === KpChat.dayKey(y.getTime())) return '어제';
        return d.getFullYear() === n.getFullYear() ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getFullYear() % 100}.${d.getMonth() + 1}.${d.getDate()}`;
    };

    // 대화 목록의 "마지막 말" 미리보기(40자). 사진만 보냈으면 안내 문구.
    KpChat.previewOf = (plain, hasImg) => {
        const t = String(plain || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        return t || (hasImg ? '사진을 보냈어요' : '');
    };

    // ---------- 사진 줄이기 ----------
    // 파일 → 한 변 최대 1280px 이하 JPEG(data URL). 규칙의 크기 제한(28만 자)을 넘으면 더 작게/낮은 화질로 다시 시도한다.
    KpChat.compressImage = async function (file) {
        if (!file || !/^image\//.test(file.type || '')) throw new Error('not_image');
        if (file.size > 25 * 1024 * 1024) throw new Error('too_big');
        let bitmap;
        try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
        catch (e) { bitmap = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = URL.createObjectURL(file); }); }
        const w0 = bitmap.width || bitmap.naturalWidth, h0 = bitmap.height || bitmap.naturalHeight;
        if (!w0 || !h0) throw new Error('bad_image');
        for (const side of [1280, 1024, 800, 640, 480]) {
            const scale = Math.min(1, side / Math.max(w0, h0));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w0 * scale)); canvas.height = Math.max(1, Math.round(h0 * scale));
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // 투명 PNG가 검게 나오지 않게
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            for (const q of [0.8, 0.7, 0.6, 0.5, 0.4]) {
                const url = canvas.toDataURL('image/jpeg', q);
                if (url.length <= MAX_IMAGE_CHARS) return url;
            }
        }
        throw new Error('too_large');
    };
    KpChat.MAX_IMAGE_CHARS = MAX_IMAGE_CHARS;

    // ---------- 복호화 캐시 ----------
    // decryptFn(items:[{text, chatId}]) → Promise<string[]>. 이미 푼 글은 다시 요청하지 않는다.
    KpChat.makeDecryptCache = function (decryptFn) {
        const cache = new Map();
        const key = (it) => `${it.chatId || ''}\u0001${it.text}`;
        return {
            async many(items) {
                const miss = [], seen = new Set();
                items.forEach((it) => { const k = key(it); if (it.text && !cache.has(k) && !seen.has(k)) { seen.add(k); miss.push(it); } });
                if (miss.length) {
                    let out = [];
                    try { out = await decryptFn(miss); } catch (e) { out = []; }
                    miss.forEach((it, i) => { if (typeof out[i] === 'string' && out[i] !== '') cache.set(key(it), out[i]); });
                }
                return items.map((it) => (it.text ? (cache.get(key(it)) || '') : ''));
            },
            put(it, plain) { if (it.text && plain) cache.set(key(it), plain); },
        };
    };

    // ---------- 아이콘 ----------
    const ICONS = {
        back: '<path d="M15 5l-7 7 7 7"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        send: '<path d="M5 12l14-7-5 14-2.5-5.5L5 12z"/>',
        image: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10.5" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        bolt: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6L13 3z"/>',
        bell: '<path d="M6 16V11a6 6 0 1112 0v5l1.5 2h-15L6 16zM10 20a2 2 0 004 0"/>',
        search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
        chat: '<path d="M4 5h16v11H9l-5 4V5z"/><path d="M8 9h8M8 12h5"/>',
    };
    KpChat.icon = (name, cls) => {
        const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
        s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
        s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
        s.innerHTML = ICONS[name] || '';
        return s;
    };

    // ---------- 말풍선 목록 그리기 ----------
    /* items: [{ id, from:'student'|'teacher', text, img, at, teacher, pending, failed }] (시간순)
       opts: { me:'student'|'teacher', peerReadAt, peerName, images: Map(id→dataURL|'EXPIRED'), requestImage(id), openImage(url), retry(id) }
       - 같은 사람이 같은 분에 이어서 보낸 글은 묶어서 시각을 마지막에만, 상대 아바타는 첫 글에만 보여 준다.
       - 읽음 표시: 내가 보낸 마지막 글을 상대가 읽었으면 "읽음". */
    KpChat.renderThread = function (listEl, items, opts) {
        const frag = document.createDocumentFragment();
        const minute = (t) => Math.floor(t / 60000);
        let lastDay = null, lastOwnIdx = -1;
        items.forEach((it, i) => { if (it.from === opts.me && !it.pending && !it.failed) lastOwnIdx = i; });

        items.forEach((it, i) => {
            if (KpChat.dayKey(it.at) !== lastDay) {
                lastDay = KpChat.dayKey(it.at);
                frag.appendChild(el('div', 'kc-day', KpChat.dateLabel(it.at)));
            }
            const mine = it.from === opts.me;
            const prev = items[i - 1], next = items[i + 1];
            const sameAsPrev = prev && prev.from === it.from && KpChat.dayKey(prev.at) === KpChat.dayKey(it.at) && minute(prev.at) === minute(it.at);
            const sameAsNext = next && next.from === it.from && KpChat.dayKey(next.at) === KpChat.dayKey(it.at) && minute(next.at) === minute(it.at);

            const row = el('div', 'kc-row ' + (mine ? 'mine' : 'theirs') + (it.pending ? ' pending' : '') + (sameAsPrev ? ' cont' : ''));
            row.dataset.id = it.id;
            if (!mine) row.appendChild(el('div', 'kc-avatar' + (sameAsPrev ? ' ghost' : ''), sameAsPrev ? '' : (opts.peerName || '?').charAt(0)));

            const col = el('div', 'kc-col');
            if (!mine && !sameAsPrev && opts.peerLabel) col.appendChild(el('div', 'kc-sender', opts.peerLabel(it)));
            const line = el('div', 'kc-line');
            const bubble = el('div', 'kc-bubble');
            if (it.img) {
                const holder = el('div', 'kc-img loading');
                holder.dataset.imgId = it.id;
                bubble.classList.add('has-img');
                bubble.appendChild(holder);
                const have = opts.images && opts.images.get(it.id);
                if (have) KpChat.fillImageHolder(holder, have, opts.openImage);
                else if (opts.requestImage) opts.requestImage(it.id);
            }
            if (it.text) bubble.appendChild(el('div', 'kc-text', it.text));
            line.appendChild(bubble);

            const meta = el('div', 'kc-meta');
            if (it.failed) {
                const retry = el('button', 'kc-retry', '보내지 못했어요 · 다시 보내기'); retry.type = 'button';
                retry.addEventListener('click', () => opts.retry && opts.retry(it.id));
                meta.appendChild(retry);
            } else if (it.pending) {
                meta.appendChild(el('span', 'kc-state', '전송 중…'));
            } else {
                if (i === lastOwnIdx && mine && opts.peerReadAt && opts.peerReadAt >= it.at) meta.appendChild(el('span', 'kc-read', '읽음'));
                if (!sameAsNext) meta.appendChild(el('span', 'kc-time', KpChat.timeLabel(it.at)));
            }
            line.appendChild(meta);
            col.appendChild(line);
            row.appendChild(col);
            frag.appendChild(row);
        });
        listEl.replaceChildren(frag);
    };

    // 사진 자리표시(.kc-img.loading)를 실제 사진 또는 "만료됨" 안내로 채운다.
    KpChat.fillImageHolder = function (holder, dataUrl, openImage) {
        holder.classList.remove('loading');
        if (dataUrl === 'EXPIRED' || !/^data:image\/jpeg;base64,/.test(dataUrl)) {
            holder.classList.add('expired');
            holder.replaceChildren(el('span', '', '사진을 볼 수 없어요'));
            return;
        }
        const img = document.createElement('img');
        img.alt = '보낸 사진'; img.src = dataUrl; img.loading = 'lazy';
        img.addEventListener('click', () => openImage && openImage(dataUrl));
        holder.replaceChildren(img);
    };
    KpChat.fillImage = function (listEl, id, dataUrl, openImage) {
        listEl.querySelectorAll('.kc-img[data-img-id]').forEach((h) => { if (h.dataset.imgId === id) KpChat.fillImageHolder(h, dataUrl, openImage); });
    };

    // 사진 크게 보기(전체 화면). 아무 데나 누르거나 Esc로 닫는다.
    KpChat.openImageViewer = function (dataUrl) {
        const back = el('div', 'kc-viewer'); back.setAttribute('role', 'dialog'); back.setAttribute('aria-label', '사진 크게 보기');
        const img = document.createElement('img'); img.src = dataUrl; img.alt = '보낸 사진';
        const close = el('button', 'kc-viewer-x'); close.type = 'button'; close.setAttribute('aria-label', '닫기'); close.appendChild(KpChat.icon('close'));
        const done = () => { document.removeEventListener('keydown', onKey, true); back.remove(); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } };
        back.addEventListener('click', done); close.addEventListener('click', done);
        document.addEventListener('keydown', onKey, true);
        back.append(img, close); document.body.appendChild(back); close.focus();
    };

    // 입력 칸 높이를 글 길이에 맞춘다(최대 5줄).
    KpChat.autoGrow = function (ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 128) + 'px'; };

    window.KpChat = KpChat;
})();
