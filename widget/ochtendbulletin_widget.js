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
    kernzin: "Kan widget.json nog niet laden. Controleer je internetverbinding.",
    feitje_categorie: "Status",
    feitje: ""
  };
}

// 3. Bouw de maritieme widget op
const widget = new ListWidget();
widget.url = CLICK_URL;
widget.setPadding(12, 15, 12, 15);

const gradient = new LinearGradient();
gradient.locations = [0, 1];
gradient.colors = [
  new Color("#0f2942"),
  new Color("#091929")
];
widget.backgroundGradient = gradient;

const whiteText = new Color("#f8fafc");
const accentBlue = new Color("#38bdf8");
const bodyText = new Color("#e2e8f0");
const mutedText = new Color("#94a3b8");
const amberAccent = new Color("#fbbf24");
const goGreen = new Color("#34d399");

// Statuskleur voor de wind-badge op basis van kite_status ("go" | "maybe" | "no")
const status = data.kite_status || "no";
let badgeBg = new Color("#38bdf8", 0.14);
let statusDotColor = mutedText;
if (status === "go") {
  badgeBg = new Color("#10b981", 0.22);
  statusDotColor = goGreen;
} else if (status === "maybe") {
  badgeBg = new Color("#f59e0b", 0.22);
  statusDotColor = amberAccent;
}

// Bovenste rij: Kicker + Datum
const topRow = widget.addStack();
topRow.layoutHorizontally();
topRow.centerAlignContent();

const kicker = topRow.addText("OCHTENDBULLETIN");
kicker.font = Font.boldSystemFont(10);
kicker.textColor = accentBlue;

topRow.addSpacer();

const dateTxt = topRow.addText(data.datum || "");
dateTxt.font = Font.mediumSystemFont(10);
dateTxt.textColor = mutedText;
dateTxt.lineLimit = 1;

widget.addSpacer(5);

// Wind-badge voor Noordwijk met statusindicator
const windStack = widget.addStack();
windStack.layoutHorizontally();
windStack.centerAlignContent();
windStack.backgroundColor = badgeBg;
windStack.cornerRadius = 6;
windStack.setPadding(4, 8, 4, 8);

const dotTxt = windStack.addText("● ");
dotTxt.font = Font.boldSystemFont(9);
dotTxt.textColor = statusDotColor;

const windTxt = windStack.addText(`Noordwijk · ${data.wind || "-"}`);
windTxt.font = Font.semiboldSystemFont(11);
windTxt.textColor = whiteText;
windTxt.lineLimit = 1;
windTxt.minimumScaleFactor = 0.85;

widget.addSpacer(7);

// Kernzin van de dag (strip eventuele voorloop-dag/datum voor de zekerheid)
const cleanKernzin = (data.kernzin || "").replace(
  /^(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)(?:\s+\d{1,2}\s+[a-z]+(?:\s+\d{4})?)?\s*[:\-–—]\s*/i,
  ""
);
const kern = widget.addText(cleanKernzin);
kern.font = Font.regularSystemFont(12);
kern.textColor = bodyText;
kern.lineLimit = config.widgetFamily === "large" ? 6 : 5;
kern.minimumScaleFactor = 0.85;

// Extra blok voor de grote (Large) widget: Morgen vooruitblik + Feitje van de dag
if (config.widgetFamily === "large") {
  if (data.morgen_kort) {
    widget.addSpacer(10);
    const tomorrowHeader = widget.addText("VOORUITBLIK MORGEN");
    tomorrowHeader.font = Font.boldSystemFont(9.5);
    tomorrowHeader.textColor = accentBlue;
    widget.addSpacer(2);
    const tomorrowBody = widget.addText(data.morgen_kort);
    tomorrowBody.font = Font.mediumSystemFont(11.5);
    tomorrowBody.textColor = whiteText;
    tomorrowBody.lineLimit = 2;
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
    factBody.lineLimit = 6;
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