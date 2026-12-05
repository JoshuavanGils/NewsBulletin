const GITHUB_USER = "JoshuavanGils";
const REPO_NAME = "NewsBulletin";
const SCRIPT_URL = `https://raw.githubusercontent.com/${GITHUB_USER}/${REPO_NAME}/main/widget/ochtendbulletin_widget.js?t=${Date.now()}`;
const BASE_URL = `https://${GITHUB_USER}.github.io/${REPO_NAME}`;
const JSON_URL = `${BASE_URL}/widget.json?t=${Date.now()}`;

// Tik op de widget opent de webpagina
const CLICK_URL = `${BASE_URL}/`;

// 1. Auto-updater (haalt nieuwste code op van GitHub wanneer dit script lokaal op je iPhone start)
if (typeof __IS_REMOTE_RUN === "undefined") {
  const fm = FileManager.local();
  const cachePath = fm.joinPath(fm.documentsDirectory(), "ochtendbulletin_cache.js");
  let remoteCode = null;
  try {
    const req = new Request(SCRIPT_URL);
    req.timeoutInterval = 8;
    const fetched = await req.loadString();
    if (fetched && fetched.includes("OCHTENDBULLETIN")) {
      remoteCode = fetched;
      fm.writeString(cachePath, fetched);
    }
  } catch (e) {
    if (fm.fileExists(cachePath)) {
      remoteCode = fm.readString(cachePath);
    }
  }
  if (remoteCode) {
    const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
    const runLatest = new AsyncFunction("__IS_REMOTE_RUN", remoteCode);
    await runLatest(true);
    return;
  }
}

// 2. Haal dagelijkse data op uit widget.json
let data;
try {
  const req = new Request(JSON_URL);
  req.timeoutInterval = 10;
  data = await req.loadJSON();
} catch (e) {
  data = {
    datum: "Ochtendbulletin",
    wind: "Geen verbinding",
    kite_status: "no",
    kite_maat: "Offline",
    wind_kn_min: 0,
    wind_kn_max: 0,
    richting: "-",
    wind_hourly: [],
    gust_hourly: [],
    bullets: [],
    kernzin: "Kan widget.json nog niet laden. Controleer je internetverbinding.",
    feitje_categorie: "Status",
    feitje: ""
  };
}

// Kleuren & Status
const whiteText = new Color("#f8fafc");
const accentBlue = new Color("#38bdf8");
const bodyText = new Color("#e2e8f0");
const mutedText = new Color("#94a3b8");
const amberAccent = new Color("#fbbf24");
const goGreen = new Color("#34d399");

const status = data.kite_status || "no";
const isGo = status === "go";
const isMaybe = status === "maybe";
const currentHour = new Date().getHours();
const showTomorrowFocus = currentHour >= 18 && data.morgen_wind_max !== undefined;

const statusColor = isGo ? goGreen : isMaybe ? amberAccent : mutedText;
const cardBg = isGo
  ? new Color("#10b981", 0.16)
  : isMaybe
    ? new Color("#f59e0b", 0.14)
    : new Color("#38bdf8", 0.1);

function cleanKernzinText(raw) {
  return (raw || "").replace(
    /^(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)(?:\s+\d{1,2}\s+[a-z]+(?:\s+\d{4})?)?\s*[:\-–—]\s*/i,
    ""
  );
}

function shortDateLabel(raw) {
  return (raw || "").replace(/\s+\d{4}$/, "");
}

function drawSparkline(windArr, gustArr, w, h) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const winds = Array.isArray(windArr) && windArr.length > 1 ? windArr : [0, 0];
  const gusts = Array.isArray(gustArr) && gustArr.length === winds.length ? gustArr : winds;
  const maxVal = Math.max(24, ...winds, ...gusts);

  const xAt = (i) => 2 + (i / (winds.length - 1)) * (w - 4);
  const yAt = (v) => h - 3 - (v / maxVal) * (h - 6);

  // 14 kn kite-drempellijn
  const threshY = yAt(14);
  ctx.setStrokeColor(new Color("#94a3b8", 0.35));
  ctx.setLineWidth(1);
  const threshPath = new Path();
  threshPath.move(new Point(0, threshY));
  threshPath.addLine(new Point(w, threshY));
  ctx.addPath(threshPath);
  ctx.strokePath();

  // Vlagen (amber)
  ctx.setStrokeColor(new Color("#fbbf24", 0.75));
  ctx.setLineWidth(1.2);
  const gustPath = new Path();
  gusts.forEach((v, i) => {
    const pt = new Point(xAt(i), yAt(v));
    if (i === 0) gustPath.move(pt);
    else gustPath.addLine(pt);
  });
  ctx.addPath(gustPath);
  ctx.strokePath();

  // Basiswind (cyaan/groen)
  ctx.setStrokeColor(isGo ? goGreen : accentBlue);
  ctx.setLineWidth(2);
  const windPath = new Path();
  winds.forEach((v, i) => {
    const pt = new Point(xAt(i), yAt(v));
    if (i === 0) windPath.move(pt);
    else windPath.addLine(pt);
  });
  ctx.addPath(windPath);
  ctx.strokePath();

  return ctx.getImage();
}

