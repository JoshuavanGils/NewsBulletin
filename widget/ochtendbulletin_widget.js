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
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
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

// Kleuren (ontworpen voor zowel kleur als iOS Tinted / Monochrome weergave)
const whiteText = new Color("#f8fafc");
const accentBlue = new Color("#38bdf8");
const bodyText = new Color("#e2e8f0");
const mutedText = new Color("#cbd5e1");
const amberAccent = new Color("#fbbf24");
const goGreen = new Color("#34d399");

const currentHour = new Date().getHours();
const showTomorrowFocus = currentHour >= 18 && data.morgen_wind_max !== undefined;

function inferStatus(rawStr, fallback) {
  const s = (rawStr || "").toLowerCase();
  if (s.includes("niet kitebaar") || s.includes("geen sessie")) return "no";
  if (s.includes("marginaal")) return "maybe";
  if (/\b(8m|10m|12m|orbit|reach)\b/.test(s)) return "go";
  return fallback || "no";
}

function inferMaat(rawStr, fallback) {
  const parts = (rawStr || "").split("·");
  if (parts.length > 1) return parts[parts.length - 1].trim();
  return fallback || "-";
}

function isOffshoreDir(dirStr, deg) {
  if (typeof deg === "number" && !Number.isNaN(deg)) {
    const norm = ((deg % 360) + 360) % 360;
    return norm >= 55 && norm <= 165;
  }
  const comp = (dirStr || "").toUpperCase();
  return ["ONO", "O", "OZO", "ZO", "ZZO"].includes(comp);
}

function smartKiteStatusLabel(status, maat, windMax, dirStr, deg, compact = false) {
  const cleanMaat = (maat || "").trim();
  if (status === "go") {
    return compact ? cleanMaat.replace(/\s+(Orbit|Reach)$/i, "") : (cleanMaat || "Kitebaar");
  }
  if (status === "maybe") {
    if (cleanMaat && !cleanMaat.toLowerCase().includes("niet")) {
      return compact ? `${cleanMaat.replace(/\s+(Orbit|Reach)$/i, "")} krap` : `${cleanMaat} · Krap`;
    }
    return "Marginaal";
  }
  const maxKn = Number(windMax);
  if (!Number.isNaN(maxKn) && maxKn <= 6) return "Windstil";
  if (isOffshoreDir(dirStr, deg)) return "Aflandig";
  if (!Number.isNaN(maxKn) && maxKn <= 11) return "Te licht";
  return "Geen sessie";
}

const todayStatus = data.kite_status || "no";
const todayMaat = data.kite_maat || "-";
const todayLabel = smartKiteStatusLabel(
  todayStatus,
  todayMaat,
  data.wind_kn_max,
  data.richting,
  data.wind_deg,
  false
);

const tomorrowStatus = data.morgen_kite_status || inferStatus(data.morgen_kort, "no");
const tomorrowMaat = data.morgen_kite_maat || inferMaat(data.morgen_kort, "Niet kitebaar");
const tomorrowLabel = smartKiteStatusLabel(
  tomorrowStatus,
  tomorrowMaat,
  data.morgen_wind_max,
  data.morgen_richting,
  data.morgen_wind_deg,
  false
);

const activeStatus = showTomorrowFocus ? tomorrowStatus : todayStatus;
const activeMaat = showTomorrowFocus ? tomorrowMaat : todayMaat;
const activeLabel = showTomorrowFocus ? tomorrowLabel : todayLabel;
const activeWindMin = showTomorrowFocus ? (data.morgen_wind_min ?? "-") : (data.wind_kn_min ?? "-");
const activeWindMax = showTomorrowFocus ? (data.morgen_wind_max ?? "-") : (data.wind_kn_max ?? "-");
const activeDir = showTomorrowFocus ? (data.morgen_richting || "") : (data.richting || "");
const activeDeg = showTomorrowFocus ? data.morgen_wind_deg : data.wind_deg;

const activeWindHourly =
  showTomorrowFocus && Array.isArray(data.morgen_wind_hourly) && data.morgen_wind_hourly.length > 1
    ? data.morgen_wind_hourly
    : data.wind_hourly;
