import datetime
import html
import json
import math
import os
import re
import sys
import time
from email.utils import format_datetime
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import feedparser
import requests
from google import genai
from google.genai import types

DAGEN = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag", "Zondag"]
MAANDEN = [
    "januari", "februari", "maart", "april", "mei", "juni",
    "juli", "augustus", "september", "oktober", "november", "december",
]
COMPASS_16 = [
    "N", "NNO", "NO", "ONO", "O", "OZO", "ZO", "ZZO",
    "Z", "ZZW", "ZW", "WZW", "W", "WNW", "NW", "NNW",
]
PAGES_BASE_URL = "https://joshuavangils.github.io/NewsBulletin"

FACT_TOPICS = [
    (
        "WO I",
        "de Eerste Wereldoorlog (1914-1918), zoals technologie, tactiek, loopgraven, spionage of minder bekende historische gebeurtenissen",
    ),
    (
        "WO II",
        "de Tweede Wereldoorlog (1939-1945), zoals militaire techniek, operaties, cryptografie, verzet of minder bekende historische feiten",
    ),
    (
        "Dieren",
        "het dierenrijk (biologie, gedrag, ecologie of opmerkelijke aanpassingen van zeedieren, vogels of landdieren)",
    ),
    (
        "Topografie",
        "topografie en geografie (bijzondere landsgrenzen, zeeën, bergketens, eilanden, steden of rivieren)",
    ),
]

REQUIRED_KEYS = {
    "kernzin",
    "widget_wind",
    "kite_status",
    "kite_maat",
    "morgen_kort",
    "morgen_kite_status",
    "morgen_kite_maat",
    "ai_items",
    "politiek_items",
    "weer_duiding",
    "kite_advies",
    "feitje_categorie",
    "feitje_tekst",
    "feitje_kort",
}


def get_dates():
    tz = ZoneInfo("Europe/Amsterdam")
    now = datetime.datetime.now(tz)
    tomorrow = now + datetime.timedelta(days=1)
    dag = DAGEN[now.weekday()]
    maand = MAANDEN[now.month - 1]
    return {
        "date_key": now.strftime("%Y-%m-%d"),
        "tomorrow_key": tomorrow.strftime("%Y-%m-%d"),
        "datum_titel": f"{dag} {now.day} {maand} {now.year}",
        "now_iso": now.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
    }


def get_fact_topic_for_date(date_key):
    y, m, d = map(int, date_key.split("-"))
    day_num = datetime.date(y, m, d).toordinal()
    return FACT_TOPICS[day_num % len(FACT_TOPICS)]


def deg_to_compass(deg):
    norm = deg % 360
    return COMPASS_16[round(norm / 22.5) % 16]


def is_offshore_noordwijk(deg):
    norm = deg % 360
    return 55 <= norm <= 165


def circular_mean_deg(degrees):
    if not degrees:
        return 0
    sin_sum = sum(math.sin(math.radians(d)) for d in degrees)
    cos_sum = sum(math.cos(math.radians(d)) for d in degrees)
    mean_deg = math.degrees(math.atan2(sin_sum / len(degrees), cos_sum / len(degrees)))
    return round(mean_deg % 360)


def safe_http_url(url):
    try:
        parsed = urlparse((url or "").strip())
        if parsed.scheme in ("http", "https") and parsed.netloc:
            return parsed.geturl()
    except Exception:
        pass
    return None


def extract_daytime_window(date_key, w_hourly, m_hourly):
    marine_idx = {t: i for i, t in enumerate(m_hourly["time"])}
    window = {
        "uren": [],
        "wind_kn": [],
        "vlagen_kn": [],
        "richting_deg": [],
        "lucht_c": [],
        "golf_m": [],
        "periode_s": [],
        "water_c": [],
    }
    for i, t in enumerate(w_hourly["time"]):
        if not t.startswith(date_key):
            continue
        hour = int(t[11:13])
        if hour < 9 or hour > 17:
            continue
        mi = marine_idx.get(t, i)
        window["uren"].append(t)
        window["wind_kn"].append(w_hourly["wind_speed_10m"][i] or 0)
        window["vlagen_kn"].append(w_hourly["wind_gusts_10m"][i] or 0)
        window["richting_deg"].append(w_hourly["wind_direction_10m"][i] or 0)
        window["lucht_c"].append(w_hourly["temperature_2m"][i] or 0)
        window["golf_m"].append(m_hourly["wave_height"][mi] or 0)
        window["periode_s"].append(m_hourly["wave_period"][mi] or 0)
        window["water_c"].append(m_hourly["sea_surface_temperature"][mi] or 0)
    return window