function addBulletRow(container, tag, text, url, tagHex, lineLimit = 2) {
  const tagColor = new Color(tagHex);
  const row = container.addStack();
  row.layoutHorizontally();
  row.topAlignContent();
  if (url) row.url = url;

  const badge = row.addStack();
  badge.backgroundColor = new Color(tagHex, 0.18);
  badge.cornerRadius = 4;
  badge.setPadding(2, 5, 2, 5);
  const badgeTxt = badge.addText(tag);
  badgeTxt.font = Font.boldSystemFont(8.5);
  badgeTxt.textColor = tagColor;

  row.addSpacer(6);

  const txt = row.addText(text || "");
  txt.font = Font.mediumSystemFont(11.5);
  txt.textColor = bodyText;
  txt.lineLimit = lineLimit;
  txt.minimumScaleFactor = 0.88;
}

const widget = new ListWidget();
widget.url = CLICK_URL;

// -------------------------------------------------------------------
// LOCK SCREEN WIDGETS (accessoryRectangular / Circular / Inline)
// -------------------------------------------------------------------
const family = config.widgetFamily || "medium";

if (family === "accessoryInline") {
  const wMin = data.wind_kn_min ?? "-";
  const wMax = data.wind_kn_max ?? "-";
  const line = widget.addText(
    `Noordwijk ${wMin}-${wMax}kn ${data.richting || ""} · ${data.kite_maat || ""}`
  );
  line.font = Font.mediumSystemFont(12);
  Script.setWidget(widget);
  Script.complete();
  return;
}

if (family === "accessoryCircular") {
  widget.setPadding(4, 4, 4, 4);
  const icon = SFSymbol.named("wind");
  const img = widget.addImage(icon.image);
  img.imageSize = new Size(14, 14);
  img.centerAlignImage();
  const val = widget.addText(`${data.wind_kn_min ?? 0}-${data.wind_kn_max ?? 0}`);
  val.font = Font.boldSystemFont(15);
  val.centerAlignText();
  val.minimumScaleFactor = 0.75;
  const unit = widget.addText(`kn ${data.richting || ""}`);
  unit.font = Font.mediumSystemFont(9);
  unit.centerAlignText();
  Script.setWidget(widget);
  Script.complete();
  return;
}

if (family === "accessoryRectangular") {
  widget.setPadding(2, 2, 2, 2);

  // Regel 1: Grote wind + richting + kite-advies
  const r1 = widget.addStack();
  r1.layoutHorizontally();
  r1.centerAlignContent();
  const windSym = SFSymbol.named(isGo ? "figure.surfing" : "wind");
  const wImg = r1.addImage(windSym.image);
  wImg.imageSize = new Size(13, 13);
  r1.addSpacer(4);

  const heroStr = showTomorrowFocus
    ? `Morgen ${data.morgen_wind_min}-${data.morgen_wind_max}kn ${data.morgen_richting || ""}`
    : `${data.wind_kn_min ?? "-"}-${data.wind_kn_max ?? "-"}kn ${data.richting || ""} · ${data.kite_maat || ""}`;
  const t1 = r1.addText(heroStr);
  t1.font = Font.boldSystemFont(13);
  t1.lineLimit = 1;
  t1.minimumScaleFactor = 0.8;

  widget.addSpacer(2);

  // Regel 2: Getij + golven + morgen
  const t2Parts = [data.getij_kort, data.golf_kort].filter(Boolean);
  if (!showTomorrowFocus && data.morgen_wind_max !== undefined) {
    t2Parts.push(`Morgen ${data.morgen_wind_min}-${data.morgen_wind_max}kn`);
  }
  const t2 = widget.addText(t2Parts.join(" · ") || data.wind || "");
  t2.font = Font.regularSystemFont(11);
  t2.textOpacity = 0.85;
  t2.lineLimit = 1;

  widget.addSpacer(2);

  // Regel 3: Eerste nieuwsbullet
  const topBullet = Array.isArray(data.bullets) && data.bullets[0]
    ? `${data.bullets[0].tag}: ${data.bullets[0].tekst}`
    : cleanKernzinText(data.kernzin);
  const t3 = widget.addText(topBullet);
  t3.font = Font.mediumSystemFont(11);
  t3.textOpacity = 0.9;
  t3.lineLimit = 1;

  Script.setWidget(widget);
  Script.complete();
  return;
}