const activeGustHourly =
  showTomorrowFocus && Array.isArray(data.morgen_gust_hourly) && data.morgen_gust_hourly.length > 1
    ? data.morgen_gust_hourly
    : data.gust_hourly;
const activeGolf = showTomorrowFocus ? (data.morgen_golf_kort || data.golf_kort) : data.golf_kort;
const activeTemp = showTomorrowFocus ? (data.morgen_temp_kort || data.temp_kort) : data.temp_kort;

const isGo = activeStatus === "go";
const isMaybe = activeStatus === "maybe";
const statusColor = isGo ? goGreen : isMaybe ? amberAccent : mutedText;
const statusIconName = isGo
  ? "figure.surfing"
  : isMaybe
    ? "exclamationmark.triangle.fill"
    : "wind";

const cardBg = isGo
  ? new Color("#10b981", 0.18)
  : isMaybe
    ? new Color("#f59e0b", 0.15)
    : new Color("#ffffff", 0.08);
const cardBorder = isGo
  ? new Color("#34d399", 0.45)
  : isMaybe
    ? new Color("#fbbf24", 0.35)
    : new Color("#ffffff", 0.18);

function cleanKernzinText(raw) {
  return (raw || "").replace(
    /^(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)(?:\s+\d{1,2}\s+[a-z]+(?:\s+\d{4})?)?\s*[:\-–—]\s*/i,
    ""
  );
}

function compactDateLabel(raw) {
  const days = {
    maandag: "Ma",
    dinsdag: "Di",
    woensdag: "Wo",
    donderdag: "Do",
    vrijdag: "Vr",
    zaterdag: "Za",
    zondag: "Zo"
  };
  const months = {
    januari: "jan",
    februari: "feb",
    maart: "mrt",
    april: "apr",
    mei: "mei",
    juni: "jun",
    juli: "jul",
    augustus: "aug",
    september: "sep",
    oktober: "okt",
    november: "nov",
    december: "dec"
  };
  let out = (raw || "").replace(/\s+\d{4}$/, "");
  for (const [full, abbr] of Object.entries(days)) {
    out = out.replace(new RegExp(`^${full}\\b`, "i"), abbr);
  }
  for (const [full, abbr] of Object.entries(months)) {
    out = out.replace(new RegExp(`\\b${full}\\b`, "i"), abbr);
  }
  return out;
}

function compactTide(raw) {
  if (!raw) return "";
  const isLow = raw.toUpperCase().startsWith("LW");
  const prefix = isLow ? "LW" : "HW";
  const times = raw.match(/\d{2}:\d{2}/g) || [];
  if (times.length === 0) return "";
  const daytime = times.find((t) => {
    const h = Number(t.slice(0, 2));
    return h >= 7 && h <= 22;
  });
  return `${prefix} ${daytime || times[0]}`;
}

function fitWords(raw, maxLen) {
  const clean = (raw || "").trim();
  if (clean.length <= maxLen) return clean;
  const words = clean.split(/\s+/);
  let acc = "";
  for (const w of words) {
    const next = acc ? `${acc} ${w}` : w;
    if (next.length > maxLen) break;
    acc = next;
  }
  return acc || clean.slice(0, maxLen);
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
  ctx.setStrokeColor(new Color("#ffffff", 0.28));
  ctx.setLineWidth(0.8);
  const threshPath = new Path();
  threshPath.move(new Point(0, threshY));
  threshPath.addLine(new Point(w, threshY));
  ctx.addPath(threshPath);
  ctx.strokePath();

  // Subtiel "14" label bij drempellijn
  ctx.setFont(Font.mediumSystemFont(7));
  ctx.setTextColor(new Color("#ffffff", 0.45));
  ctx.drawText("14", new Point(1, Math.max(0, threshY - 8.5)));

  // Subtiele vulling onder basiswind
  const areaPath = new Path();
  areaPath.move(new Point(xAt(0), h - 2));
  winds.forEach((v, i) => areaPath.addLine(new Point(xAt(i), yAt(v))));
  areaPath.addLine(new Point(xAt(winds.length - 1), h - 2));
  areaPath.closeSubpath();
  ctx.setFillColor(new Color(isGo ? "#34d399" : "#38bdf8", 0.24));
  ctx.addPath(areaPath);
  ctx.fillPath();

  // Vlagen
  ctx.setStrokeColor(new Color("#fbbf24", 0.65));
  ctx.setLineWidth(1.1);
  const gustPath = new Path();
  gusts.forEach((v, i) => {
    const pt = new Point(xAt(i), yAt(v));
    if (i === 0) gustPath.move(pt);
    else gustPath.addLine(pt);
  });
  ctx.addPath(gustPath);
  ctx.strokePath();

  // Basiswind
  ctx.setStrokeColor(isGo ? goGreen : whiteText);
  ctx.setLineWidth(2);
  const windPath = new Path();
  let peakIdx = 0;
  winds.forEach((v, i) => {
    if (v > winds[peakIdx]) peakIdx = i;
    const pt = new Point(xAt(i), yAt(v));
    if (i === 0) windPath.move(pt);
    else windPath.addLine(pt);
  });
  ctx.addPath(windPath);
  ctx.strokePath();

  // Piekpunt markering
  ctx.setFillColor(whiteText);
  ctx.fillEllipse(new Rect(xAt(peakIdx) - 2, yAt(winds[peakIdx]) - 2, 4, 4));

  return ctx.getImage();
}