def summarize_tides(date_key, times, levels):
    if not levels:
        return "Getijgegevens niet beschikbaar"
    pts = [
        (t[11:16], levels[i])
        for i, t in enumerate(times)
        if t.startswith(date_key) and levels[i] is not None
    ]
    if len(pts) < 3:
        return "Getijgegevens beperkt"
    highs, lows = [], []
    for i in range(1, len(pts) - 1):
        prev_v, curr_v, next_v = pts[i - 1][1], pts[i][1], pts[i + 1][1]
        label = pts[i][0]
        if curr_v >= prev_v and curr_v > next_v:
            highs.append(f"{label} ({curr_v:+.1f}m)")
        elif curr_v <= prev_v and curr_v < next_v:
            lows.append(f"{label} ({curr_v:+.1f}m)")
    parts = []
    if highs:
        parts.append(f"HW: {', '.join(highs[:2])}")
    if lows:
        parts.append(f"LW: {', '.join(lows[:2])}")
    return " · ".join(parts) or "Vlak verloop rond NAP"


def fetch_noordwijk_weather(date_key, tomorrow_key):
    weather_url = (
        "https://api.open-meteo.com/v1/forecast?"
        "latitude=52.24&longitude=4.43&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
        "&wind_speed_unit=kn&timezone=Europe%2FAmsterdam&forecast_days=2"
    )
    marine_url = (
        "https://marine-api.open-meteo.com/v1/marine?"
        "latitude=52.24&longitude=4.42&hourly=wave_height,wave_period,sea_surface_temperature,sea_level_height_msl"
        "&timezone=Europe%2FAmsterdam&forecast_days=2"
    )
    w_resp = requests.get(weather_url, timeout=15)
    w_resp.raise_for_status()
    m_resp = requests.get(marine_url, timeout=15)
    m_resp.raise_for_status()

    w_hourly = w_resp.json()["hourly"]
    m_hourly = m_resp.json()["hourly"]

    vandaag = extract_daytime_window(date_key, w_hourly, m_hourly)
    morgen = extract_daytime_window(tomorrow_key, w_hourly, m_hourly)

    vw = vandaag["wind_kn"] or [0]
    vg = vandaag["vlagen_kn"] or [0]
    vgolf = vandaag["golf_m"] or [0]
    vper = vandaag["periode_s"] or [0]
    vlucht = vandaag["lucht_c"] or [0]
    vwater = vandaag["water_c"] or [0]

    mw = morgen["wind_kn"] or [0]
    mgolf = morgen["golf_m"] or [0]
    mper = morgen["periode_s"] or [0]
    mlucht = morgen["lucht_c"] or [0]
    mwater = morgen["water_c"] or [0]

    dom_deg = circular_mean_deg(vandaag["richting_deg"])
    dom_compass = deg_to_compass(dom_deg)
    morgen_deg = circular_mean_deg(morgen["richting_deg"])
    morgen_compass = deg_to_compass(morgen_deg)

    return {
        "vandaag": vandaag,
        "morgen": morgen,
        "wind_min": round(min(vw)),
        "wind_max": round(max(vw)),
        "gust_max": round(max(vg)),
        "dominant_deg": dom_deg,
        "dominant_compass": dom_compass,
        "is_offshore": is_offshore_noordwijk(dom_deg),
        "golf_min": round(min(vgolf), 1),
        "golf_max": round(max(vgolf), 1),
        "periode_avg": round(sum(vper) / len(vper), 1),
        "lucht_min": round(min(vlucht)),
        "lucht_max": round(max(vlucht)),
        "water_avg": round(sum(vwater) / len(vwater)),
        "getij": summarize_tides(date_key, m_hourly["time"], m_hourly.get("sea_level_height_msl")),
        "morgen_wind_min": round(min(mw)),
        "morgen_wind_max": round(max(mw)),
        "morgen_deg": morgen_deg,
        "morgen_compass": morgen_compass,
        "morgen_golf_max": round(max(mgolf), 1),
        "morgen_periode_avg": round(sum(mper) / len(mper), 1),
        "morgen_lucht_max": round(max(mlucht)),
        "morgen_water_avg": round(sum(mwater) / len(mwater)),
    }


