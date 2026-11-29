/* 화면 안내(가이드) 엔진 — 실제 화면의 요소를 하나씩 비추며 짧게 설명한다(토스식 "한 번에 하나").
   사용: KpGuide.start([{ target: '#선택자', title: '제목', text: '설명' }, ...], { onDone(finished) {} })
   - 대상이 화면에 없으면(숨김 등) 그 단계는 건너뛴다.
   - 안내 중에는 뒤 화면이 눌리지 않는다. Esc = 그만 보기, Enter/→ = 다음, ← = 이전.
   - 모든 글은 textContent로만 넣는다(HTML 주입 없음). */
(function () {
    'use strict';
    let root, spot, tip, titleEl, textEl, stepEl, nextBtn, prevBtn, skipBtn, dotsEl;
    let steps = [], index = 0, opts = {}, active = false, raf = 0;

    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    }

    function build() {
        root = el('div', 'kg-root');
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', '화면 안내');
        spot = el('div', 'kg-spot');
        tip = el('div', 'kg-tip');
        stepEl = el('div', 'kg-step');
        titleEl = el('div', 'kg-title');
        textEl = el('div', 'kg-text');
        dotsEl = el('div', 'kg-dots');
        const actions = el('div', 'kg-actions');
        skipBtn = el('button', 'kg-btn kg-skip', '그만 볼래요');
        prevBtn = el('button', 'kg-btn kg-prev', '이전');
        nextBtn = el('button', 'kg-btn kg-next', '다음');
        [skipBtn, prevBtn, nextBtn].forEach(b => b.type = 'button');
        actions.append(skipBtn, prevBtn, nextBtn);
        tip.append(stepEl, titleEl, textEl, dotsEl, actions);
        root.append(spot, tip);
        skipBtn.addEventListener('click', () => finish(false));
        prevBtn.addEventListener('click', () => go(-1));
        nextBtn.addEventListener('click', () => go(1));
    }

    function visible(e) {
        if (!e) return false;
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    }

    function targetOf(step) {
        const e = document.querySelector(step.target);
        return visible(e) ? e : null;
    }

    function position() {
        raf = 0;
        if (!active) return;
        const step = steps[index];
        const target = targetOf(step);
        if (!target) return;
        const pad = 8, r = target.getBoundingClientRect();
        const vw = window.innerWidth, vh = window.innerHeight;
        const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad);
        const w = Math.min(vw - x - 4, r.width + pad * 2), h = Math.min(vh - y - 4, r.height + pad * 2);
        spot.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;

        const tw = Math.min(360, vw - 32);
        tip.style.width = tw + 'px';
        const th = tip.offsetHeight;
        let left = Math.min(Math.max(16, x + w / 2 - tw / 2), vw - tw - 16);
        let top = y + h + 14;
        if (top + th > vh - 16) top = y - th - 14;       // 아래에 자리가 없으면 위에
        if (top < 16) top = Math.max(16, vh - th - 16);   // 위에도 없으면 화면 아래쪽에 띄움
        tip.style.left = left + 'px';
        tip.style.top = top + 'px';
    }

    function schedule() { if (!raf) raf = requestAnimationFrame(position); }

    function render() {
        const step = steps[index];
        const target = targetOf(step);
        target.scrollIntoView({ block: 'center', behavior: 'auto' });
        stepEl.textContent = `${index + 1} / ${steps.length}`;
        titleEl.textContent = step.title || '';
        textEl.textContent = step.text || '';
        dotsEl.replaceChildren(...steps.map((_, i) => el('span', 'kg-dot' + (i === index ? ' on' : ''))));
        prevBtn.style.display = index === 0 ? 'none' : '';
        nextBtn.textContent = index === steps.length - 1 ? '다 봤어요' : '다음';
        tip.classList.remove('kg-pop'); void tip.offsetWidth; tip.classList.add('kg-pop');
        position();
        schedule();
        nextBtn.focus({ preventScroll: true });
    }

    function go(dir) {
        let i = index + dir;
        while (i >= 0 && i < steps.length && !targetOf(steps[i])) i += dir;   // 화면에 없는 단계는 건너뜀
        if (i >= steps.length) { finish(true); return; }
        if (i < 0) return;
        index = i;
        render();
    }

    function onKey(e) {
        if (!active) return;
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); go(1); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    }

    function finish(finished) {
        if (!active) return;
        active = false;
        window.removeEventListener('resize', schedule);
        window.removeEventListener('scroll', schedule, true);
        document.removeEventListener('keydown', onKey, true);
        root.classList.add('kg-out');
        setTimeout(() => { if (root.parentNode) root.parentNode.removeChild(root); }, 180);
        if (typeof opts.onDone === 'function') { try { opts.onDone(finished); } catch (e) { /* 안내가 끝나는 걸 막지 않는다 */ } }
    }

    function start(list, options) {
        if (active) finish(false);
        steps = (list || []).filter(s => s && s.target);
        opts = options || {};
        index = steps.findIndex(s => targetOf(s));
        if (index < 0) { if (typeof opts.onDone === 'function') opts.onDone(false); return false; }
        if (!root) build();
        root.classList.remove('kg-out');
        document.body.appendChild(root);
        active = true;
        window.addEventListener('resize', schedule);
        window.addEventListener('scroll', schedule, true);
        document.addEventListener('keydown', onKey, true);
        render();
        return true;
    }

    window.KpGuide = { start, stop: () => finish(false), isActive: () => active };
})();