// -------------------------------------------------------------------
// HOME SCREEN WIDGETS (Small / Medium / Large)
// -------------------------------------------------------------------
const gradient = new LinearGradient();
gradient.locations = [0, 1];
gradient.colors = isGo
  ? [new Color("#064e3b"), new Color("#0b1f33")]
  : [new Color("#0f2942"), new Color("#091929")];
widget.backgroundGradient = gradient;

if (family === "small") {
  widget.setPadding(12, 13, 12, 13);
  const kicker = widget.addText("NOORDWIJK");
  kicker.font = Font.boldSystemFont(9.5);
  kicker.textColor = accentBlue;

  widget.addSpacer(4);

  const numRow = widget.addStack();
  numRow.layoutHorizontally();
  numRow.bottomAlignContent();
  const bigNum = numRow.addText(`${data.wind_kn_min ?? "-"}-${data.wind_kn_max ?? "-"}`);
  bigNum.font = Font.heavySystemFont(26);
  bigNum.textColor = whiteText;
  numRow.addSpacer(4);
  const unitTxt = numRow.addText(`kn ${data.richting || ""}`);
  unitTxt.font = Font.boldSystemFont(12);
  unitTxt.textColor = accentBlue;

  const maat = widget.addText(`● ${data.kite_maat || data.wind || ""}`);
  maat.font = Font.semiboldSystemFont(11);
  maat.textColor = statusColor;
  maat.lineLimit = 1;

  widget.addSpacer(6);

  if (Array.isArray(data.wind_hourly) && data.wind_hourly.length > 1) {
    const chartImg = drawSparkline(data.wind_hourly, data.gust_hourly, 124, 24);
    const imgEl = widget.addImage(chartImg);
    imgEl.imageSize = new Size(124, 24);
  }

  widget.addSpacer();

  const b0 = Array.isArray(data.bullets) && data.bullets[0]
    ? `${data.bullets[0].tag}: ${data.bullets[0].tekst}`
    : cleanKernzinText(data.kernzin);
  const smallNews = widget.addText(b0);
  smallNews.font = Font.regularSystemFont(10.5);
  smallNews.textColor = mutedText;
  smallNews.lineLimit = 2;

  if (config.runsInWidget) Script.setWidget(widget);
  else await widget.presentSmall();
  Script.complete();
  return;
}

// MEDIUM & LARGE GEDEELDE HEADER
widget.setPadding(12, 14, 12, 14);

const topRow = widget.addStack();
topRow.layoutHorizontally();
topRow.centerAlignContent();

const kicker = topRow.addText("OCHTENDBULLETIN");
kicker.font = Font.boldSystemFont(9.5);
kicker.textColor = accentBlue;

topRow.addSpacer();

const dateTxt = topRow.addText(shortDateLabel(data.datum));
dateTxt.font = Font.mediumSystemFont(9.5);
dateTxt.textColor = mutedText;
dateTxt.lineLimit = 1;

widget.addSpacer(7);

// HOOFDBLOK: 2-KOLOMS SPLIT (LINKS: WIND HERO CARD | RECHTS: SCANNABLE BULLETS)
const mainRow = widget.addStack();
mainRow.layoutHorizontally();
mainRow.topAlignContent();

// Linker kolom: Wind & Kite Hero Card
const windCard = mainRow.addStack();
windCard.layoutVertically();
windCard.backgroundColor = cardBg;
windCard.cornerRadius = 10;
windCard.setPadding(8, 10, 8, 10);
windCard.size = new Size(116, 0);

const heroLabel = windCard.addText(showTomorrowFocus ? "MORGEN" : "NOORDWIJK");
heroLabel.font = Font.boldSystemFont(8.5);
heroLabel.textColor = showTomorrowFocus ? accentBlue : mutedText;

const numStack = windCard.addStack();
numStack.layoutHorizontally();
numStack.bottomAlignContent();

const minKn = showTomorrowFocus ? data.morgen_wind_min : (data.wind_kn_min ?? "-");
const maxKn = showTomorrowFocus ? data.morgen_wind_max : (data.wind_kn_max ?? "-");
const dirStr = showTomorrowFocus ? (data.morgen_richting || "") : (data.richting || "");

