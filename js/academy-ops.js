(() => {
    const $=key=>document.getElementById('op'+key);
    const desk=document.getElementById('opsDesk');
    const sections=['preview','ann','groups','cards','issues'];
    const names={campus:'캠퍼스',group:'학원 반',grade:'학년',schoolClass:'학교 반'};
    const schools=['초1','초2','초3','초4','초5','초6','중1','중2','중3','고1','고2','고3'];
    const services={mf:'매쓰플랫',u2m:'유투엠'};
    const categories={login:'로그인 실패',mf:'매쓰플랫',u2m:'유투엠',offline:'인터넷 끊김',neis:'나이스'};
    const studentList=new Set();
    let page='preview', model=null, roster=null, revision=0, busy=false;
    const node=(tag,t,cls='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=t;return el};
    const date=t=>new Date(t).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const asTime=t=>new Date(t+32400000).toISOString().slice(0,16);
    const scope=()=>Object.fromEntries([...new FormData($('Post'))].filter(([key,value])=>Object.hasOwn(names,key)&&value));
    const desc=v=>Object.entries(v||{}).map(([k,val])=>names[k]+' '+val).join(' · ')||'전체 학생';
    function status(t,fail=false){$('Status').textContent=t;$('Status').dataset.fail=String(fail)}
    function button(t,fn){let b=node('button',t);b.type='button';b.onclick=fn;return b}
    function line(a,b){
        const row=node('div','','op-row');
        const info=node('div','');info.append(node('strong',a),node('small',b));row.append(info);return row;
    }
    async function api(action,more={}) {
        const token=await getIdToken();
        if(!token)throw Error('다시 로그인해 주세요.');
        const res=await fetch(BACKEND_URL+'/api/academy-ops',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
            signal:AbortSignal.timeout(20000),body:JSON.stringify({action,...more})});
        if(res.status===409)throw Error('대상 인원이 달라졌어요. 다시 확인해 주세요.');
        if(res.status===400)throw Error('대상과 기간, 입력 내용을 확인해 주세요.');
        if(!res.ok)throw Error('운영 정보를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
        return res.json();
    }
    function region(s) {
        const t=model.tags[s.uid]||{};
        const room=String(s.schoolClassNum || s.class || s.className || '').trim();
        return {campus:t.campus||s.campus||s.campusName||'',group:t.group||s.academyClass||s.classLabel||'',
            grade:s.grade||'',schoolClass:/^\d{1,2}반?$/.test(room)?room.replace(/반$/,'')+'반':''};
    }
    function choice(el,values){
        const previous=el.value;
        el.replaceChildren(...values.map(v=>new Option(v||'전체',v)));
        if(values.includes(previous))el.value=previous;
    }
    function showAudience(){
        if(!roster)return;
        const filter=scope();
        const size=roster.filter(s=>!s.disabled&&Object.entries(filter).every(([k,v])=>region(s)[k]===v)).length;
        $('Audience').textContent=desc(filter)+' · 예상 '+size+'명';
    }
    function renderRoster(){
        const q=$('Search').value.trim().toLowerCase();
        const box=$('Roster');box.replaceChildren();
        for(const s of roster||[]){
            const a=region(s);
            const title=[s.name||'이름 없음',s.u2mId||''].join(' · ');
            const info=[a.campus||'캠퍼스 미지정',a.group||'반 미지정',s.schoolName,a.grade,a.schoolClass].filter(Boolean).join(' · ');
            if(q&&!(title+info).toLowerCase().includes(q))continue;
            const label=node('label','','op-pupil'), input=node('input','');
            input.type='checkbox';input.value=s.uid;input.checked=studentList.has(s.uid);
            input.onchange=()=>{if(input.checked)studentList.add(s.uid);else studentList.delete(s.uid);counter()};
            label.append(input,line(title,info));box.appendChild(label);
        }
        if(!box.children.length)box.textContent='해당하는 학생이 없어요.';
        counter();
    }
    function counter(){
        $('Batch').textContent='선택 '+studentList.size+'명에 적용';
        const rows=$('Roster').querySelectorAll('input');
        $('All').checked=rows.length>0&&[...rows].every(c=>c.checked);
    }
    function fillRoster(){
        for(const k of Object.keys(names)){
            const data=[...new Set(roster.map(s=>region(s)[k]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}));
            choice($('Post').elements[k],['',...data]);
            if(k==='campus'||k==='group')$(k==='campus'?'Campuses':'Classes').replaceChildren(...data.map(v=>new Option(v,v)));
        }
        renderRoster();showAudience();
    }
    function render(){
        const {cards,issues,notices}=model;
        $('History').replaceChildren();
        for(const n of notices){
            const state=!n.enabled?'중단':Date.now()<n.start?'예약':Date.now()>=n.end?'종료':'게시 중';
            const row=line(n.title,state+' · '+desc(n.scope)+' · '+date(n.start)+' ~ '+date(n.end));
            const details=node('details','');
            details.append(node('summary','읽음 '+n.seen+' / '+n.total+'명'),node('p',n.body));
            row.append(details);
            if(n.enabled&&Date.now()<n.end)row.append(button('게시 중단',()=>{if(confirm('이 공지의 게시를 중단할까요?'))run(async()=>{await api('stop',{id:n.id});return '게시를 중단했어요.'})}));
            $('History').append(row);
        }
        if(!notices.length)$('History').textContent='게시한 대상 공지가 없어요.';
        $('Services').replaceChildren();
        for(const [service,name] of Object.entries(services)){
            const card=cards[service]||{};
            const form=node('form','','op-service');
            const info=line(name,card.paused?'점검 중 · '+card.reason:'정상 운영'+(card.at?' · '+date(card.at):''));
            const txt=node('input','');
            txt.placeholder='학생에게 보여 줄 점검 안내';txt.maxLength=100;
            txt.setAttribute('aria-label',name+' 점검 문구');
            txt.value=card.reason||'학습 기록을 점검하고 있어요. 잠시 후 다시 확인해 주세요.';
            info.append(button(card.paused?'서비스 재개':'점검 시작',()=>{
                if(!txt.value.trim()&&!card.paused)return status('점검 문구를 입력해 주세요.',true);
                if(!confirm(name+' 카드 '+(card.paused?'점검을 끝낼까요?':'점검을 시작할까요?')))return;
                run(async()=>{await api('card',{service,paused:!card.paused,reason:txt.value.trim()||card.reason});return name+' 설정을 저장했어요.'});
            }));
            form.onsubmit=e=>e.preventDefault();
            form.append(info,txt);
            if(card.paused)form.append(button('안내 문구 저장',()=>run(async()=>{await api('card',{service,paused:true,reason:txt.value.trim()});return '안내를 변경했어요.'})));
            $('Services').append(form);
        }
        const stats=$('Counters');stats.replaceChildren();
        for(const [key,label] of Object.entries(categories)){
            const hits=issues.map(d=>d[key]).filter(Boolean);
            const card=node('div','');
            card.append(node('small',label),node('strong',hits.reduce((a,x)=>a+x.count,0)+'건'),
                node('small',hits.length?'최근 '+date(Math.max(...hits.map(x=>x.at))):'기록 없음'));
            stats.append(card);
        }
        const table=node('table','');
        const head=table.createTHead().insertRow();
        for(const title of ['날짜',...Object.values(categories)])head.append(node('th',title));
        const tbody=table.createTBody();
        for(const d of issues){
            const tr=tbody.insertRow();
            tr.insertCell().textContent=d.day.slice(5).replace('-','.');
            for(const k of Object.keys(categories))tr.insertCell().textContent=d[k]?.count||0;
        }
        $('Days').replaceChildren(table);
    }
    async function run(work){
        if(busy)return;
        const gen=revision;
        busy=true;
        desk.querySelectorAll('form,.op-service,#opHistory').forEach(x=>x.inert=true);
        status('확인 중…');
        try{
            const msg=work?await work():'';
            if(gen!==revision)return;
            const need=page==='ann'||page==='groups';
            const [stats,people]=await Promise.all([api('overview'),need?adminApi('students'):null]);
            if(gen!==revision)return;
            model=stats;
            render();
            if(people){roster=people.students;fillRoster()}
            status(msg||'최근 확인 '+date(stats.now));
        }catch(e){if(gen===revision)status(e.message||'조회에 실패했어요.',true)}
        finally{
            if(gen===revision){
                busy=false;
                desk.querySelectorAll('form,.op-service,#opHistory').forEach(x=>x.inert=false);
                if(!roster&&['ann','groups'].includes(page)&&model)status('새로고침으로 학생 명단을 확인해 주세요.',true);
            }
        }
    }
    function move(section){
        if(busy)return;
        page=section;
        sections.forEach(k=>document.getElementById('op-'+k).hidden=k!==section);
        document.getElementById('opsTabs').querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.pane===section)));
        $('Refresh').hidden=section==='preview';
        if(section==='preview'){status('예시 데이터');preview();return}
        run();
    }
    desk.querySelectorAll('[data-pane],[data-jump]').forEach(b=>b.onclick=()=>move(b.dataset.pane||b.dataset.jump));
    $('Refresh').onclick=()=>run();
    $('Scope').onchange=showAudience;
    $('Search').oninput=renderRoster;
    $('All').onchange=()=>{$('Roster').querySelectorAll('input').forEach(c=>{if($('All').checked)studentList.add(c.value);else studentList.delete(c.value)});renderRoster()};
    $('Reset').onclick=()=>{studentList.clear();renderRoster()};
    function assign(remove){
        if(!studentList.size||studentList.size>250)return status('한 번에 1~250명을 선택해 주세요.',true);
        const values=remove?{campus:'',group:''}:Object.fromEntries([...new FormData($('Assign'))].map(([k,v])=>[k,v.trim()]).filter(([,v])=>v));
        if(!Object.keys(values).length)return status('저장할 캠퍼스나 학원 반을 입력해 주세요.',true);
        if(!confirm(studentList.size+'명 · '+(remove?'배정을 해제할까요?':desc(values)+' 적용할까요?')))return;
        run(async()=>{await api('assign',{assignments:[...studentList].map(uid=>({uid,...values}))});studentList.clear();$('Assign').reset();return '학생 배정을 저장했어요.'});
    }
    $('Assign').onsubmit=e=>{e.preventDefault();assign(false)};
    $('Clear').onclick=()=>assign(true);
    function resetTime(){
        const f=$('Post').elements, now=Date.now();
        f.start.value=asTime(now);f.end.value=asTime(now+7*86400000);
    }
    $('Post').onsubmit=e=>{
        e.preventDefault();
        const post=Object.fromEntries(new FormData(e.target)),target=scope();
        const start=Date.parse(post.start+':00+09:00'),end=Date.parse(post.end+':00+09:00');
        if(!post.title.trim()||!post.body.trim()||!(end>start&&end>Date.now()))return status('제목과 내용, 시작·종료 시간을 확인해 주세요.',true);
        run(async()=>{
            const {total}=await api('count',{scope:target});
            if(!total)return '대상 학생이 없어요. 배정을 확인해 주세요.';
            if(!confirm(desc(target)+' · '+total+'명에게 「'+post.title+'」 공지를 게시할까요?'))return '게시를 취소했어요.';
            await api('publish',{scope:target,total,title:post.title,body:post.body,start,end});
            $('Post').reset();resetTime();
            return total+'명에게 공지를 등록했어요.';
        });
    };
    let sample;
    async function preview(){
        size();const grade=$('Grade').value,m=$('Mf').value,u=$('U2').value,theme=$('Theme').value;
        try{
            if(!sample)sample=fetch('index.html',{cache:'no-store',credentials:'omit'}).then(r=>{
                if(!r.ok)throw Error('index');
                return r.text();
            });
            const tpl=document.createElement('template');
            tpl.innerHTML=await sample;
            // Inert student markup and styles only. No student scripts, Firebase or bridge.
            if(page!=='preview'||grade!==$('Grade').value||theme!==$('Theme').value||m!==$('Mf').value||u!==$('U2').value)return;
            const root=tpl.content;
            const home=root.getElementById('view-home');
            const nav=root.querySelector('.bottom-nav-bar');
            const el=id=>root.getElementById(id);
            const put=(id,t)=>{if(el(id))el(id).textContent=t};
            home.classList.add('mf-layout-on');
            home.removeAttribute('style');
            home.removeAttribute('hidden');
            home.querySelectorAll('[data-sk],[data-sk-pending]').forEach(el=>{el.removeAttribute('data-sk');el.removeAttribute('data-sk-pending')});
            put('timeText','16:25:09');put('dateText','12월 16일 수요일');put('weatherStatus','맑음');put('weatherTemp','3°C');
            put('weatherDetails','강수확률 10% · 풍향 북');put('ddayText',grade.startsWith('초')?'겨울방학 D-12':grade+' · 기말고사 D-7');
            const counts=m==='zero'?[71,9,0,0]:[71,98,84,128];
            const mf=el('mfBody'),report=el('u2mReportBody');
            el('u2mReportCard').hidden=false;
            const textBox=(box,txt)=>{const x=node('div',txt,'study-hold');box.replaceChildren(x)};
            function stamp(id,state){
                const el=root.getElementById(id);
                const fail=['fail','cache'].includes(state);
                el.textContent=fail?'조회 실패':state==='pause'?'점검 중':'6분 전';
                const bar=el.parentElement;
                bar.querySelector('.study-retry').hidden=!fail;
                bar.querySelector('.mf-refresh').hidden=fail||state==='pause';
            }
            stamp('mfUpdated',m);stamp('reportUpdated',u);
            if(m==='fail'||m==='pause')textBox(mf,m==='pause'?'매쓰플랫 점검 중 · 잠시 후 다시 확인해 주세요.':'학습 기록을 불러오지 못했어요. 저장된 기록이 없어요.');
            else {
                const box=node('div','','mf-summary');
                const stats=node('div','','mf-stats');
                const num=node('strong',String(counts[3]));num.append(node('small','문제'));
                const rate=node('span','정답률 ');rate.append(node('b',counts[3]?'86%':'—'));
                stats.append(node('span','이번 주 푼 문제'),num,rate);
                const graph=node('div','','mf-chart');
                counts.forEach((n,i)=>{
                    const hit=node('button','','mf-hit');
                    hit.dataset.i=i;
                    hit.style.setProperty('--height',80*n/Math.max(...counts)+'%');
                    const bar=node('span','','mf-column');
                    bar.append(node('b',String(n)));
                    hit.append(bar,node('span',['11월 4주','12월 1주','12월 2주','이번 주'][i],'mf-label'));
                    graph.append(hit);
                });
                const foot=node('div','','mf-foot');
                foot.append(node('span',counts[3]?'정답 110 · 오답 18':'정답 0 · 오답 0'),node('span','2026.12.14~12.20'));
                box.append(stats,graph,foot);mf.replaceChildren(box);
                if(m==='cache')put('mfUpdated','조회 실패 · 마지막 기록 12/15 15:20');
            }
            if(u!=='ok')textBox(report,{empty:'현재 표시할 보고서가 없어요.',fail:'학습 정보를 불러오지 못했어요.',pause:'유투엠 점검 중 · 복구 후 자동으로 표시됩니다.'}[u]);
            else{
                const item=node('article','','u2m-report-item');
                const values=node('div','','u2m-report-values');
                for(const [label,n] of [['성취도',84.21],['완성도',45]]){
                    const row=node('div','','u2m-report-value'), meter=node('meter','');
                    meter.max=100;meter.value=n;
                    row.append(node('span',label),node('strong',n+'%'),meter);values.append(row);
                }
                item.append(node('div',grade+' · '+(grade.startsWith('고')?'공통수학':'수학')+' 기본 과정','u2m-report-title'),node('div','2026.12.14 ~ 12.20','u2m-report-period'),values);
                report.replaceChildren(item);
            }
            const styles=[...root.querySelectorAll('style,link[rel="stylesheet"]')].filter(n=>n.tagName==='STYLE'||!n.href||new URL(n.getAttribute("href"),document.baseURI).origin===new URL(document.baseURI).origin).map(n=>n.outerHTML).join('');
            const copy=document.createElement('div');
            copy.append(home);
            if(nav)copy.append(nav);
            copy.querySelectorAll('script,iframe,object,embed,form,link,style').forEach(x=>x.remove());
            copy.querySelectorAll('*').forEach(el=>{
                for(const a of [...el.attributes])if(a.name.startsWith('on')||['href','srcset','srcdoc'].includes(a.name))el.removeAttribute(a.name);
                if(el.tagName==='IMG'&&el.getAttribute('src')?.startsWith('https://'))el.replaceWith(node('span','M'));
            });
            $('Frame').srcdoc='<!doctype html><html lang="ko" data-theme="'+theme+'"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' https:; img-src https: data:; font-src https: data:; connect-src \'none\'">'+styles+'<style>html,body{display:block!important;opacity:1!important;visibility:visible!important}#view-home{display:block!important;opacity:1!important;visibility:visible!important}#view-home .main-grid{margin:auto}body{overflow:hidden}#timeText{font-size:46px}#mfCard{display:flex}#mfBody>.mf-summary{display:flex;flex-direction:column}*{animation:none!important;pointer-events:none} </style></head><body>'+copy.innerHTML+'</body></html>';
            $('PreviewStatus').textContent=grade+' · 학생 홈 예시';
        }catch{sample=null;$('PreviewStatus').textContent='홈 양식을 불러오지 못했어요. 다시 시도해 주세요.'}
    }
    function size(){
        const width=$('Tablet').clientWidth;
        if(width){$('Frame').style.transform='scale('+width/1080+')';$('Tablet').style.height=Math.ceil(width*760/1080)+'px'}
    }
    new ResizeObserver(size).observe($('Tablet'));
    choice($('Grade'),schools);
    $('PreviewReset').onclick=()=>{$('Grade').value='중2';$('Theme').value='light';$('Mf').value='ok';$('U2').value='ok';preview()};
    $('Grade').value='중2';
    document.getElementById('op-preview').querySelectorAll('select').forEach(el=>el.onchange=preview);
    resetTime();
    const area=document.getElementById('section-ops');
    function openPage(){if(area.getClientRects().length)move(page)}
    const monitor=new MutationObserver(openPage);
    monitor.observe(area,{attributes:true,attributeFilter:['class']});
    monitor.observe(document.getElementById('admin-view')||area,{attributes:true,attributeFilter:['style']});
    auth.onAuthStateChanged(user=>{
        revision++;busy=false;model=roster=null;studentList.clear();$('Search').value='';
        for (const option of $('Scope').querySelectorAll('select')) option.replaceChildren();
        $('Campuses').replaceChildren();$('Classes').replaceChildren();
        for(const k of ['History','Roster','Counters','Services','Days'])$(k).replaceChildren();
        $('Post').reset();$('Assign').reset();resetTime();status('');
        desk.querySelectorAll('form,.op-service,#opHistory').forEach(x=>x.inert=false);if(user)openPage();
    });
    openPage();
})();