def fetch_rss_headlines(feeds, limit=6):
    lines = []
    valid_urls = set()
    headers = {"User-Agent": "Ochtendbulletin/1.0"}
    for url, source in feeds:
        try:
            resp = requests.get(url, timeout=15, headers=headers)
            resp.raise_for_status()
            feed = feedparser.parse(resp.content)
            for entry in feed.entries[:limit]:
                title = (entry.get("title") or "").strip()
                link = safe_http_url(entry.get("link"))
                raw_summary = entry.get("summary") or entry.get("description") or ""
                clean_summary = re.sub(r"<[^>]+>", " ", raw_summary)
                clean_summary = re.sub(r"\s+", " ", clean_summary).strip()[:220]
                if title:
                    if link:
                        valid_urls.add(link)
                    url_part = f" (URL: {link})" if link else ""
                    lines.append(f"- [{source}] {title}: {clean_summary}{url_part}")
        except Exception as exc:
            print(f"Waarschuwing: RSS-feed mislukt ({url}): {exc}")
    return ("\n".join(lines[:14]) or "- Geen recente RSS-items opgehaald."), valid_urls


def render_wind_chart_svg(weather):
    uren = weather["vandaag"]["uren"]
    wind = weather["vandaag"]["wind_kn"]
    vlagen = weather["vandaag"]["vlagen_kn"]
    if not uren:
        return ""

    width, height = 640, 156
    pad_l, pad_r, pad_t, pad_b = 34, 16, 18, 28
    plot_w = width - pad_l - pad_r
    plot_h = height - pad_t - pad_b
    y_max = math.ceil(max(28, *wind, *vlagen) / 5) * 5

    def x_at(idx):
        return pad_l + plot_w / 2 if len(uren) == 1 else pad_l + (idx / (len(uren) - 1)) * plot_w

    def y_at(val):
        return pad_t + plot_h - (val / y_max) * plot_h

    wind_pts = " ".join(f"{x_at(i):.1f},{y_at(v):.1f}" for i, v in enumerate(wind))
    gust_pts = " ".join(f"{x_at(i):.1f},{y_at(v):.1f}" for i, v in enumerate(vlagen))
    area_pts = f"{x_at(0):.1f},{pad_t + plot_h:.1f} {wind_pts} {x_at(len(uren) - 1):.1f},{pad_t + plot_h:.1f}"

    grid = []
    for kn, label in [(14, "12m"), (18, "10m"), (24, "8m")]:
        if kn <= y_max:
            y = y_at(kn)
            grid.append(
                f'<line x1="{pad_l}" y1="{y:.1f}" x2="{width - pad_r}" y2="{y:.1f}" '
                f'stroke="#94a3b8" stroke-opacity="0.35" stroke-dasharray="3 3" />'
                f'<text x="{pad_l - 5}" y="{y + 3:.1f}" text-anchor="end" font-size="9.5" fill="#64748b">{kn}</text>'
                f'<text x="{width - pad_r}" y="{y - 3:.1f}" text-anchor="end" font-size="8.5" fill="#64748b">{label}</text>'
            )

    hours = "".join(
        f'<text x="{x_at(i):.1f}" y="{height - 8}" text-anchor="middle" font-size="10" fill="#64748b">{u[11:13]}u</text>'
        for i, u in enumerate(uren)
    )
    dots = "".join(
        f'<circle cx="{x_at(i):.1f}" cy="{y_at(v):.1f}" r="2.8" fill="#0369a1" />'
        for i, v in enumerate(wind)
    )
    offshore_note = " (aflandig)" if weather["is_offshore"] else ""

    return f"""<svg viewBox="0 0 {width} {height}" role="img" aria-label="Windverwachting Noordwijk 09:00 tot 17:00">
  <text x="{pad_l}" y="11" font-size="10" font-weight="600" fill="#64748b">Wind &amp; vlagen vandaag (kn) · {html.escape(weather["dominant_compass"])}{offshore_note}</text>
  <text x="{width - pad_r}" y="11" text-anchor="end" font-size="9.5" fill="#64748b"><tspan fill="#0369a1">━</tspan> Wind  <tspan fill="#d97706">┅</tspan> Vlagen</text>
  <line x1="{pad_l}" y1="{pad_t + plot_h}" x2="{width - pad_r}" y2="{pad_t + plot_h}" stroke="#94a3b8" stroke-opacity="0.4" />
  {"".join(grid)}
  <polygon points="{area_pts}" fill="#0ea5e9" fill-opacity="0.14" />
  <polyline points="{gust_pts}" fill="none" stroke="#d97706" stroke-width="1.8" stroke-dasharray="4 3" />
  <polyline points="{wind_pts}" fill="none" stroke="#0369a1" stroke-width="2.4" stroke-linejoin="round" />
  {dots}
  {hours}
</svg>"""


