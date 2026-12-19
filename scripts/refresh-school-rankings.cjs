const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const file = path.resolve(__dirname, '../data/middle-school-math-a.json');
const schoollab = 'https://hakgyolab.com/schools?region=kr-41-41110-suwon&list_entry=default';
const allinfo = 'https://allinfo.today/education/middle-achievements?subject=%EC%88%98%ED%95%99&metric=a';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function checkRows(rows, count) {
    if (!Number.isInteger(count) || count < 10 || rows.length < 10 || rows.length > count ||
        rows.some(([name, rate], i) => !name || !Number.isFinite(rate) || rate < 0 || rate > 100 ||
            (i > 0 && rate > rows[i-1][1]))) throw new Error('Invalid ranking data');
    const cutoff = rows[9][1];
    return rows.filter((row, i) => i < 10 || row[1] === cutoff);
}
async function options(page, label) {
    return page.getByLabel(label, { exact: true }).locator('option').evaluateAll(items =>
        items.filter(item => !item.disabled).map(item => ({ value: item.value, label: item.textContent.trim() })));
}
async function open(page, url) {
    const result = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!result || !result.ok()) throw new Error('Source unavailable: ' + url);
}
async function collectNational(page) {
    await open(page, allinfo);
    const select = page.locator('select:has(option[value*="/"])');
    try { await select.waitFor({timeout: 20000}); }
    catch (error) { throw new Error('National filter unavailable: ' + await page.title() + ' / ' + (await page.locator('body').innerText()).slice(0,160)); }
    const periods = (await select.locator('option').evaluateAll(items =>
        items.filter(item => !item.disabled).map(item => ({value:item.value,label:item.textContent.trim()})))).map(option => {
        const match = /^(\d{4})\/(\d)\/(\d)$/.exec(option.value);
        return match && { value: option.value, year: +match[1], grade: +match[2], semester: +match[3] };
    }).filter(Boolean).sort((a,b) => b.year-a.year || b.semester-a.semester);
    if (!periods.length) throw new Error('No national periods');
    const output = {};
    for (const term of periods) {
        if (output[term.grade]) continue;
        await select.selectOption(term.value);
        await page.waitForFunction(({year,grade,semester}) => {
            const text = document.body.innerText;
            return text.includes(year+'년 · '+grade+'학년 · '+semester+'학기') &&
                document.querySelectorAll('.achievement-result-link').length >= 10;
        }, term);
        const data = await page.evaluate(() => {
            const count = document.body.innerText.match(/비교 대상 학교\s*([\d,]+)\s*개교/);
            const cards = [...document.querySelectorAll('.achievement-result-link')];
            return {
                count: count ? Number(count[1].replace(/,/g,'')) : NaN,
                rows: cards.map(card => [card.querySelector('h3')?.innerText.trim(),
                    Number(card.querySelector('strong')?.innerText.replace('%',''))]),
                provinces: [...document.querySelectorAll('select')][1]?.options.length - 1
            };
        });
        if (!data.provinces) throw new Error('National coverage unavailable');
        output[term.grade] = { year:term.year, semester:term.semester, source:'allinfo',
            count:data.count, coverage:data.provinces+'개 시·도 수집분', schools:checkRows(data.rows,data.count) };
    }
    return output;
}
async function selectLabel(page, label, value) {
    await page.getByLabel(label, { exact:true }).selectOption({ label: String(value) });
}
async function readRegionalRows(page, grade, year, semester) {
    const condition = new RegExp(year+'학년도.*수학.*'+grade+'학년.*'+semester+'학기.*A 비율');
    await page.waitForFunction(pattern => {
        const body = document.body.innerText;
        const first = document.querySelector('table tbody tr');
        return new RegExp(pattern).test(body) && first && /수원시 (?:공동)?\d+위/.test(first.innerText);
    }, condition.source);
    return page.evaluate(() => [...document.querySelectorAll('table tbody tr')].map(row => {
        const links = [...row.querySelectorAll('a')];
        const match = row.innerText.replace(/\s+/g,' ').match(/수원시 (?:공동)?(\d+)위.*?(\d+)교 상세 보기/);
        const detail = links.find(link => link.textContent.trim()==='상세 보기');
        return match && detail && { rank:+match[1], count:+match[2], name:links[0].textContent.trim(), url:detail.href };
    }).filter(Boolean));
}
async function collectRegional(page, detailPage) {
    await open(page, schoollab);
    await page.getByRole('button',{ name:'조건 변경' }).click();
    await selectLabel(page,'지도 과목','수학');
    const years = (await options(page,'지도 공시연도')).map(o=>Number(o.label)).filter(Number.isFinite);
    const latestYear = Math.max(...years);
    await selectLabel(page,'지도 공시연도',latestYear);
    const rounds = (await options(page,'지도 공시회차')).map(o=>Number(o.label)).filter(Number.isFinite);
    const round = Math.max(...rounds);
    if (!Number.isFinite(round)) throw new Error('No SchoolLab disclosure');
    await selectLabel(page,'지도 공시회차',round);
    const year = Math.floor(round/10) - (round%10===1 ? 1 : 0);
    const semester = round%10===1 ? 2 : 1;
    await selectLabel(page,'지도 지표','A 비율');
    const grades = (await options(page,'지도 학년')).map(o=>Number(o.label)).filter(g=>g>=1&&g<=3);
    if (!grades.length) throw new Error('No SchoolLab grade');
    const output = {};
    for (const grade of grades) {
        await selectLabel(page,'지도 학년',grade);
        await selectLabel(page,'지도 학기',semester);
        await selectLabel(page,'표시 시군구','수원시 전체');
        const city = await readRegionalRows(page,grade,year,semester);
        await selectLabel(page,'표시 시군구','영통구');
        const district = await readRegionalRows(page,grade,year,semester);
        if (district.length < 10 || city.length < 10) throw new Error('Regional results incomplete');
        const pickedCity = city.filter(row=>row.rank<=10);
        const topDistrict = district.slice(0,10);
        const boundary = topDistrict.at(-1).rank;
        const pickedDistrict = district.filter(row=>row.rank<=boundary);
        const values = new Map();
        for (const row of [...pickedCity,...pickedDistrict]) {
            if (values.has(row.name)) continue;
            if (new URL(row.url).origin !== new URL(schoollab).origin) throw new Error('Invalid detail URL');
            await open(detailPage,row.url);
            const meter = detailPage.getByRole('meter',{name:'A 비율',exact:true});
            await meter.waitFor({state:'visible'});
            const title = await detailPage.locator('body').innerText();
            if (!title.includes(row.name) || !title.includes(year+'학년도') ||
                !title.includes(grade+'학년 '+semester+'학기')) throw new Error('School period mismatch');
            const rate = await meter.evaluate(element => {
                const text = element.getAttribute('aria-valuetext') || element.getAttribute('aria-valuenow') ||
                    element.getAttribute('value') || element.innerText;
                return Number(String(text).replace('%','').trim());
            });
            if (!Number.isFinite(rate)) throw new Error('Invalid school A ratio');
            values.set(row.name,rate);
            await sleep(350);
        }
        const makeRegion = (list,count) => ({year,semester,source:'schoollab',count,
            coverage:round%10===3 ? '9월 공시(미확정)' : '4월 공시',
            schools:checkRows(list.map(row=>[row.name,values.get(row.name)]),count)});
        output[grade] = {suwon:makeRegion(pickedCity,city[0].count),
            yeongtong:makeRegion(pickedDistrict,district.length)};
    }
    return output;
}
function merge(data, grade, key, entry) {
    const previous = data.grades[grade]?.regions[key];
    if (previous && (entry.year*2+entry.semester) <
        ((previous.year ?? data.grades[grade].year)*2+(previous.semester ?? data.grades[grade].semester))) return;
    const term = data.grades[grade] ||= {year:entry.year,semester:entry.semester,regions:{}};
    term.regions[key] = entry;
    if (entry.year*2+entry.semester > term.year*2+term.semester) {
        term.year=entry.year; term.semester=entry.semester;
    }
}
async function main() {
    const data = JSON.parse(fs.readFileSync(file,'utf8'));
    const browser = await chromium.launch();
    const results = [];
    try {
        const nationalPage = await browser.newPage();
        const regionalPage = await browser.newPage();
        const detailPage = await browser.newPage();
        try {
            const national = await collectNational(nationalPage);
            for (const [grade,entry] of Object.entries(national)) merge(data,grade,'national',entry);
            results.push('national');
        } catch (error) { console.error('AllInfo:',error.message); }
        try {
            const regional = await collectRegional(regionalPage,detailPage);
            for (const [grade,regions] of Object.entries(regional))
                for (const [key,entry] of Object.entries(regions)) merge(data,grade,key,entry);
            results.push('schoollab');
        } catch (error) { console.error('SchoolLab:',error.message); }
    } finally { await browser.close(); }
    if (!results.length) throw new Error('Both sources unavailable; previous data retained');
    if (results.length !== 2) process.exitCode = 2;
    if (!process.env.DRY_RUN) fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
    console.log('Updated sources:',results.join(', '));
}
main().catch(error => {console.error(error);process.exitCode=1;});