function addDivider(container, width = 94, topSpace = 3, bottomSpace = 3) {
  container.addSpacer(topSpace);
  const div = container.addStack();
  div.backgroundColor = new Color("#ffffff", 0.16);
  div.size = new Size(width, 1);
  container.addSpacer(bottomSpace);
}

// NB: GEEN minimumScaleFactor op multi-line tekst (voorkomt dat iOS regel 1 afkapt met "...")
function addBulletRow(container, tag, text, url, tagHex, filledBadge, fontSize = 10.5, lineLimit = 2) {
  const tagColor = new Color(tagHex);
  const row = container.addStack();
  row.layoutHorizontally();
  row.topAlignContent();
  if (url) row.url = url;

  const badge = row.addStack();
  if (filledBadge) {
    badge.backgroundColor = new Color(tagHex, 0.25);
    badge.borderColor = new Color("#ffffff", 0.3);
    badge.borderWidth = 0.75;
  } else {
    badge.backgroundColor = new Color("#ffffff", 0.06);
    badge.borderColor = new Color("#ffffff", 0.32);
    badge.borderWidth = 0.75;
  }
  badge.cornerRadius = 4;
  badge.setPadding(1.5, 5, 1.5, 5);
  const badgeTxt = badge.addText(tag);
  badgeTxt.font = Font.boldSystemFont(8);
  badgeTxt.textColor = filledBadge ? whiteText : tagColor;

  row.addSpacer(6);

  const txt = row.addText(text || "");
  txt.font = Font.mediumSystemFont(fontSize);
  txt.textColor = bodyText;
  txt.lineLimit = lineLimit;
}

const widget = new ListWidget();
widget.url = CLICK_URL;

// -------------------------------------------------------------------
// LOCK SCREEN WIDGETS (accessoryRectangular / Circular / Inline)
// -------------------------------------------------------------------
const family = config.widgetFamily || "medium";
const lockLabel = smartKiteStatusLabel(
  activeStatus,
  activeMaat,
  activeWindMax,
  activeDir,
  activeDeg,
  true
);

if (family === "accessoryInline") {
  const prefix = showTomorrowFocus ? "Mrg " : "Noordwijk ";
  const line = widget.addText(`${prefix}${activeWindMin}-${activeWindMax}kn ${activeDir} · ${lockLabel}`);
  line.font = Font.mediumSystemFont(12);
  Script.setWidget(widget);
  Script.complete();
  return;
}

if (family === "accessoryCircular") {
  widget.setPadding(4, 4, 4, 4);
  const icon = SFSymbol.named(statusIconName);
  const img = widget.addImage(icon.image);
  img.imageSize = new Size(13, 13);
  img.centerAlignImage();
  const val = widget.addText(`${activeWindMin}-${activeWindMax}`);
  val.font = Font.boldSystemFont(14.5);
  val.centerAlignText();
  val.minimumScaleFactor = 0.75;
  const unit = widget.addText(`kn ${activeDir}`);
  unit.font = Font.mediumSystemFont(9);
  unit.centerAlignText();
  Script.setWidget(widget);
  Script.complete();
  return;
}