def load_existing_history():
    local_path = "public/history.json"
    if os.path.exists(local_path):
        try:
            with open(local_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, list):
                    return data
        except Exception:
            pass
    try:
        resp = requests.get(f"{PAGES_BASE_URL}/history.json", timeout=5)
        if resp.ok:
            data = resp.json()
            if isinstance(data, list):
                return data
    except Exception:
        pass
    return []


def generate_structured_content(datum_titel, weather, ai_news, nl_news, recent_facts, fact_topic):
    client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
    category, topic_desc = fact_topic

    recent_block = ""
    if recent_facts:
        recent_block = "\n    [EERDERE WEETJES — HERHAAL DEZE ONDERWERPEN NIET]\n    " + "\n    ".join(
            f"- {fact}" for fact in recent_facts
        )

    prompt = f"""
    Je bent de hoofdredacteur van het Ochtendbulletin voor een kitesurfer en software/AI-teamleider in Noordwijk.
    Datum: {datum_titel}.
    Schrijf in strakke, feitelijke, informatieve stijl (Read-modus, zonder opvulwoorden of clichés).
    Houd er rekening mee dat de lezer kitesurft met o.a. 8m/10m Orbit en 12m Reach kites en een 5/3 wetsuit (bij ~80 kg).
    Let op veiligheid in Noordwijk: oostenwind / aflandige wind (O, NO, OZO, ZO) is gevaarlijk en normaal gesproken "no".

    [AI NIEUWS]
    {ai_news}

    [NEDERLANDSE POLITIEK]
    {nl_news}

    [WEER & ZEE NOORDWIJK]
    Vandaag (09:00-17:00):
    - Wind: {weather["wind_min"]}-{weather["wind_max"]} kn (vlagen tot {weather["gust_max"]} kn), richting {weather["dominant_compass"]} ({weather["dominant_deg"]}°, {"AFLANDIG" if weather["is_offshore"] else "aanlandig/sideshore"})
    - Golven: {weather["golf_min"]}-{weather["golf_max"]} m, periode ~{weather["periode_avg"]} s
    - Getij: {weather["getij"]}
    - Temperatuur: lucht {weather["lucht_min"]}-{weather["lucht_max"]}°C, zeewater {weather["water_avg"]}°C
    - Uurlijkse wind (kn): {json.dumps(weather["vandaag"]["wind_kn"])}
    - Uurlijkse vlagen (kn): {json.dumps(weather["vandaag"]["vlagen_kn"])}
    Morgen (09:00-17:00):
    - Wind: {weather["morgen_wind_min"]}-{weather["morgen_wind_max"]} kn uit {weather["morgen_compass"]}
    - Uurlijkse wind morgen (kn): {json.dumps(weather["morgen"]["wind_kn"])}{recent_block}

    Lever exact een geldig JSON-object terug met deze velden:
    - "kernzin": 1 krachtige samenvattende zin (max ~22 woorden) die zowel het belangrijkste AI-nieuws, de Nederlandse politiek als de wind/kite-verwachting raakt (nooit alleen over kitesurfen). Noem GEEN dag of datum (zoals "zaterdag" of "5 december") in deze zin, want die staan al bovenaan.
    - "widget_wind": korte samenvatting voor telefoon-widget (max 45 tekens, bijv. "16-21 kn WZW · 10m Orbit · 8°C").
    - "kite_status": "go", "maybe", of "no".
    - "kite_maat": bijv. "10m Orbit", "12m Reach", of "Niet kitebaar".
    - "morgen_kort": max 48 tekens vooruitblik morgen, bijv. "Morgen: 15-19 kn WZW · 10m Orbit".
    - "morgen_kite_status": "go", "maybe", of "no" voor morgen in Noordwijk.
    - "morgen_kite_maat": korte aanbeveling voor morgen, bijv. "10m Orbit", "12m Reach", of "Niet kitebaar".
    - "ai_items": lijst van 3 objecten met een bondige Nederlandse "kop" (MAX 34 tekens, bijv. "OpenAI meldt cryptolek"), een ultra-korte "lock_kop" (MAX 18 tekens, compleet leesbaar zonder afbreken, bijv. "OpenAI cryptolek"), "duiding" (1-2 feitelijke zinnen), "bron_naam" en exacte "bron_url" uit [AI NIEUWS].
    - "politiek_items": lijst van 3 objecten met een bondige Nederlandse "kop" (MAX 34 tekens, bijv. "Fatbike vanaf 14 jaar"), een ultra-korte "lock_kop" (MAX 18 tekens, compleet leesbaar zonder afbreken, bijv. "Fatbike vanaf 14j"), "duiding" (1-2 feitelijke zinnen), "bron_naam" en exacte "bron_url" uit [NEDERLANDSE POLITIEK].
    - "weer_duiding": object met {{"wind_duiding", "golf_duiding", "getij_duiding", "uitrusting_duiding"}}.
    - "kite_advies": 2-3 zinnen eerlijk kitesurfadvies voor Noordwijk vandaag inclusief vooruitblik op morgen.
    - "feitje_categorie": MOET exact "{category}" zijn.
    - "feitje_tekst": 1 scherp, verrassend en feitelijk weetje van 2-3 zinnen specifiek over {topic_desc}.
    - "feitje_kort": de volledige kern/climax van dit weetje in EXACT 1 complete Nederlandse zin van MAX 88 tekens (eindigend met een punt, nooit afgekapt!).
    """

    models = [
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
        "gemini-4-hydrogen",
    ]
    last_exc = None
    data = None
    for idx, model_name in enumerate(models):
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                ),
            )
            raw_text = (response.text or "").strip()
            if raw_text.startswith("```"):
                raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.DOTALL).strip()

            data = json.loads(raw_text)
            missing = REQUIRED_KEYS - data.keys()
            if missing:
                raise ValueError(f"Ontbrekende JSON-velden in modeloutput: {sorted(missing)}")
            break
        except Exception as exc:
            last_exc = exc
            print(f"Poging {idx + 1} ({model_name}) mislukt: {exc}")
            if idx < len(models) - 1:
                time.sleep(5 * (idx + 1))

    if data is None:
        raise last_exc

    data["feitje_categorie"] = category
    return data


