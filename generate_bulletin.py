import os
import json
import datetime
import requests
import feedparser
from google import genai
from google.genai import types
from weasyprint import HTML

DAGEN = ["Maandag", "Dinsdag", "Woensdag", "Donderdag", "Vrijdag", "Zaterdag", "Zondag"]
MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni",
           "juli", "augustus", "september", "oktober", "november", "december"]

def get_dutch_date():
    now = datetime.datetime.now()
    dag = DAGEN[now.weekday()]
    maand = MAANDEN[now.month - 1]
    return f"{dag} {now.day} {maand} {now.year}"

def fetch_noordwijk_weather():
    weather_url = (
        "https://api.open-meteo.com/v1/forecast?"
        "latitude=52.24&longitude=4.43&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m"
        "&wind_speed_unit=kn&timezone=Europe%2FAmsterdam&forecast_days=2"
    )
    marine_url = (
        "https://marine-api.open-meteo.com/v1/marine?"
        "latitude=52.24&longitude=4.42&hourly=wave_height,wave_period,sea_surface_temperature"
        "&timezone=Europe%2FAmsterdam&forecast_days=2"
    )
    w = requests.get(weather_url, timeout=15).json()
    m = requests.get(marine_url, timeout=15).json()
    return {
        "uren": w["hourly"]["time"][9:17],
        "wind_kn": w["hourly"]["wind_speed_10m"][9:17],
        "vlagen_kn": w["hourly"]["wind_gusts_10m"][9:17],
        "richting_deg": w["hourly"]["wind_direction_10m"][9:17],
        "lucht_c": w["hourly"]["temperature_2m"][9:17],
        "golf_m": m["hourly"]["wave_height"][9:17],
        "periode_s": m["hourly"]["wave_period"][9:17],
        "water_c": m["hourly"]["sea_surface_temperature"][9:17],
    }

def fetch_rss_headlines(urls, limit=8):
    items = []
    for url in urls:
        feed = feedparser.parse(url)
        for entry in feed.entries[:limit]:
            items.append(f"- {entry.get('title', '')}: {entry.get('summary', '')[:220]}")
    return "\n".join(items[:15])

def generate_structured_content(datum_titel, weather_data, ai_news, nl_news):
    client = genai.Client(api_key=os.environ["GEMINI_API_KEY"])

    prompt = f"""
    Je bent de hoofdredacteur van het Ochtendbulletin voor een kitesurfer en software/AI-teamleider in Noordwijk.
    Datum: {datum_titel}.
    Schrijf in strakke, feitelijke, informatieve stijl (Read-modus, zonder opvulwoorden of clichés).
    Houd er rekening mee dat de lezer kitesurft met o.a. 8m/10m Orbit en 12m Reach kites en een 5/3 wetsuit (bij ~80 kg).

    Gebruik onderstaande live bronnen:
    [AI NIEUWS]
    {ai_news}

    [NEDERLANDSE POLITIEK]
    {nl_news}

    [WEER & ZEE NOORDWIJK (09:00-17:00)]
    {json.dumps(weather_data)}

    Lever exact een geldig JSON-object terug met deze velden:
    - "kernzin": 1 krachtige samenvattende zin van de dag.
    - "widget_wind": zeer korte samenvatting voor een telefoon-widget (max 45 tekens, bijv. "16-21 kn WZW · 10m Orbit · 8°C").
    - "ai_items": HTML string met 3 <li>-items (elk met <strong>Kopje:</strong> gevolgd door feitelijke duiding).
    - "politiek_items": HTML string met 3 <li>-items (elk met <strong>Kopje:</strong> gevolgd door feitelijke duiding).
    - "weer_rijen": HTML string met 3 <tr>-rijen (Wind & vlagen, Golfslag & periode, Temperatuur & uitrusting) met elk 3 <td>-cellen.
    - "kite_advies": 2-3 zinnen met eerlijk kitesurfadvies voor Noordwijk vandaag (is het kitebaar, welke maat, en eventueel vooruitblik).
    - "feitje_categorie": bijv. "Kustmeteorologie", "Maritieme techniek", "AI-geschiedenis" of "Gastronomie".
    - "feitje_tekst": 1 scherp, verrassend en feitelijk weetje van 2-3 zinnen.
    """

    response = client.models.generate_content(
        model="gemini-3.5-flash-lite",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
        ),
    )
    return json.loads(response.text)

def build_outputs(datum_titel, content):
    os.makedirs("public", exist_ok=True)

    with open("template.html", "r", encoding="utf-8") as f:
        html_str = f.read()

    replacements = {
        "{{ datum_titel }}": datum_titel,
        "{{ kernzin }}": content["kernzin"],
        "{{ ai_items }}": content["ai_items"],
        "{{ politiek_items }}": content["politiek_items"],
        "{{ weer_rijen }}": content["weer_rijen"],
        "{{ kite_advies }}": content["kite_advies"],
        "{{ feitje_categorie }}": content["feitje_categorie"],
        "{{ feitje_tekst }}": content["feitje_tekst"],
    }
    for k, v in replacements.items():
        html_str = html_str.replace(k, v)

    with open("public/index.html", "w", encoding="utf-8") as f:
        f.write(html_str)

    HTML(string=html_str).write_pdf("public/Ochtendbulletin_vandaag.pdf")

    widget_payload = {
        "datum": datum_titel,
        "kernzin": content["kernzin"],
        "wind": content["widget_wind"],
        "feitje_categorie": content["feitje_categorie"],
        "feitje": content["feitje_tekst"],
    }
    with open("public/widget.json", "w", encoding="utf-8") as f:
        json.dump(widget_payload, f, ensure_ascii=False, indent=2)

if __name__ == "__main__":
    datum_titel = get_dutch_date()
    weather = fetch_noordwijk_weather()
    ai_news = fetch_rss_headlines([
        "https://techcrunch.com/category/artificial-intelligence/feed/",
        "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
    ])
    nl_news = fetch_rss_headlines([
        "https://feeds.nos.nl/nosnieuwspolitiek",
        "https://www.nu.nl/rss/Politiek",
    ])
    content = generate_structured_content(datum_titel, weather, ai_news, nl_news)
    build_outputs(datum_titel, content)
    print(f"Gepubliceerd in public/ voor {datum_titel}")