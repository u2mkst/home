// Master-only QR editor. The printed token never contains a student ID, name or URL.
(() => {
    const $ = id => document.getElementById('qr' + id);
    const panel = $('Panel');
    const select = $('View');
    const names = new Map(Array.from(select.options, o => [o.value, o.text]));
    const list = $('List');
    const form = $('Form');
    let items = [], editing = null, busy = false;
    let generation = 0;

    function status(message, error = false) {
        $('Msg').textContent = message;
        $('Msg').dataset.error = String(error);
    }
    async function request(payload) {
        const token = await getIdToken();
        if (!token) throw new Error('다시 로그인해 주세요.');
        const res = await fetch(BACKEND_URL + '/api/qr', {
            method:'POST', cache:'no-store', signal:AbortSignal.timeout(15000),
            headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token},
            body:JSON.stringify(payload)
        });
        if (res.status === 409) throw new Error('다른 곳에서 수정한 QR이에요. 새로고침 후 다시 확인해 주세요.');
        if (res.status === 403) throw new Error('마스터 계정으로 로그인해 주세요.');
        if (!res.ok) throw new Error('QR 정보를 처리하지 못했어요. 다시 시도해 주세요.');
        return res.json();
    }
    function lock(value) {
        busy = value;
        panel.querySelectorAll('button, input, select').forEach(el => el.disabled = value);
        panel.setAttribute('aria-busy', String(value));
    }
    async function run(task) {
        if (busy) return;
        const ticket = generation;
        lock(true);
        status('처리 중…');
        try {
            const result = await task();
            if (ticket !== generation) return;
            result();
        } catch (error) {
            if (ticket === generation) status(error.message || '잠시 후 다시 시도해 주세요.', true);
        } finally {
            if (ticket === generation) lock(false);
        }
    }
    function draw(key) {
        const qr = qrcode(0,'Q');
        qr.addData('KST:1:' + key);
        qr.make();
        const canvas = $('Canvas'), ctx = canvas.getContext('2d');
        const count = qr.getModuleCount();
        const size = Math.floor(canvas.width/(count+8));
        const edge = Math.floor((canvas.width-count*size)/2);
        ctx.fillStyle = 'white';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle = '#091d39';
        for (let y=0;y<count;y++) for (let x=0;x<count;x++) {
            if (qr.isDark(y,x)) ctx.fillRect(edge+x*size,edge+y*size,size,size);
        }
    }
    function choose(item) {
        editing = item;
        $('Name').value = item?.name || '';
        select.value = item?.view || 'mathq';
        $('Save').textContent = item ? '변경 저장' : 'QR 만들기';
        $('New').hidden = !item;
        $('Blank').hidden = !!item;
        $('Canvas').hidden = $('Export').hidden = true;
        $('Caption').textContent = item?.name || '';
        $('Hint').textContent = item ? (item.enabled ? '스캔 → ' + names.get(item.view) : '사용 중지됨') : '';
        if (item?.enabled) {
            draw(item.id);
            $('Canvas').hidden = $('Export').hidden = false;
        }
        status(item ? '저장하면 이미 인쇄한 QR에도 변경 사항이 적용돼요.' : '');
        render();
    }
    function render() {
        list.replaceChildren();
        for (const item of items) {
            const row = document.createElement('div');
            row.className = 'qr-row';
            row.setAttribute('aria-current', String(item.id === editing?.id));
            const meta = document.createElement('div');
            meta.className = 'qr-meta';
            const name = document.createElement('strong');
            name.textContent = item.name;
            const desc = document.createElement('small');
            desc.textContent = (item.enabled ? '사용 중' : '중지됨') + ' · ' + names.get(item.view);
            meta.append(name, desc);
            const edit = document.createElement('button');
            edit.textContent = '보기 · 수정';
            edit.onclick = () => { choose(item); panel.scrollIntoView({block:'start'}); };
            const toggle = document.createElement('button');
            toggle.textContent = item.enabled ? '사용 중지' : '다시 사용';
            if (item.enabled) toggle.className = 'qr-stop';
            toggle.onclick = () => {
                if (!confirm('「' + item.name + '」 QR을 ' + (item.enabled ? '중지할까요?' : '다시 사용할까요?'))) return;
                save({...item,enabled:!item.enabled});
            };
            row.append(meta,edit,toggle);
            list.appendChild(row);
        }
    }
    function save(item) {
        run(async () => {
            const {item:saved} = await request({...item,action:item.id?'update':'create'});
            return () => {
                items = [saved, ...items.filter(old => old.id !== saved.id)];
                choose(saved);
                status(saved.enabled ? '저장했어요. QR을 저장하거나 인쇄할 수 있어요.' : '이 QR의 사용을 중지했어요.');
            };
        });
    }
    form.onsubmit = e => {
        e.preventDefault();
        const name = $('Name').value.trim();
        if (!name) { status('QR 이름을 입력해 주세요.',true); return; }
        if (typeof qrcode !== 'function') { status('QR 생성기를 불러오지 못했어요. 페이지를 새로고침해 주세요.',true); return; }
        if (editing && editing.view !== select.value &&
            !confirm('이미 나눠 준 QR도 ‘'+ names.get(select.value) +'’ 화면을 열게 됩니다. 바꿀까요?')) return;
        save({id:editing?.id,version:editing?.version,enabled:editing?.enabled ?? true,name,view:select.value});
    };
    form.oninput = () => {
        if (!busy && editing) status('저장 전까지는 기존 QR 설정을 사용해요.');
    };
    $('New').onclick = () => { choose(null); $('Name').focus(); };
    $('Png').onclick = () => {
        if (!editing?.enabled) return;
        const link = document.createElement('a');
        link.href = $('Canvas').toDataURL('image/png');
        link.download = 'KP-' + editing.name.replace(/[^a-zA-Z0-9가-힣 _-]/g,'_') + '-' + editing.id.slice(0,6) + '.png';
        link.click();
    };
    $('Print').onclick = () => {
        if (!editing?.enabled) return;
        const paper = $('Paper');
        paper.classList.add('print-qr');
        try { window.print(); } finally { paper.classList.remove('print-qr'); }
    };
    function reload() {
        run(async () => {
            const {items:rows} = await request({action:'list'});
            return () => { items = rows; choose(items.find(row => row.id === editing?.id) || null); };
        });
    }
    $('Reload').onclick = reload;
    // Load only after master login, when this section is actually opened.
    const active = () => $('Panel').getClientRects().length > 0;
    const sync = () => { if (active() && !items.length && !busy) reload(); };
    const observer = new MutationObserver(sync);
    observer.observe(document.getElementById('section-qr'),{attributes:true,attributeFilter:['class']});
    auth.onAuthStateChanged(user => {
        generation++;
        items = [];
        lock(false);
        choose(null);
        if (user) sync();
    });
    sync();
})();