def render_news_items(items, valid_urls):
    rendered = []
    for item in items[:3]:
        kop = html.escape(item.get("kop", ""))
        duiding = html.escape(item.get("duiding", ""))
        bron = html.escape(item.get("bron_naam", "bron"))
        url = safe_http_url(item.get("bron_url"))
        link_html = ""
        if url and (not valid_urls or url in valid_urls):
            link_html = (
                f' <a class="source-link no-print" href="{html.escape(url)}" '
                f'target="_blank" rel="noopener noreferrer">[{bron}]</a>'
            )
        rendered.append(f"<li><strong>{kop}:</strong> {duiding}{link_html}</li>")
    return "\n        ".join(rendered)


def render_weather_rows(weather, duiding):
    offshore_txt = " (aflandig)" if weather["is_offshore"] else ""
    wind_val = f'{weather["wind_min"]}-{weather["wind_max"]} kn (vlagen {weather["gust_max"]} kn), {weather["dominant_compass"]}{offshore_txt}'
    golf_val = f'{weather["golf_min"]}-{weather["golf_max"]} m · {weather["periode_avg"]} s'
    lucht = (
        f'{weather["lucht_max"]}°C'
        if weather["lucht_min"] == weather["lucht_max"]
        else f'{weather["lucht_min"]}-{weather["lucht_max"]}°C'
    )
    temp_val = f'Lucht {lucht} · Water {weather["water_avg"]}°C'

    rows = [
        ("Wind & vlagen", wind_val, duiding.get("wind_duiding", "")),
        ("Golfslag & periode", golf_val, duiding.get("golf_duiding", "")),
        ("Getij (Noordwijk)", weather["getij"], duiding.get("getij_duiding", "")),
        ("Temperatuur & pak", temp_val, duiding.get("uitrusting_duiding", "")),
    ]
    return "\n          ".join(
        f"<tr><td><strong>{html.escape(p)}</strong></td><td>{html.escape(v)}</td><td>{html.escape(n)}</td></tr>"
        for p, v, n in rows
    )


def get_kite_badge(status, maat):
    if status == "go":
        return "kite-go", f"Kitebaar · {maat}"
    if status == "maybe":
        return "kite-maybe", f"Marginaal · {maat}"
    return "kite-no", maat or "Niet kitebaar"


