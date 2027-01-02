(() => {
    if (window.AndroidApp || !('serviceWorker' in navigator)) return;
    const standalone = matchMedia('(display-mode: standalone)');
    if (standalone.matches || navigator.standalone) return;
    let promptEvent;
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '홈 화면에 추가';
    button.style.cssText = 'display:block;width:auto;margin:12px auto;padding:9px 16px;font-size:13px;font-family:inherit;font-weight:600;background:transparent;color:var(--accent-text,var(--primary,#004bbf));border:1px solid #b9cff2;border-radius:12px;cursor:pointer';
    function mount() {
        const host = document.querySelector('#view-mypage .page-header-zone, #view-my .page-header-zone, #quickLinkCard');
        if (host && !button.isConnected) host.after(button);
    }
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        promptEvent = event;
        mount();
    });
    window.addEventListener('appinstalled', () => {
        promptEvent = null;
        button.remove();
    });
    button.onclick = async () => {
        if (!promptEvent) {
            if (apple) alert('Safari에서 공유 버튼을 누르고 ‘홈 화면에 추가’를 선택해 주세요.');
            return;
        }
        const event = promptEvent;
        promptEvent = null;
        button.remove();
        try { await event.prompt(); await event.userChoice; }
        catch { alert('브라우저 메뉴에서 홈 화면에 추가를 선택해 주세요.'); }
    };
    if (apple) mount();
})();