if (family === "accessoryRectangular") {
  widget.setPadding(1, 2, 1, 2);

  // Regel 1: Wind + richting + duidelijke conditie (Windstil / Aflandig / Te licht / 10m)
  const r1 = widget.addStack();
  r1.layoutHorizontally();
  r1.centerAlignContent();
  const wSym = SFSymbol.named(statusIconName);
  const wImg = r1.addImage(wSym.image);
  wImg.imageSize = new Size(12, 12);
  r1.addSpacer(4);

  const heroStr = showTomorrowFocus
    ? `Mrg ${activeWindMin}-${activeWindMax} ${activeDir} · ${lockLabel}`
    : `${activeWindMin}-${activeWindMax}kn ${activeDir} · ${lockLabel}`;
  const t1 = r1.addText(heroStr);
  t1.font = Font.boldSystemFont(12.5);
  t1.lineLimit = 1;
  t1.minimumScaleFactor = 0.75;

  widget.addSpacer(2);

  // Regel 2: Als het vandaag plat is maar morgen waait -> toon morgenwind; anders getij + golf + temp
  const tideStr = compactTide(data.getij_kort);
  let line2Str = "";
  if (!showTomorrowFocus && todayStatus === "no" && (tomorrowStatus === "go" || tomorrowStatus === "maybe")) {
    line2Str = `Mrg ${data.morgen_wind_min}-${data.morgen_wind_max}kn ${data.morgen_richting || ""} · ${tideStr}`;
  } else {
    const waveShort = (activeGolf || "").split(" · ")[0];
    const tempShort = (activeTemp || "").split(" / ")[0];
    line2Str = [tideStr, waveShort, tempShort].filter(Boolean).join(" · ") || data.wind || "";
  }
  const t2 = widget.addText(line2Str);
  t2.font = Font.regularSystemFont(11);
  t2.textOpacity = 0.85;
  t2.lineLimit = 1;
  t2.minimumScaleFactor = 0.8;

  widget.addSpacer(2);

  // Regel 3: Ultra-korte nieuwskop zonder "..."
  const b0 = Array.isArray(data.bullets) && data.bullets[0] ? data.bullets[0] : null;
  const rawHead = b0
    ? (b0.lock_tekst && b0.lock_tekst.trim()) || fitWords(b0.tekst, 18)
    : fitWords(cleanKernzinText(data.kernzin), 22);
  const newsLine = b0 ? `${b0.tag}: ${rawHead}` : rawHead;
  const t3 = widget.addText(newsLine);
  t3.font = Font.mediumSystemFont(11);
  t3.textOpacity = 0.95;
  t3.lineLimit = 1;
  t3.minimumScaleFactor = 0.8;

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
  widget.setPadding(11, 12, 11, 12);
  const topSmall = widget.addStack();
  topSmall.layoutHorizontally();
  topSmall.centerAlignContent();
  const kicker = topSmall.addText(showTomorrowFocus ? "MORGEN" : "NOORDWIJK");
  kicker.font = Font.boldSystemFont(9);
  kicker.textColor = mutedText;
  topSmall.addSpacer();
  const sSym = SFSymbol.named(statusIconName);
  const sImg = topSmall.addImage(sSym.image);
  sImg.imageSize = new Size(11, 11);
  sImg.tintColor = statusColor;

  widget.addSpacer(4);

  const numRow = widget.addStack();
  numRow.layoutHorizontally();
  numRow.bottomAlignContent();
  const bigNum = numRow.addText(`${activeWindMin}-${activeWindMax}`);
  bigNum.font = Font.heavySystemFont(25);
  bigNum.textColor = whiteText;
  numRow.addSpacer(4);
  const unitTxt = numRow.addText(`kn ${activeDir}`);
  unitTxt.font = Font.boldSystemFont(11.5);
  unitTxt.textColor = accentBlue;

  const maat = widget.addText(activeLabel);
  maat.font = Font.semiboldSystemFont(11);
  maat.textColor = statusColor;
  maat.lineLimit = 1;

  widget.addSpacer(5);

  if (Array.isArray(activeWindHourly) && activeWindHourly.length > 1) {
    const chartImg = drawSparkline(activeWindHourly, activeGustHourly, 124, 24);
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

// MEDIUM & LARGE GEDEELDE HEADER (Datum + Getij + Golf + Temp in één strakke balk)
widget.setPadding(7, 12, 7, 12);

const topRow = widget.addStack();
topRow.layoutHorizontally();
topRow.centerAlignContent();

const kicker = topRow.addText("OCHTENDBULLETIN");
kicker.font = Font.boldSystemFont(8.5);
kicker.textColor = accentBlue;

topRow.addSpacer();

const tideHeader = compactTide(data.getij_kort);
const waveHeader = (activeGolf || "").split(" · ")[0];
const tempHeader = (activeTemp || "").split(" / ")[0];
const topMeta = [compactDateLabel(data.datum), tideHeader, waveHeader, tempHeader].filter(Boolean).join(" · ");
const dateTxt = topRow.addText(topMeta);
dateTxt.font = Font.mediumSystemFont(8.5);
dateTxt.textColor = mutedText;
dateTxt.lineLimit = 1;
dateTxt.minimumScaleFactor = 0.85;

widget.addSpacer(5);

// HOOFDBLOK: 2-KOLOMS BENTO (LINKS: VOLLEDIGE WIND/MORGEN CARD | RECHTS: 4 NIEUWSBULLETS)
const mainRow = widget.addStack();
mainRow.layoutHorizontally();
mainRow.topAlignContent();

// Linker kolom: Wind & Kite Command Card (Vandaag + Sparkline + Morgen)
const windCard = mainRow.addStack();
windCard.layoutVertically();
windCard.backgroundColor = cardBg;
windCard.borderColor = cardBorder;
windCard.borderWidth = 1;
windCard.cornerRadius = 10;
windCard.setPadding(5, 9, 5, 9);
windCard.size = new Size(112, 0);

const cardHead = windCard.addStack();
cardHead.layoutHorizontally();
cardHead.centerAlignContent();
const heroLabel = cardHead.addText(showTomorrowFocus ? "MORGEN" : "NOORDWIJK");
heroLabel.font = Font.boldSystemFont(7.5);
heroLabel.textColor = mutedText;
cardHead.addSpacer();
const heroSym = SFSymbol.named(statusIconName);
const heroImg = cardHead.addImage(heroSym.image);
heroImg.imageSize = new Size(9.5, 9.5);
heroImg.tintColor = statusColor;

const numStack = windCard.addStack();
numStack.layoutHorizontally();
numStack.bottomAlignContent();

const bigWind = numStack.addText(`${activeWindMin}-${activeWindMax}`);
bigWind.font = Font.heavySystemFont(20);
bigWind.textColor = whiteText;
bigWind.minimumScaleFactor = 0.8;

numStack.addSpacer(3);

const dirStack = numStack.addStack();
dirStack.layoutVertically();
const knTxt = dirStack.addText("kn");
knTxt.font = Font.mediumSystemFont(8);
knTxt.textColor = mutedText;
const dirTxt = dirStack.addText(activeDir);
dirTxt.font = Font.boldSystemFont(9.5);
dirTxt.textColor = accentBlue;

const kiteLine = windCard.addText(activeLabel);
kiteLine.font = Font.semiboldSystemFont(9.5);
kiteLine.textColor = statusColor;
kiteLine.lineLimit = 1;
kiteLine.minimumScaleFactor = 0.8;

if (Array.isArray(activeWindHourly) && activeWindHourly.length > 1) {
  windCard.addSpacer(3);
  const spark = drawSparkline(activeWindHourly, activeGustHourly, 94, 18);
  const sparkEl = windCard.addImage(spark);
  sparkEl.imageSize = new Size(94, 18);
}

const peakGust = Array.isArray(activeGustHourly) && activeGustHourly.length > 0
  ? Math.max(...activeGustHourly)
  : null;
if (peakGust !== null) {
  windCard.addSpacer(2);
  const gustTxt = windCard.addText(`Vlagen tot ${peakGust} kn`);
  gustTxt.font = Font.mediumSystemFont(8);
  gustTxt.textColor = mutedText;
  gustTxt.lineLimit = 1;
}

// Scheidingslijn + vooruitblik (Morgen overdag, Vandaag na 18:00)
if (data.morgen_wind_max !== undefined) {
  addDivider(windCard, 94, 3, 3);
  const secTitle = windCard.addText(showTomorrowFocus ? "VANDAAG" : "MORGEN");
  secTitle.font = Font.boldSystemFont(7.5);
  secTitle.textColor = mutedText;

  const secVal = showTomorrowFocus
    ? `${data.wind_kn_min ?? "-"}-${data.wind_kn_max ?? "-"} kn ${data.richting || ""} · ${todayLabel}`
    : `${data.morgen_wind_min ?? "-"}-${data.morgen_wind_max ?? "-"} kn ${data.morgen_richting || ""} · ${tomorrowLabel}`;
  const secTxt = windCard.addText(secVal);
  secTxt.font = Font.semiboldSystemFont(8.5);
  secTxt.textColor = bodyText;
  secTxt.lineLimit = 1;
  secTxt.minimumScaleFactor = 0.78;
}

mainRow.addSpacer(10);

// Rechter kolom: Scannable Nieuwsbullets (volledige hoogte, zonder Feitje-clutter!)
const newsCol = mainRow.addStack();
newsCol.layoutVertically();

const bullets = Array.isArray(data.bullets) ? data.bullets : [];

if (bullets.length > 0) {
  const count = Math.min(4, bullets.length);
  for (let i = 0; i < count; i++) {
    const b = bullets[i];
    const isAi = b.tag === "AI";
    const tagHex = isAi ? "#38bdf8" : "#fbbf24";
    addBulletRow(newsCol, b.tag, b.tekst, b.url, tagHex, isAi, 10.5, 2);
    if (i < count - 1) {
      newsCol.addSpacer(5);
    }
  }
} else {
  const fallbackTxt = newsCol.addText(cleanKernzinText(data.kernzin));
  fallbackTxt.font = Font.regularSystemFont(11);
  fallbackTxt.textColor = bodyText;
  fallbackTxt.lineLimit = 5;
}

// LARGE: EXTRA BLOK VOOR KERNZIN + GETIJ + FEITJE VAN DE DAG
if (family === "large") {
  widget.addSpacer(10);

  if (data.kernzin) {
    const kCard = widget.addStack();
    kCard.layoutVertically();
    kCard.backgroundColor = new Color("#ffffff", 0.08);
    kCard.borderColor = new Color("#ffffff", 0.16);
    kCard.borderWidth = 0.75;
    kCard.cornerRadius = 9;
    kCard.setPadding(8, 10, 8, 10);

    const kHead = kCard.addText("KERNZIN");
    kHead.font = Font.boldSystemFont(8.5);
    kHead.textColor = accentBlue;
    kCard.addSpacer(3);
    const kBody = kCard.addText(cleanKernzinText(data.kernzin));
    kBody.font = Font.mediumSystemFont(11.5);
    kBody.textColor = bodyText;
    kBody.lineLimit = 4;
  }

  if (data.feitje) {
    widget.addSpacer(8);
    const largeFact = widget.addStack();
    largeFact.layoutVertically();
    largeFact.backgroundColor = new Color("#ffffff", 0.08);
    largeFact.borderColor = new Color("#ffffff", 0.16);
    largeFact.borderWidth = 0.75;
    largeFact.cornerRadius = 9;
    largeFact.setPadding(8, 10, 8, 10);

    const factHead = largeFact.addStack();
    factHead.layoutHorizontally();
    factHead.centerAlignContent();
    const bulb = SFSymbol.named("lightbulb.fill");
    const bulbImg = factHead.addImage(bulb.image);
    bulbImg.imageSize = new Size(10, 10);
    bulbImg.tintColor = amberAccent;
    factHead.addSpacer(4);
    const factHeader = factHead.addText(`FEITJE · ${(data.feitje_categorie || "").toUpperCase()}`);
    factHeader.font = Font.boldSystemFont(9);
    factHeader.textColor = amberAccent;

    largeFact.addSpacer(4);
    const factBody = largeFact.addText(data.feitje);
    factBody.font = Font.regularSystemFont(11);
    factBody.textColor = bodyText;
    factBody.lineLimit = 5;
  }
}

widget.addSpacer();

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();