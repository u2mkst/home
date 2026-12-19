"""Refresh the confirmed CSAT dates from the Ministry of Education press board."""
import datetime as dt
import html.parser
import json
import pathlib
import re
import urllib.parse
import urllib.request

BASE = "https://www.moe.go.kr/boardCnts/"
OUTPUT = pathlib.Path("data/csat-schedule.json")
TITLE = re.compile(
    r"(?P<year>20\d{2})학년도\s*(?:대학수학능력시험|수능)(?:은|이|는)?\s*"
    r"(?P<dateyear>20\d{2})\s*(?:년|\.)\s*(?P<month>\d{1,2})\s*(?:월|\.)\s*"
    r"(?P<day>\d{1,2})\s*(?:일|\.)?\s*(?:\([가-힣]+\))?\s*(?:에\s*)?(?:시행|실시)"
)

class PressLinks(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.current = None
        self.links = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            match = re.search(r"goView\(\s*'294'\s*,\s*'(\d+)'", dict(attrs).get("onclick", ""))
            self.current = [match.group(1), []] if match else None

    def handle_data(self, value):
        if self.current:
            self.current[1].append(value)

    def handle_endtag(self, tag):
        if tag == "a" and self.current:
            self.links.append((self.current[0], " ".join("".join(self.current[1]).split())))
            self.current = None

def extract(html, academic_year):
    parser = PressLinks()
    parser.feed(html)
    for board_seq, title in parser.links:
        match = TITLE.search(title)
        if not match or int(match["year"]) != academic_year:
            continue
        year, month, day = map(int, (match["dateyear"], match["month"], match["day"]))
        if year != academic_year - 1 or month not in (11, 12):
            continue
        date = dt.date(year, month, day)
        return {"academicYear": academic_year, "date": date.isoformat(),
                "source": BASE + f"viewRenew.do?boardID=294&boardSeq={board_seq}&m=020402&s=moe"}
    return None

def fetch_release(academic_year):
    query = urllib.parse.urlencode({
        "boardID": "294", "m": "020402", "s": "moe", "searchType": "S",
        "searchStr": f"{academic_year}학년도 대학수학능력시험"
    })
    url = BASE + "listRenew.do?" + query
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 KST-CSAT-Schedule/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return extract(response.read().decode("utf-8"), academic_year)

def main():
    now = dt.datetime.now(dt.timezone(dt.timedelta(hours=9))).date()
    exams = {item["academicYear"]: item for item in json.loads(OUTPUT.read_text(encoding="utf-8"))["exams"]}
    verified = 0
    for year in range(now.year + 1, now.year + 4):
        try:
            exam = fetch_release(year)
        except (OSError, ValueError) as error:
            print(f"{year}: official lookup failed: {error}")
            continue
        if exam:
            exams[year] = exam
            verified += 1
            print(f"{year}: {exam['date']} ({exam['source']})")
        else:
            print(f"{year}: confirmed date not found")
    if not verified:
        raise SystemExit("No confirmed official CSAT announcements found; previous data retained.")
    data = {"exams": [exams[year] for year in sorted(exams) if dt.date.fromisoformat(exams[year]["date"]) >= now]}
    if not data["exams"]:
        raise SystemExit("No future confirmed dates; previous data retained.")
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

if __name__ == "__main__":
    main()
