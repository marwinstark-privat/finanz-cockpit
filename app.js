// Oberflaeche. Texte aus Buchungen kommen nur ueber textContent auf die Seite.
(() => {
  const SPERRE_MS = 5 * 60 * 1000;
  const $ = (id) => document.getElementById(id);
  const ARTEN = { variabel: "Variabel (Alltag)", fix: "Fixkosten", einnahme: "Einnahme", sparen: "Sparen", umbuchung: "Umbuchung (eigenes Konto, Bargeld)", pruefen: "Noch unklar" };
  const TAKTE = { monatlich: "monatlich", vierteljaehrlich: "alle 3 Monate", halbjaehrlich: "halbjährlich", jaehrlich: "jährlich" };

  let welt = null, zustand = null, daten = null, freigaben = {}, stoerungen = [];
  let seite = "heute", monat = "", ziel = "", zuletztAktiv = Date.now();

  // ---------- Helfer ----------

  function h(art, eigenschaften, ...kinder) {
    const e = document.createElement(art);
    for (const [k, w] of Object.entries(eigenschaften || {})) {
      if (k.startsWith("on")) e.addEventListener(k.slice(2), w);
      else if (k in e && k !== "list") e[k] = w;
      else e.setAttribute(k, w);
    }
    e.append(...kinder.flat(2).filter((x) => x !== null && x !== undefined && x !== false));
    return e;
  }
  function s(art, eigenschaften, ...kinder) {
    const e = document.createElementNS("http://www.w3.org/2000/svg", art);
    for (const [k, w] of Object.entries(eigenschaften || {})) e.setAttribute(k, w);
    e.append(...kinder);
    return e;
  }
  const geld = (x) => x.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
  const rund = (x) => Math.sign(x) * Math.round(Math.abs(x)) || 0; // ab ,50 auf, auch im Minus
  const ganz = (x) => rund(x).toLocaleString("de-DE") + " €";
  const tag = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const datum = (t, jahr = true) => new Date(t + "T12:00:00").toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", ...(jahr && { year: "numeric" }) });
  const monatsname = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  const betrag = (x, text = geld(x)) => h("span", { className: x < 0 ? "rot" : "" }, text);
  const zeile = (links, rechts, klein) => h("div", { className: "zeile" }, h("span", null, links, klein && h("small", null, klein)), h("span", null, rechts));
  const karte = (...kinder) => h("section", { className: "karte" }, ...kinder);
  const name = (b) => b.name || "Ohne Namen";

  function zeige(...kinder) {
    $("inhalt").replaceChildren(...kinder.flat().filter(Boolean));
  }
  function dialog(...kinder) {
    $("dialog").replaceChildren(...kinder.flat().filter(Boolean), h("button", { className: "knopf zweit", type: "button", onclick: () => $("dialog").close() }, "Abbrechen"));
    if (!$("dialog").open) $("dialog").showModal();
  }
  function herunterladen(inhalt, dateiname) {
    const url = URL.createObjectURL(new Blob([inhalt], { type: "application/octet-stream" }));
    h("a", { href: url, download: dateiname }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  // ---------- Sperre ----------

  function sperren() {
    if (!welt && !zustand) return;
    Tresor.schliessen();
    welt = zustand = daten = null;
    freigaben = {};
    stoerungen = [];
    if ($("dialog").open) $("dialog").close();
    $("dialog").replaceChildren();
    $("leiste").hidden = true;
    anmelden();
  }
  const aktiv = () => { if (!abgelaufen()) zuletztAktiv = Date.now(); };
  function abgelaufen() {
    if (Date.now() - zuletztAktiv < SPERRE_MS) return false;
    sperren();
    return true;
  }
  for (const ereignis of ["pointerdown", "keydown", "scroll"]) addEventListener(ereignis, aktiv, { capture: true, passive: true });
  document.addEventListener("visibilitychange", abgelaufen);
  setInterval(abgelaufen, 5000);

  // ---------- Anmelden und Einrichten ----------

  const passwortFeld = (text, autocomplete) => h("label", null, h("span", null, text), h("input", { type: "password", autocomplete, required: true, minLength: autocomplete === "new-password" ? 10 : 1 }));

  function formular(knopftext, felder, absenden) {
    const meldung = h("p", { className: "rot", role: "alert" }), knopf = h("button", { className: "knopf" }, knopftext);
    return h("form", { onsubmit: async (e) => {
      e.preventDefault();
      knopf.disabled = true;
      knopf.textContent = "Einen Moment …";
      meldung.textContent = "";
      try { meldung.textContent = (await absenden(felder.map((f) => f.querySelector("input").value))) || ""; }
      catch (fehler) { meldung.textContent = "Das hat nicht geklappt: " + fehler.message; }
      knopf.disabled = false;
      knopf.textContent = knopftext;
    } }, ...felder, meldung, knopf);
  }

  function anmelden() {
    const feld = passwortFeld("App-Passwort", "current-password");
    zeige(h("h1", null, "Finanz-Cockpit"), formular("Öffnen", [feld], async ([passwort]) => {
      if (!(await Tresor.oeffnen(passwort))) return "Das Passwort stimmt nicht.";
      zuletztAktiv = Date.now();
      await laden();
    }));
    feld.querySelector("input").focus();
  }

  function einrichten() {
    const datei = h("input", { type: "file", accept: ".json,application/json,application/octet-stream" });
    const meldung = h("p", { className: "rot", role: "alert" });
    datei.addEventListener("change", async () => {
      try { Tresor.wiederherstellen(await datei.files[0].text()); anmelden(); }
      catch { meldung.textContent = "Das ist keine Sicherung aus dieser App."; }
    });
    zeige(h("h1", null, "Finanz-Cockpit einrichten"),
      h("p", null, "Wähle ein App-Passwort mit mindestens 10 Zeichen. Niemand kann es zurücksetzen: Ohne Passwort sind die Daten in dieser App verloren."),
      formular("Einrichten", [passwortFeld("App-Passwort", "new-password"), passwortFeld("Noch einmal", "new-password")], async ([a, b]) => {
        if (a !== b) return "Die beiden Passwörter sind verschieden.";
        await Tresor.einrichten(a);
        zuletztAktiv = Date.now();
        await laden();
      }),
      h("details", null, h("summary", null, "Ich habe eine Sicherung"), h("label", null, h("span", null, "Sicherungsdatei auswählen"), datei), meldung));
  }

  // Die Bank schickt nach der Freigabe hierher zurueck. Der Code gilt nur einmal und nur kurz.
  function freigabeZurueck() {
    const knopf = h("button", { className: "knopf", type: "button", onclick: async () => {
      await navigator.clipboard.writeText(location.href);
      knopf.textContent = "Kopiert";
    } }, "Adresse kopieren");
    zeige(h("h1", null, "Zurück von der Bank"), h("p", null, "Kopiere die Adresse und füge sie auf dem Mac im Terminal ein. Bitte nirgendwo sonst einfügen."),
      knopf, h("a", { href: "./" }, "Zur App"));
  }

  // ---------- Daten ----------

  async function laden() {
    zustand = await Tresor.zustandLesen();
    let pakete;
    try {
      const liste = await hole("daten/liste.json");
      pakete = await Promise.all(liste.map(async (datei) => Tresor.paketOeffnen(await hole("daten/" + datei))));
    } catch (fehler) {
      return ohneDaten(fehler);
    }
    pakete.sort((a, b) => (a.erstellt < b.erstellt ? -1 : 1));
    for (const p of pakete) Object.assign(freigaben, p.freigaben);
    stoerungen = pakete[pakete.length - 1]?.fehler || [];
    if (!zustand) {
      zustand = { regeln: [], beendet: [], geplant: [], budget: [], ...pakete.find((p) => p.startregeln)?.startregeln };
      if (!zustand.budget.length) zustand.budget.push({ ab: tag(), betrag: 25 });
      await Tresor.zustandSpeichern(zustand);
    }
    zustand.eintraege = zustand.eintraege || [];
    navigator.storage?.persist?.(); // Der Browser soll die Eintraege nicht von selbst loeschen
    welt = Auswerten.laden(pakete.flatMap((p) => p.abrufe));
    monat = tag().slice(0, 7);
    ziel = Rechnen.plusMonate(tag(), 1, 31);
    $("leiste").hidden = false;
    rechnen();
  }
  async function hole(pfad) {
    const antwort = await fetch(pfad, { cache: "no-cache" });
    if (!antwort.ok) throw new Error("keine Datei");
    return antwort.json();
  }

  function ohneDaten(fehler) {
    const nochKeine = fehler.message === "keine Datei";
    zeige(h("h1", null, nochKeine ? "Noch keine Daten" : "Daten passen nicht"),
      h("p", null, nochKeine
        ? "Die App ist eingerichtet. Lade jetzt den öffentlichen Schlüssel herunter. Damit werden deine Bankdaten für diese App verschlüsselt."
        : "Die Daten lassen sich mit diesem Gerät nicht öffnen. Vermutlich wurden sie für einen anderen Schlüssel verschlüsselt. Lade den öffentlichen Schlüssel dieses Geräts herunter und verschlüssele neu."),
      h("p", { className: "leise" }, "Der öffentliche Schlüssel ist nicht geheim. Er kann nur zuschließen, nicht aufschließen."),
      h("button", { className: "knopf", onclick: schluesselLaden }, "Öffentlichen Schlüssel herunterladen"),
      h("button", { className: "knopf zweit", onclick: laden }, "Erneut versuchen"));
  }
  const schluesselLaden = () => herunterladen(Tresor.oeffentlich(), "finanz-cockpit-schluessel.pub.pem");

  function rechnen() {
    daten = Auswerten.einordnen(welt, zustand, tag());
    zeichnen();
  }
  async function aendern(tun) {
    tun(zustand);
    await Tresor.zustandSpeichern(zustand);
    if ($("dialog").open) $("dialog").close();
    const hoehe = scrollY;
    rechnen();
    scrollTo(0, hoehe);
  }

  // ---------- Buchungen zuordnen ----------

  function buchungsZeile(b) {
    const art = b.art === "variabel" ? b.kategorie : ARTEN[b.art].split(" (")[0];
    return h("button", { className: "zeile", type: "button", onclick: () => zuordnen(b) },
      h("span", null, name(b), h("small", null, `${datum(b.kauftag, false)} · ${b.bank} · ${art}`)), h("span", null, geld(b.betrag)));
  }
  const eintragZeile = (b) => h("button", { className: "zeile", type: "button", onclick: () => eintragen(b.eintrag) },
    h("span", null, name(b), h("small", null, `${datum(b.kauftag, false)} · ${b.kategorie}${b.eintrag.bar ? " · bar" : ""}`)), h("span", null, geld(b.betrag)));
  function buchungsListe(liste, anzahl = 40) {
    const kasten = h("div");
    const mehr = (bis) => kasten.replaceChildren(...liste.slice(0, bis).map((b) => (b.eintrag ? eintragZeile(b) : buchungsZeile(b))),
      ...(liste.length > bis ? [h("button", { className: "knopf zweit", type: "button", onclick: () => mehr(bis + 100) }, `Weitere anzeigen (${liste.length - bis})`)] : []));
    mehr(anzahl);
    return kasten;
  }

  function zuordnen(b) {
    const auswahl = (text, eintraege, gewaehlt) => {
      const feld = h("select", null, ...eintraege.map(([wert, was]) => h("option", { value: wert, selected: wert === gewaehlt }, was)));
      return [feld, h("label", null, h("span", null, text), feld)];
    };
    const [art, artLabel] = auswahl("Was ist das?", Object.entries(ARTEN), b.art);
    const [kat, katLabel] = auswahl("Kategorie", Auswerten.kategorien.map((k) => [k, k]), b.kategorie);
    const gilt = [["eine", "Nur für diese Buchung"], b.name && ["alle", `Für alle von „${b.name}“`], ["betrag", `Für alle mit genau ${geld(b.betrag)} bei ${b.bank}`]].filter(Boolean);
    const [fuer, fuerLabel] = auswahl("Gilt für", gilt, "eine");
    const einmalig = h("input", { type: "checkbox", checked: b.einmalig });
    const titel = h("input", { type: "text", maxLength: 60, placeholder: "z. B. Geschenk" });
    const zeigeKat = () => { katLabel.hidden = art.value !== "variabel"; };
    art.addEventListener("change", zeigeKat);
    zeigeKat();
    dialog(h("h2", null, name(b)), h("p", null, `${geld(b.betrag)} am ${datum(b.kauftag)}, ${b.bank}`),
      b.text && h("p", { className: "leise" }, b.text.slice(0, 160)), h("p", { className: "leise" }, "Bisher: " + b.grund),
      b.betrag > 0 && h("p", { className: "leise" }, "„Variabel“ bei einem Eingang heißt: Geld zurück, z. B. Erstattung oder Schulden. Fürs Tagesbudget trägst du das bei „Heute“ selbst ein."),
      artLabel, katLabel, fuerLabel, !b.name && h("label", null, h("span", null, "Name (freiwillig)"), titel),
      h("label", { className: "haken" }, einmalig, h("span", null, "Einmalig, nicht in den Trend einrechnen")),
      h("button", { className: "knopf", type: "button", onclick: () => aendern((z) => {
        const regel = { art: art.value, einmalig: einmalig.checked };
        if (art.value === "variabel") regel.kategorie = kat.value;
        if (titel.value.trim()) regel.titel = titel.value.trim();
        if (fuer.value === "alle") regel.name = b.name;
        else Object.assign(regel, { bank: b.bank, betrag: b.betrag }, fuer.value === "eine" && { datum: b.datum }, fuer.value === "eine" && b.grund !== "deine Regel" && b.name && b.name !== "Round-up" && { name: b.name });
        z.regeln.unshift(regel);
      }) }, "Speichern"));
  }

  // ---------- Bargeld ----------

  const betragsFeld = (wert) => h("input", { type: "text", inputMode: "decimal", autocomplete: "off", placeholder: "0,00", required: true, pattern: "\\s*\\d{1,5}([.,]\\d{1,2})?\\s*", title: "Zum Beispiel 4,50", value: wert ?? "" });
  const betragLesen = (feld) => Number(feld.value.trim().replace(",", "."));

  function bargeldAendern() {
    const bar = Rechnen.bargeld(daten, tag()), wert = betragsFeld();
    const was = h("select", null, ...[["neu", "So viel habe ich jetzt insgesamt"], ["plus", "Dazugekommen"], ["minus", "Weggegangen"]].map(([k, text]) => h("option", { value: k }, text)));
    dialog(h("form", { onsubmit: (e) => {
      e.preventDefault();
      const zahl = betragLesen(wert), jetzt = { zeit: new Date().toISOString(), tag: tag() };
      aendern((z) => {
        if (!bar || was.value === "neu") z.bargeld = { ...jetzt, betrag: zahl, korrekturen: [] };
        else z.bargeld.korrekturen.push({ ...jetzt, betrag: was.value === "plus" ? zahl : -zahl });
      });
    } },
      h("h2", null, bar ? "Bargeld ändern" : "Bargeld eintragen"),
      bar ? h("p", null, "Aktuell: ", h("strong", null, geld(bar.stand))) : h("p", null, "Zähl einmal, wie viel Bargeld du gerade hast."),
      bar && h("label", null, h("span", null, "Was hat sich geändert?"), was),
      h("label", null, h("span", null, "Betrag in Euro"), wert),
      h("p", { className: "leise" }, "Das ändert nicht dein Tagesbudget. Ausgaben trägst du über „Ausgabe eintragen“ ein, mit dem Haken „Bar“."),
      h("button", { className: "knopf" }, "Speichern")),
      bar && h("details", null, h("summary", null, `Seit dem Zählen am ${datum(daten.bargeld.tag)} (${bar.bewegungen.length})`), zeile("Gezählt", geld(daten.bargeld.betrag)), ...bar.bewegungen.map((x) => zeile(x.name, geld(x.betrag), datum(x.tag)))));
    wert.focus();
  }
  function bargeldZeile() {
    const bar = Rechnen.bargeld(daten, tag());
    return h("button", { className: "zeile", type: "button", onclick: bargeldAendern },
      h("span", null, "Bargeld", h("small", null, bar ? "antippen zum Ändern" : "noch nicht eingetragen, antippen")), h("span", null, bar ? betrag(bar.stand) : "eintragen ›"));
  }

  // ---------- Eigene Eintraege ----------

  function eintragen(alt) {
    const wert = betragsFeld(alt && Math.abs(alt.betrag).toFixed(2).replace(".", ","));
    const notiz = h("input", { type: "text", maxLength: 60, autocomplete: "off", placeholder: "z. B. Mittagessen", value: alt?.notiz || "" });
    const kat = h("select", null, ...Auswerten.kategorien.map((k) => h("option", { value: k, selected: k === (alt?.kategorie || "Sonstiges") }, k)));
    const wann = h("input", { type: "date", required: true, min: Rechnen.beginn(daten), max: tag(), value: alt?.tag || tag() });
    const zurueck = h("input", { type: "checkbox", checked: alt?.betrag > 0 }), einmalig = h("input", { type: "checkbox", checked: Boolean(alt?.einmalig) }), bar = h("input", { type: "checkbox", checked: Boolean(alt?.bar) });
    const loeschen = h("button", { className: "knopf zweit", type: "button", onclick: () => {
      if (loeschen.textContent === "Löschen") loeschen.textContent = "Wirklich löschen?";
      else aendern((z) => { z.eintraege = z.eintraege.filter((e) => e.id !== alt.id); });
    } }, "Löschen");
    dialog(h("form", { onsubmit: (e) => {
      e.preventDefault();
      const zahl = betragLesen(wert);
      if (!zahl) { wert.value = ""; wert.reportValidity(); return; }
      const neu = { id: alt?.id || crypto.randomUUID(), tag: wann.value, betrag: zurueck.checked ? zahl : -zahl, notiz: notiz.value.trim(), kategorie: kat.value, einmalig: einmalig.checked, bar: bar.checked, angelegt: alt ? alt.angelegt : new Date().toISOString() };
      aendern((z) => { z.eintraege = [...z.eintraege.filter((x) => x.id !== neu.id), neu]; });
    } },
      h("h2", null, alt ? "Eintrag ändern" : "Ausgabe eintragen"),
      h("label", null, h("span", null, "Betrag in Euro"), wert), h("label", null, h("span", null, "Notiz (freiwillig)"), notiz),
      h("label", null, h("span", null, "Kategorie"), kat), h("label", null, h("span", null, "Datum"), wann),
      h("label", { className: "haken" }, bar, h("span", null, "Bar (ändert auch dein Bargeld)")),
      h("label", { className: "haken" }, zurueck, h("span", null, "Geld zurück (erhöht das Guthaben)")),
      h("label", { className: "haken" }, einmalig, h("span", null, "Einmalig, nicht in den Trend einrechnen")),
      h("button", { className: "knopf" }, "Speichern")), alt && loeschen);
    wert.focus();
  }

  // ---------- Stand der Bankdaten ----------

  const GRUENDE = {
    freigabe: ["Freigabe abgelaufen", "Bitte auf dem Mac erneuern, sonst kommen keine neuen Buchungen."],
    limit: ["Abruf-Limit erreicht", "Die Bank erlaubt heute keine weiteren Abrufe. Morgen geht es von selbst weiter."],
    bank: ["Abruf hat nicht geklappt", "Die Bank war nicht erreichbar. Der Mac versucht es von selbst noch einmal, spätestens morgen."],
    schluessel: ["Bank-Schlüssel nicht gefunden", "Der Mac kommt nicht an die Schlüsseldatei in Google Drive. Läuft Google Drive, und ist die Datei offline verfügbar?"],
    anmeldung: ["Anmeldung bei Enable Banking klappt nicht", "Der Mac versucht es von selbst noch einmal. Bleibt die Meldung, bitte auf dem Mac nachsehen."],
  };
  const warnung = (titel, text) => h("section", { className: "karte warnung", role: "status" }, h("strong", null, titel), h("p", { className: "leise" }, text));
  function alter(zeit) {
    const d = new Date(zeit), uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
    const tage = Math.round((Date.parse(tag()) - Date.parse(tag(d))) / 86400000);
    return [tage, `${tage <= 0 ? "heute" : tage === 1 ? "gestern" : `vor ${tage} Tagen`}, ${tage > 1 ? datum(tag(d)) + ", " : ""}${uhr} Uhr`];
  }
  function warnungen() {
    const rest = Object.entries(freigaben).map(([bank, bis]) => [bank, Math.floor((Date.parse(bis) - Date.now()) / 86400000)]);
    const abgelaufen = new Set([...rest.filter(([, t]) => t < 0).map(([bank]) => bank), ...stoerungen.filter((x) => x.grund === "freigabe").map((x) => x.bank)]);
    const aeltester = Math.max(...daten.konten.map((k) => alter(k.abgerufen)[0]));
    return [
      ...[...abgelaufen].map((bank) => warnung(`${bank}: ${GRUENDE.freigabe[0]}`, GRUENDE.freigabe[1])),
      ...rest.filter(([bank, t]) => t >= 0 && t <= 14 && !abgelaufen.has(bank)).map(([bank, t]) => warnung(`Freigabe für ${bank} endet ${t === 0 ? "heute" : t === 1 ? "morgen" : `in ${t} Tagen`}`, "Bitte auf dem Mac erneuern, sonst kommen keine neuen Buchungen.")),
      ...stoerungen.filter((x) => x.grund !== "freigabe").map((x) => { const [titel, text] = GRUENDE[x.grund] || GRUENDE.bank; return warnung((x.bank ? x.bank + ": " : "") + titel, text); }),
      ...(aeltester >= 2 && !stoerungen.length && !abgelaufen.size ? [warnung(`Bankdaten sind ${aeltester} Tage alt`, "Der Mac war seitdem zugeklappt, aus oder ohne Internet. Aufklappen reicht, dann holt er den Abruf nach.")] : []),
    ];
  }
  function standZeile() {
    const konten = [...daten.konten].sort((a, b) => (a.abgerufen < b.abgerufen ? -1 : 1)), jeBank = new Map(konten.map((k) => [k.bank, alter(k.abgerufen)]));
    const gleich = new Set([...jeBank.values()].map(([t]) => t)).size === 1;
    return h("p", { className: "leise" }, "Stand der Bankdaten: " + (gleich ? alter(konten[0].abgerufen)[1] : [...jeBank].map(([bank, [, text]]) => `${bank} ${text}`).join(" · ")));
  }

  // ---------- 1. Heute ----------

  function heute() {
    const t = tag(), b = Rechnen.budget(daten, t), v = Rechnen.verfuegbar(daten, t);
    const meine = Rechnen.variable(daten).filter((x) => x.eintrag).reverse().sort((x, y) => (x.kauftag < y.kauftag ? 1 : x.kauftag > y.kauftag ? -1 : 0));
    const liste = meine.filter((x) => x.kauftag === t), frueher = meine.filter((x) => x.kauftag !== t);
    return [
      ...warnungen(),
      h("section", { className: "held" }, h("h1", null, "Variables Guthaben"),
        h("div", { className: "gross" + (rund(b.guthaben) < 0 ? " rot" : "") }, ganz(b.guthaben)),
        h("p", { className: "leise" }, `${geld(b.tagesbetrag)} kommen jeden Tag dazu`),
        h("button", { className: "knopf", type: "button", onclick: () => eintragen() }, "Ausgabe eintragen")),
      h("div", { className: "paar" },
        karte(h("div", { className: "leise" }, "Verfügbares Geld"), h("div", { className: "zahl" }, betrag(v.geld))),
        karte(h("div", { className: "leise" }, "Heute ausgegeben"), h("div", { className: "zahl" }, geld(b.heuteAusgegeben)))),
      h("h2", null, "Heute eingetragen"), karte(liste.length ? buchungsListe(liste) : h("p", { className: "leise" }, "Heute noch nichts eingetragen.")),
      frueher.length > 0 && h("details", { className: "karte" }, h("summary", null, `Frühere Einträge (${frueher.length})`), buchungsListe(frueher)),
      h("h2", null, "Konten und Bargeld"),
      karte(...daten.konten.filter((k) => k.saldo || k.vorgemerkt).map((k) => zeile(k.bank, betrag(k.saldo + k.vorgemerkt), k.name)), bargeldZeile(),
        v.dispo > 0 && zeile("Dispo-Rahmen", geld(v.dispo), "geliehenes Geld, oben nicht mitgezählt")),
      standZeile(),
    ];
  }

  // ---------- 2. Monat ----------

  function monatsseite() {
    const m = Rechnen.monat(daten, monat), imMonat = [...daten.buchungen].reverse().filter((b) => b.datum.startsWith(monat));
    const wechsel = (n) => () => { monat = Rechnen.plusMonate(monat + "-01", n, 1).slice(0, 7); zeichnen(); };
    const kategorien = new Map();
    for (const b of Rechnen.variable(daten).filter((x) => x.datum.startsWith(monat)).reverse()) if (b.art === "variabel") kategorien.set(b.kategorie, [...(kategorien.get(b.kategorie) || []), b]);
    const summen = [...kategorien].map(([k, liste]) => [k, -liste.reduce((x, b) => x + b.betrag, 0), liste]).sort((a, b) => b[1] - a[1]);
    const groesste = Math.max(...summen.map((x) => x[1]), 1);
    return [
      h("div", { className: "wahl" }, h("button", { type: "button", ariaLabel: "Vorheriger Monat", disabled: monat <= daten.buchungen[0]?.datum.slice(0, 7), onclick: wechsel(-1) }, "‹"),
        h("h1", null, monatsname(monat)), h("button", { type: "button", ariaLabel: "Nächster Monat", disabled: monat >= tag().slice(0, 7), onclick: wechsel(1) }, "›")),
      karte(zeile("Einnahmen", geld(m.einnahmen)), zeile("Fixkosten", geld(m.fix)), zeile("Variabel", geld(m.variabel)), zeile("Sparen", geld(m.sparen)),
        m.pruefen !== 0 && zeile("Noch unklar", geld(m.pruefen)), h("div", { className: "zeile summe" }, h("span", null, "Übrig"), betrag(m.uebrig)),
        m.bar > 0 && zeile("Dazu bar erhalten", geld(m.bar), "geplant, taucht auf keinem Konto auf"),
        m.offen !== 0 && zeile("Noch nicht zugeordnet", geld(m.offen), "nicht eingerechnet, bitte unter „Regeln“ zuordnen")),
      h("h2", null, "Variable Ausgaben nach Kategorie"),
      karte(summen.length ? summen.map(([k, summe, liste]) => {
        const balken = h("div", { className: "balken" });
        balken.style.width = Math.max(summe, 0) / groesste * 100 + "%";
        return h("details", null, h("summary", { className: "kategorie" }, h("div", null, h("div", { className: "zeile" }, h("span", null, k), h("span", null, geld(summe))), summe > 0 && balken)), buchungsListe(liste));
      }) : h("p", { className: "leise" }, "Keine variablen Ausgaben in diesem Monat.")),
      h("details", { className: "karte" }, h("summary", null, `Alle Bankbuchungen (${imMonat.length})`), buchungsListe(imMonat)),
      h("p", { className: "leise" }, `Variabel: ab ${datum(Rechnen.beginn(daten))} deine eigenen Einträge, davor die Bankbuchungen. Abgehobenes Bargeld zählt nicht als Ausgabe.`),
    ];
  }

  // ---------- 3. Prognose ----------

  function prognose() {
    const t = tag(), a = Rechnen.prognose(daten, t, ziel, "budget"), b = Rechnen.prognose(daten, t, ziel, "trend");
    const eingabe = h("input", { type: "date", value: ziel, min: Rechnen.plusTage(t, 1), max: Rechnen.plusMonate(t, 24, 28), onchange: (e) => {
      if (e.target.value && e.target.checkValidity()) { ziel = e.target.value; zeichnen(); } else e.target.reportValidity();
    } });
    const variante = (klasse, titel, klein, p) => karte(h("div", null, h("span", { className: "strich " + klasse }), titel), h("div", { className: "zahl" }, betrag(p.stand, ganz(p.stand))),
      h("p", { className: "leise" }, klein), h("div", { className: "leise" }, `Tiefster Punkt: ${ganz(p.tiefster.stand)} am ${datum(p.tiefster.tag)}`));
    const enden = a.verlauf.map((x, i) => [x, b.verlauf[i]]).filter(([x], i, alle) => i === alle.length - 1 || x.tag.slice(0, 7) !== alle[i + 1][0].tag.slice(0, 7));
    const naechste = Rechnen.termine(daten, t, ziel);
    return [
      h("h1", null, "Prognose"), h("label", null, h("span", null, "Geld am"), eingabe),
      h("div", { className: "paar" }, variante("r1", "Budget eingehalten", "Du gibst genau dein Tagesbudget aus.", a), variante("r2", "Wie zuletzt", `Trend der letzten 30 Tage: ${geld(b.trendProTag)} am Tag.`, b)),
      karte(h("div", { className: "legende" }, h("span", null, h("span", { className: "strich r1" }), "Budget eingehalten"), h("span", null, h("span", { className: "strich r2" }), "Wie zuletzt")), kurve(a.verlauf, b.verlauf)),
      h("details", { className: "karte" }, h("summary", null, "Als Tabelle"), h("table", null, h("thead", null, h("tr", null, h("th", null, "Am"), h("th", null, "Budget"), h("th", null, "Wie zuletzt"))),
        h("tbody", null, ...enden.map(([x, y]) => h("tr", null, h("td", null, datum(x.tag)), h("td", null, ganz(x.stand)), h("td", null, ganz(y.stand))))))),
      h("details", { className: "karte" }, h("summary", null, `Eingerechnete Zahlungen (${naechste.length})`), ...naechste.slice(0, 80).map((x) => zeile(x.name, geld(x.betrag / 100), datum(x.tag)))),
      h("p", { className: "leise" }, daten.bargeld ? "Alle Konten und dein Bargeld zusammen, ohne Dispo-Rahmen." : "Alle Konten zusammen, ohne Dispo-Rahmen. Bargeld ist nicht eingerechnet."),
    ];
  }

  function kurve(a, b) {
    const B = 340, H = 210, links = 52, rechts = 10, oben = 10, unten = 24, n = a.length - 1;
    const alle = [...a, ...b].map((p) => p.stand), roh = [Math.min(0, ...alle), Math.max(0, ...alle)];
    const grob = (roh[1] - roh[0]) / 4 || 1, zehner = 10 ** Math.floor(Math.log10(grob)), schritt = [1, 2, 5, 10].map((x) => x * zehner).find((x) => x >= grob);
    const tief = Math.floor(roh[0] / schritt) * schritt, hoch = Math.max(Math.ceil(roh[1] / schritt) * schritt, tief + schritt);
    const x = (i) => links + (B - links - rechts) * i / n, y = (w) => oben + (H - oben - unten) * (hoch - w) / (hoch - tief);
    const weg = (p) => p.map((q, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(q.stand).toFixed(1)).join("");
    const bild = s("svg", { viewBox: `0 0 ${B} ${H}`, role: "img", tabindex: "0", "aria-label": `Verlauf bis ${datum(a[n].tag)}: Budget eingehalten ${ganz(a[n].stand)}, wie zuletzt ${ganz(b[n].stand)}. Mit den Pfeiltasten ablesen.` });
    for (let w = tief; w <= hoch + schritt / 2; w += schritt) {
      const text = s("text", { x: links - 8, y: y(w) + 4, "text-anchor": "end" });
      text.textContent = Math.round(w).toLocaleString("de-DE");
      bild.append(s("line", { x1: links, x2: B - rechts, y1: y(w), y2: y(w), class: Math.abs(w) < schritt / 2 ? "null" : "gitter" }), text);
    }
    for (const [i, anker] of [[0, "start"], [n, "end"]]) {
      const text = s("text", { x: x(i), y: H - 6, "text-anchor": anker });
      text.textContent = datum(a[i].tag);
      bild.append(text);
    }
    const faden = s("line", { y1: oben, y2: H - unten, class: "faden" }), p1 = s("circle", { r: 4, class: "p1" }), p2 = s("circle", { r: 4, class: "p2" });
    bild.append(faden, s("path", { d: weg(a), class: "l1" }), s("path", { d: weg(b), class: "l2" }), p1, p2);
    const ablesen = h("div", { className: "ablesen", ariaLive: "polite" });
    let stelle = n;
    const setze = (i) => {
      stelle = Math.max(0, Math.min(n, i));
      for (const [punkt, p] of [[p1, a], [p2, b]]) { punkt.setAttribute("cx", x(stelle)); punkt.setAttribute("cy", y(p[stelle].stand)); }
      faden.setAttribute("x1", x(stelle)); faden.setAttribute("x2", x(stelle));
      ablesen.replaceChildren(h("div", { className: "leise" }, datum(a[stelle].tag)), h("div", null, h("span", { className: "strich r1" }), h("strong", null, ganz(a[stelle].stand)), " Budget eingehalten"),
        h("div", null, h("span", { className: "strich r2" }), h("strong", null, ganz(b[stelle].stand)), " Wie zuletzt"));
    };
    const zeiger = (e) => { const r = bild.getBoundingClientRect(); setze(Math.round(((e.clientX - r.left) / r.width * B - links) / (B - links - rechts) * n)); };
    bild.addEventListener("pointermove", zeiger);
    bild.addEventListener("pointerdown", zeiger);
    bild.addEventListener("keydown", (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); setze(stelle + d); } });
    setze(n);
    return h("div", null, bild, ablesen);
  }

  // ---------- 4. Regeln ----------

  function regeln() {
    const ab90 = Rechnen.plusTage(tag(), -90);
    const unklar = [...daten.buchungen].reverse().filter((b) => b.art === "pruefen"), neu = unklar.filter((b) => b.datum >= ab90);
    const reihen = (arten) => daten.reihen.filter((r) => arten.includes(r.art) && !r.ohneName && (r.takt !== "jaehrlich" || r.bestaetigt)).sort((a, b) => a.betrag - b.betrag);
    const laufend = (arten) => reihen(arten).filter((r) => r.status !== "beendet");
    const reihe = (r) => h("button", { className: "zeile", type: "button", onclick: () => reiheBearbeiten(r) },
      h("span", null, r.name, h("small", null, `${TAKTE[r.takt]} · ${r.status === "ueberfaellig" ? "überfällig, zuletzt " + datum(r.letzte) : r.status === "beendet" ? "beendet, zuletzt " + datum(r.letzte) : "nächstes Mal etwa " + datum(r.naechste)}`)), h("span", null, geld(r.betrag)));
    const proMonat = laufend(["fix"]).reduce((x, r) => x + r.betrag / r.monate, 0);
    const beendet = reihen(["fix", "einnahme", "sparen", "umbuchung"]).filter((r) => r.status === "beendet");
    const stufen = [...zustand.budget].sort((a, b) => (a.ab < b.ab ? 1 : -1));
    return [
      h("h1", null, "Regeln"),
      h("h2", null, `Prüfen (${neu.length})`),
      karte(neu.length ? h("p", { className: "leise" }, "Tippe eine Buchung an und sag, was es war. Die App merkt sich das.") : h("p", { className: "leise" }, "Alles zugeordnet."), neu.length > 0 && buchungsListe(neu),
        unklar.length > neu.length && h("details", null, h("summary", null, `Älter als 90 Tage (${unklar.length - neu.length})`), buchungsListe(unklar.slice(neu.length)))),
      h("h2", null, "Tagesbudget"),
      karte(stufen.map((x) => h("div", { className: "zeile" }, h("span", null, `${geld(x.betrag)} pro Tag`, h("small", null, "ab " + datum(x.ab))), stufen.length > 1 ? h("button", { className: "knopf zweit", type: "button", onclick: () => aendern((z) => { z.budget = z.budget.filter((y) => y.ab !== x.ab); }) }, "Löschen") : "")),
        h("button", { className: "knopf", type: "button", onclick: budgetAendern }, "Betrag ändern")),
      h("h2", null, "Fixe Einnahmen und Ausgaben"), karte(fixTabelle()),
      h("h2", null, "Fixkosten"), karte(laufend(["fix"]).map(reihe), h("div", { className: "zeile summe" }, h("span", null, "Umgerechnet pro Monat"), h("span", null, geld(proMonat)))),
      h("h2", null, "Regelmäßige Einnahmen"), karte(laufend(["einnahme"]).map(reihe), zustand.geplant.filter((g) => g.bar).map((g) => zeile(g.titel, geld(g.betrag), `bar, am ${g.tag}. des Monats`))),
      h("h2", null, "Sparen"), karte(laufend(["sparen", "umbuchung"]).map(reihe), zustand.geplant.filter((g) => !g.bar).map((g) => zeile(g.titel, geld(g.betrag), `am ${g.tag}. des Monats`))),
      beendet.length > 0 && h("details", { className: "karte" }, h("summary", null, `Beendet (${beendet.length})`), beendet.map(reihe)),
      h("details", { className: "karte" }, h("summary", null, `Meine Zuordnungen (${zustand.regeln.length})`), zustand.regeln.map((r) => h("div", { className: "zeile" },
        h("span", null, r.titel || r.name || r.text || geld(r.betrag), h("small", null, [ARTEN[r.art].split(" (")[0], r.kategorie, r.betrag !== undefined && geld(r.betrag), r.datum && datum(r.datum)].filter(Boolean).join(" · "))),
        h("button", { className: "knopf zweit", type: "button", onclick: () => dialog(h("h2", null, "Zuordnung löschen?"), h("p", null, "Die App ordnet die Buchungen dann wieder selbst ein."), h("button", { className: "knopf", type: "button", onclick: () => aendern((z) => { z.regeln = z.regeln.filter((y) => y !== r); }) }, "Löschen")) }, "Löschen")))),
      h("h2", null, "Sicherung"), karte(h("p", null, "Deine Einträge, Regeln und der Schlüssel liegen nur auf diesem Gerät. Speichere regelmäßig eine Sicherung, damit bei Verlust oder Handywechsel nichts verloren geht. Sie ist mit deinem App-Passwort verschlüsselt."),
        h("button", { className: "knopf", type: "button", onclick: () => herunterladen(Tresor.sicherung(), `finanz-cockpit-sicherung-${tag()}.json`) }, "Sicherung speichern"),
        h("button", { className: "knopf zweit", type: "button", onclick: schluesselLaden }, "Öffentlichen Schlüssel herunterladen"),
        h("button", { className: "knopf zweit", type: "button", onclick: sperren }, "Jetzt sperren")),
    ];
  }

  function fixTabelle() {
    const f = Rechnen.fixMonat(daten), positiv = (x) => geld(Math.abs(x));
    const posten = (x, spalte) => h("tr", null, h("td", null, x.name, (x.bar || x.monate > 1) && h("small", null, x.bar ? "bar" : `alle ${x.monate} Monate, umgerechnet`)),
      h("td", null, spalte === 1 ? geld(x.betrag) : ""), h("td", null, spalte === 2 ? geld(-x.betrag) : ""));
    const ergebnis = (text, wert) => h("tr", { className: "summe" }, h("td", null, text), h("td", { colSpan: 2 }, betrag(wert)));
    return h("table", { className: "gegenueber" }, h("thead", null, h("tr", null, h("th", null, "Pro Monat"), h("th", null, "Einnahmen"), h("th", null, "Ausgaben"))),
      h("tbody", null, f.einnahmen.map((x) => posten(x, 1)), f.ausgaben.map((x) => posten(x, 2)),
        h("tr", { className: "summe" }, h("td", null, "Summe"), h("td", null, positiv(f.summen.einnahmen)), h("td", null, positiv(f.summen.ausgaben))),
        ergebnis("Bleibt", f.summen.bleibt),
        f.summen.sparen !== 0 && [h("tr", null, h("td", null, "Regelmäßiges Sparen"), h("td", null, ""), h("td", null, geld(-f.summen.sparen))), ergebnis("Bleibt nach Sparen", f.summen.nachSparen)]));
  }

  function budgetAendern() {
    const wert = h("input", { type: "number", min: 0, max: 1000, step: "0.01", required: true, inputMode: "decimal" }), ab = h("input", { type: "date", value: Rechnen.plusTage(tag(), 1), required: true });
    dialog(h("form", { onsubmit: (e) => { e.preventDefault(); aendern((z) => { z.budget = [...z.budget.filter((x) => x.ab !== ab.value), { ab: ab.value, betrag: Number(wert.value) }]; }); } },
      h("h2", null, "Tagesbetrag ändern"), h("label", null, h("span", null, "Euro pro Tag"), wert), h("label", null, h("span", null, "Gilt ab"), ab),
      h("p", { className: "leise" }, "Tage davor behalten ihren alten Betrag."), h("button", { className: "knopf" }, "Speichern")));
  }

  function reiheBearbeiten(r) {
    const eintrag = zustand.beendet.find((e) => r.name.toLowerCase().includes(e.name.toLowerCase()) && r.letzte <= e.seit);
    dialog(h("h2", null, r.name), h("p", null, `${geld(r.betrag)} ${TAKTE[r.takt]}, zuletzt am ${datum(r.letzte)}, ${r.anzahl} Buchungen.`),
      eintrag ? h("button", { className: "knopf", type: "button", onclick: () => aendern((z) => { z.beendet = z.beendet.filter((e) => e !== eintrag); }) }, "Läuft doch weiter")
        : r.status !== "beendet" && h("button", { className: "knopf", type: "button", onclick: () => aendern((z) => { z.beendet.push({ name: r.name, seit: tag() }); }) }, "Ist beendet"),
      r.art === "fix" && !r.bestaetigt && h("button", { className: "knopf zweit", type: "button", onclick: () => aendern((z) => { z.regeln.unshift({ name: r.name, art: "variabel" }); }) }, "Gehört nicht zu den Fixkosten"));
  }

  // ---------- Rahmen ----------

  const SEITEN = { heute: ["Heute", heute], monat: ["Monat", monatsseite], prognose: ["Prognose", prognose], regeln: ["Regeln", regeln] };
  function zeichnen() {
    zeige(SEITEN[seite][1]());
    $("leiste").replaceChildren(...Object.entries(SEITEN).map(([k, [titel]]) => {
      const knopf = h("button", { type: "button", onclick: () => { seite = k; zeichnen(); scrollTo(0, 0); } }, titel);
      if (k === seite) knopf.setAttribute("aria-current", "page");
      return knopf;
    }));
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
  if (/[?&](code|error)=/.test(location.search)) freigabeZurueck();
  else if (Tresor.vorhanden()) anmelden();
  else einrichten();
})();