const bigWind = numStack.addText(`${minKn}-${maxKn}`);
bigWind.font = Font.heavySystemFont(22);
bigWind.textColor = whiteText;
bigWind.minimumScaleFactor = 0.8;

numStack.addSpacer(3);

const dirStack = numStack.addStack();
dirStack.layoutVertically();
const knTxt = dirStack.addText("kn");
knTxt.font = Font.mediumSystemFont(9);
knTxt.textColor = mutedText;
const dirTxt = dirStack.addText(dirStr);
dirTxt.font = Font.boldSystemFont(10.5);
dirTxt.textColor = accentBlue;

const kiteLine = windCard.addText(`● ${data.kite_maat || "-"}`);
kiteLine.font = Font.semiboldSystemFont(10);
kiteLine.textColor = statusColor;
kiteLine.lineLimit = 1;
kiteLine.minimumScaleFactor = 0.8;

if (Array.isArray(data.wind_hourly) && data.wind_hourly.length > 1) {
  windCard.addSpacer(4);
  const spark = drawSparkline(data.wind_hourly, data.gust_hourly, 96, 22);
  const sparkEl = windCard.addImage(spark);
  sparkEl.imageSize = new Size(96, 22);
}

windCard.addSpacer(4);
const metaParts = [data.golf_kort, data.temp_kort].filter(Boolean);
const metaTxt = windCard.addText(metaParts.join(" · ") || data.wind || "");
metaTxt.font = Font.mediumSystemFont(9);
metaTxt.textColor = mutedText;
metaTxt.lineLimit = 1;
metaTxt.minimumScaleFactor = 0.8;

mainRow.addSpacer(10);

// Rechter kolom: Scannable Nieuwsbullets
const newsCol = mainRow.addStack();
newsCol.layoutVertically();

const bullets = Array.isArray(data.bullets) ? data.bullets : [];

if (bullets.length > 0) {
  const maxBullets = family === "large" ? 4 : 2;
  for (let i = 0; i < Math.min(maxBullets, bullets.length); i++) {
    const b = bullets[i];
    const tagHex = b.tag === "AI" ? "#38bdf8" : "#fbbf24";
    addBulletRow(newsCol, b.tag, b.tekst, b.url, tagHex, 2);
    newsCol.addSpacer(6);
  }

  // Derde regel op Medium: Morgen-vooruitblik of Feitje-hook
  if (family === "medium") {
    if (data.morgen_kort && !showTomorrowFocus) {
      addBulletRow(
        newsCol,
        "MORGEN",
        data.morgen_kort.replace(/^Morgen:\s*/i, ""),
        CLICK_URL,
        "#34d399",
        1
      );
    } else if (data.feitje) {
      addBulletRow(
        newsCol,
        (data.feitje_categorie || "FEIT").toUpperCase(),
        data.feitje,
        CLICK_URL,
        "#fbbf24",
        2
      );
    }
  }
} else {
  const fallbackTxt = newsCol.addText(cleanKernzinText(data.kernzin));
  fallbackTxt.font = Font.regularSystemFont(12);
  fallbackTxt.textColor = bodyText;
  fallbackTxt.lineLimit = 5;
  fallbackTxt.minimumScaleFactor = 0.85;
}

// EXTRA BLOK VOOR LARGE WIDGET: Getij + Feitje van de dag
if (family === "large") {
  widget.addSpacer(10);

  if (data.morgen_kort || data.getij_kort) {
    const subCard = widget.addStack();
    subCard.layoutHorizontally();
    subCard.centerAlignContent();
    subCard.backgroundColor = new Color("#1e293b", 0.55);
    subCard.cornerRadius = 8;
    subCard.setPadding(7, 10, 7, 10);

    const subText = [data.morgen_kort, data.getij_kort].filter(Boolean).join("  ·  ");
    const sTxt = subCard.addText(subText);
    sTxt.font = Font.mediumSystemFont(10.5);
    sTxt.textColor = whiteText;
    sTxt.lineLimit = 1;
    sTxt.minimumScaleFactor = 0.85;
    subCard.addSpacer();
  }

  if (data.feitje) {
    widget.addSpacer(10);
    const factHeader = widget.addText(`FEITJE · ${(data.feitje_categorie || "").toUpperCase()}`);
    factHeader.font = Font.boldSystemFont(9.5);
    factHeader.textColor = amberAccent;
    widget.addSpacer(3);
    const factBody = widget.addText(data.feitje);
    factBody.font = Font.regularSystemFont(11.5);
    factBody.textColor = mutedText;
    factBody.lineLimit = 5;
    factBody.minimumScaleFactor = 0.85;
  }
}

widget.addSpacer();

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();