def build_feed_xml(history):
    items_xml = []
    for entry in history:
        dt = datetime.datetime.fromisoformat(entry["generatedAt"].replace("Z", "+00:00"))
        pub_date = format_datetime(dt)
        desc = (
            f'{entry["wind"]} — {entry["kernzin"]} | '
            f'Feitje ({entry["feitje_categorie"]}): {entry["feitje_tekst"]}'
        )
        items_xml.append(
            f"""    <item>
      <title>{html.escape(f'Ochtendbulletin · {entry["datumTitel"]}')}</title>
      <link>{PAGES_BASE_URL}/</link>
      <guid isPermaLink="false">{html.escape(f'ochtendbulletin-{entry["dateKey"]}')}</guid>
      <pubDate>{html.escape(pub_date)}</pubDate>
      <description>{html.escape(desc)}</description>
    </item>"""
        )
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Ochtendbulletin Noordwijk</title>
    <link>{PAGES_BASE_URL}/</link>
    <description>Dagelijks Ochtendbulletin met AI-nieuws, Nederlandse politiek en kitesurfweer voor Noordwijk.</description>
    <language>nl</language>
{chr(10).join(items_xml)}
  </channel>
</rss>
"""


def build_outputs(dates, weather, content, ai_urls, nl_urls, existing_history):
    os.makedirs("public", exist_ok=True)
    with open("template.html", "r", encoding="utf-8") as f:
        html_str = f.read()

    status = content["kite_status"] if content["kite_status"] in ("go", "maybe", "no") else "no"
    morgen_status = (
        content["morgen_kite_status"]
        if content.get("morgen_kite_status") in ("go", "maybe", "no")
        else "no"
    )
    badge_class, badge_label = get_kite_badge(status, content["kite_maat"])

    replacements = {
        "{{ datum_titel }}": html.escape(dates["datum_titel"]),
        "{{ kernzin }}": html.escape(content["kernzin"]),
        "{{ ai_items }}": render_news_items(content["ai_items"], ai_urls),
        "{{ politiek_items }}": render_news_items(content["politiek_items"], nl_urls),
        "{{ kite_badge_class }}": html.escape(badge_class),
        "{{ kite_badge_label }}": html.escape(badge_label),
        "{{ wind_chart_svg }}": render_wind_chart_svg(weather),
        "{{ weer_rijen }}": render_weather_rows(weather, content["weer_duiding"]),
        "{{ kite_advies }}": html.escape(content["kite_advies"]),
        "{{ feitje_categorie }}": html.escape(content["feitje_categorie"]),
        "{{ feitje_tekst }}": html.escape(content["feitje_tekst"]),
    }
    for k, v in replacements.items():
        html_str = html_str.replace(k, v)

    with open("public/index.html", "w", encoding="utf-8") as f:
        f.write(html_str)

    getij_kort = re.sub(r"\s*\([^)]*\)", "", weather["getij"]).split(" · ")[0]

    def to_bullet(tag, item, valid_urls):
        if not item:
            return None
        url = safe_http_url(item.get("bron_url"))
        valid_url = url if (url and (not valid_urls or url in valid_urls)) else None
        kop = item.get("kop", "")
        return {
            "tag": tag,
            "tekst": kop,
            "lock_tekst": item.get("lock_kop") or kop,
            "url": valid_url,
        }

    bullets = [
        b
        for b in [
            to_bullet("AI", content["ai_items"][0] if len(content["ai_items"]) > 0 else None, ai_urls),
            to_bullet("NL", content["politiek_items"][0] if len(content["politiek_items"]) > 0 else None, nl_urls),
            to_bullet("AI", content["ai_items"][1] if len(content["ai_items"]) > 1 else None, ai_urls),
            to_bullet("NL", content["politiek_items"][1] if len(content["politiek_items"]) > 1 else None, nl_urls),
        ]
        if b is not None
    ]

    widget_payload = {
        "datum": dates["datum_titel"],
        "kernzin": content["kernzin"],
        "wind": content["widget_wind"],
        "kite_status": status,
        "kite_maat": content["kite_maat"],
        "wind_kn_min": weather["wind_min"],
        "wind_kn_max": weather["wind_max"],
        "wind_deg": weather["dominant_deg"],
        "richting": weather["dominant_compass"],
        "wind_hourly": [round(n) for n in weather["vandaag"]["wind_kn"]],
        "gust_hourly": [round(n) for n in weather["vandaag"]["vlagen_kn"]],
        "golf_kort": f'{weather["golf_max"]}m · {round(weather["periode_avg"])}s',
        "temp_kort": f'{weather["lucht_max"]}° / {weather["water_avg"]}°',
        "getij_kort": getij_kort,
        "morgen_kort": content["morgen_kort"],
        "morgen_kite_status": morgen_status,
        "morgen_kite_maat": content.get("morgen_kite_maat") or "Niet kitebaar",
        "morgen_wind_min": weather["morgen_wind_min"],
        "morgen_wind_max": weather["morgen_wind_max"],
        "morgen_wind_deg": weather["morgen_deg"],
        "morgen_richting": weather["morgen_compass"],
        "morgen_wind_hourly": [round(n) for n in weather["morgen"]["wind_kn"]],
        "morgen_gust_hourly": [round(n) for n in weather["morgen"]["vlagen_kn"]],
        "morgen_golf_kort": f'{weather["morgen_golf_max"]}m · {round(weather["morgen_periode_avg"])}s',
        "morgen_temp_kort": f'{weather["morgen_lucht_max"]}° / {weather["morgen_water_avg"]}°',
        "bullets": bullets,
        "feitje_categorie": content["feitje_categorie"],
        "feitje": content["feitje_tekst"],
        "feitje_kort": content["feitje_kort"],
        "updated_at": dates["now_iso"],
    }
    with open("public/widget.json", "w", encoding="utf-8") as f:
        json.dump(widget_payload, f, ensure_ascii=False, indent=2)

    new_entry = {
        "dateKey": dates["date_key"],
        "datumTitel": dates["datum_titel"],
        "kernzin": content["kernzin"],
        "wind": content["widget_wind"],
        "kite_status": status,
        "feitje_categorie": content["feitje_categorie"],
        "feitje_tekst": content["feitje_tekst"],
        "generatedAt": dates["now_iso"],
    }
    history = [new_entry] + [h for h in existing_history if h.get("dateKey") != dates["date_key"]]
    history = history[:7]

    with open("public/history.json", "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=2)

    with open("public/feed.xml", "w", encoding="utf-8") as f:
        f.write(build_feed_xml(history))

    manifest = {
        "name": "Ochtendbulletin Noordwijk",
        "short_name": "Bulletin",
        "description": "Dagelijks Ochtendbulletin voor Noordwijk met AI-nieuws, Nederlandse politiek en kitesurfweer.",
        "start_url": "./",
        "display": "standalone",
        "background_color": "#09131f",
        "theme_color": "#0f2942",
    }
    with open("public/manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    dates = get_dates()
    existing_history = load_existing_history()
    if (
        os.environ.get("GITHUB_EVENT_NAME") == "schedule"
        and any(h.get("dateKey") == dates["date_key"] for h in existing_history)
    ):
        gh_out = os.environ.get("GITHUB_OUTPUT")
        if gh_out:
            with open(gh_out, "a", encoding="utf-8") as f:
                f.write("skip_deploy=true\n")
        print(f'Bulletin voor {dates["datum_titel"]} is vandaag al gepubliceerd; extra geplande run overgeslagen.')
        sys.exit(0)

    weather = fetch_noordwijk_weather(dates["date_key"], dates["tomorrow_key"])
    ai_news, ai_urls = fetch_rss_headlines([
        ("https://techcrunch.com/category/artificial-intelligence/feed/", "TechCrunch"),
        ("https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", "The Verge"),
    ])
    nl_news, nl_urls = fetch_rss_headlines([
        ("https://feeds.nos.nl/nosnieuwspolitiek", "NOS"),
        ("https://www.nu.nl/rss/Politiek", "NU.nl"),
    ])
    recent_facts = [
        f'{h.get("feitje_categorie", "")}: {h.get("feitje_tekst", "")}'
        for h in existing_history
        if h.get("dateKey") != dates["date_key"]
    ][:7]
    fact_topic = get_fact_topic_for_date(dates["date_key"])
    content = generate_structured_content(
        dates["datum_titel"], weather, ai_news, nl_news, recent_facts, fact_topic
    )
    build_outputs(dates, weather, content, ai_urls, nl_urls, existing_history)
    print(f'Gepubliceerd in public/ voor {dates["datum_titel"]}')