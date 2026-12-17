// Ordnet Buchungen ein: umbuchung, sparen, fix, einnahme, variabel, pruefen.
// Laeuft nur auf dem Handy, nachdem die Daten entschluesselt sind. Keine persoenlichen Daten im Code.
//
// Regeln (neueste zuerst, die erste passende gilt) haben immer Vorrang:
//   {name, text, iban, bank, betrag, datum, tage}  Bedingungen, alle muessen passen
//   {art, kategorie, titel, einmalig, takt}        was dann gilt
// "tage": Tage im Monat, bis 3 Tage spaeter. "einmalig": zaehlt nicht zum Trend.
// "takt": Abstand ist bekannt, auch bei wenigen Buchungen; braucht "titel".
const Auswerten = (() => {
  const SPAREN = /scalable|trade ?republic|coinbase/i;
  const FUELLWORT = /\b(gmbh|ag|se|kg|ohg|co|ltd|limited|b\.?v|s\.?a\.? ?r\.?l|hauptverwaltung|ersatzkasse)\b|[^\p{L}\p{N}_ ]/giu;
  const MONATE = { monatlich: 1, vierteljaehrlich: 3, halbjaehrlich: 6, jaehrlich: 12 };
  // Name: [Abstand in Tagen, erlaubte Abweichung, noetige Anzahl]
  const RHYTHMEN = { monatlich: [30.4, 6, 3], vierteljaehrlich: [91, 12, 3], halbjaehrlich: [182, 20, 3], jaehrlich: [365, 25, 2] };
  const ABHEBUNG = /CWDL|BARGELD|AUSZAHL|\bGA NR|CARDPOINT/i;
  const EIGENES = ["sparen", "umbuchung"];
  // Nur allgemein bekannte Namen: Diese Datei ist oeffentlich. Eigenes steht verschluesselt in zustand.kategorien.
  const KATEGORIEN = [
    ["Essen & Trinken", /back ?shop|b[aä]e?ck|d[oö]e?ner|kebap|caf[eé]|coffee|imbiss|restaurant|trattoria|sushi|mittagstisch|mcdonald|burger|pizza|lieferservice|lieferando|wolt|vending|chicken|sp[aä]e?ti|kiosk|\bbar\b/i],
    ["Lebensmittel", /kaufland|edeka|rewe|netto|lidl|aldi|penny|e center|getr.{1,2}nke|\bmart\b|rossmann|\bdm\b/i],
    ["Unterwegs", /bolt|lime|dott|uber|\bvoi\b|miles mob|flix|db vertrieb|bahn|bvg|tank|total service|sixt/i],
    ["Reisen", /urlaub|hostel|booking|eurowings|airbnb|hotel|lodge|travel|ryanair|easyjet/i],
    ["Freizeit", /ticket|eventfrog|kino|steam|google|zoo/i],
    ["Gesundheit & Pflege", /apotheke|barber|treatwell|fris/i],
    ["Einkaufen", /ikea|amazon|amzn|vinted|klarna|asos|ebay|media ?markt|hornbach|kleinanzeigen/i],
  ];

  const tagNr = (t) => Date.parse(t + "T00:00:00Z") / 86400000;
  const abstand = (a, b) => Math.abs(tagNr(a) - tagNr(b));
  const monatstagVon = (t) => Number(t.slice(8));
  const gleich = (a, b) => Math.abs(a - b) < 0.005;
  const sortiert = (liste, wert) => [...liste].sort((a, b) => (wert(a) < wert(b) ? -1 : wert(a) > wert(b) ? 1 : 0));
  function median(zahlen, unterer = false) {
    const z = [...zahlen].sort((a, b) => a - b), m = z.length >> 1;
    return z.length % 2 ? z[m] : unterer ? z[m - 1] : (z[m - 1] + z[m]) / 2;
  }
  function dazu(map, schluessel, wert) {
    if (!map.has(schluessel)) map.set(schluessel, []);
    map.get(schluessel).push(wert);
  }

  // ---------- Laden ----------

  // Mehrere Abrufe desselben Kontos (aelteste zuerst) ohne doppelte Buchungen.
  function zusammenfuehren(abrufe) {
    const mitNr = new Map(), ohneNr = new Map();
    for (const abruf of abrufe) {
      const zaehler = new Map();
      for (const b of abruf.buchungen) {
        if (b.status === "PDNG" && abruf !== abrufe[abrufe.length - 1]) continue; // Vorgemerktes nur aus dem neuesten
        if (b.entry_reference) mitNr.set(b.entry_reference, b);
        else dazu(zaehler, [b.booking_date, b.transaction_amount.amount, b.credit_debit_indicator].join("|"), b);
      }
      for (const [k, liste] of zaehler) if (liste.length > (ohneNr.get(k) || []).length) ohneNr.set(k, liste);
    }
    return [...mitNr.values(), ...[...ohneNr.values()].flat()];
  }

  function umwandeln(b, konto, bank) {
    const raus = b.credit_debit_indicator === "DBIT";
    const text = (b.remittance_information || []).filter(Boolean).join(" ");
    let name = ((raus ? b.creditor : b.debtor)?.name || "").trim();
    if (/paypal/i.test(name)) {
      const haendler = text.match(/Ihr Einkauf bei\s+(.+)/);
      name = "PayPal: " + ((haendler ? haendler[1].replace(/\/?ABBUCHUNG VOM.*/, "").trim() : "") || "unbekannt");
    }
    const betrag = Math.abs(Number(b.transaction_amount.amount));
    const code = b.bank_transaction_code || {};
    const datum = b.booking_date || b.value_date;
    // Manche Banken nennen bei Kartenzahlungen den Kaufzeitpunkt, gebucht wird Tage spaeter.
    const kauf = text.match(/^(\d{4}-\d\d-\d\d)T\d\d:\d\d/);
    return { datum, kauftag: kauf && kauf[1] < datum ? kauf[1] : datum, bank, konto, betrag: raus ? -betrag : betrag, name,
             iban: (raus ? b.creditor_account : b.debtor_account)?.iban || null, text,
             typ: (code.description || "") + " " + (code.sub_code || ""), vorgemerkt: b.status === "PDNG" };
  }

  // Gebuchter Stand. Der Dispo steckt nur im verfuegbaren Stand und bleibt getrennt.
  function kontostand(abruf) {
    const stand = {};
    for (const s of abruf.salden) stand[s.balance_type] = Number(s.balance_amount.amount);
    const gebucht = stand.CLBD ?? stand.ITBD ?? null;
    const offen = abruf.buchungen.filter((b) => b.status === "PDNG")
      .reduce((s, b) => s + Number(b.transaction_amount.amount) * (b.credit_debit_indicator === "DBIT" ? -1 : 1), 0);
    const rund = (x) => Math.round(x * 100) / 100;
    return { konto: abruf.kennung, bank: abruf.bank, name: abruf.name || "Konto",
             saldo: rund(gebucht ?? Object.values(stand)[0] ?? 0), vorgemerkt: gebucht === null ? 0 : rund(offen),
             dispo: gebucht !== null && "ITAV" in stand ? rund(Math.max(stand.ITAV - gebucht, 0)) : 0, abgerufen: abruf.abgerufen };
  }

  function laden(abrufe) {
    const jeKonto = new Map();
    for (const a of sortiert(abrufe, (x) => x.kennung + x.abgerufen)) dazu(jeKonto, a.kennung, a);
    const konten = [], ibans = {}, inhaber = new Set();
    let buchungen = [];
    for (const [kennung, liste] of jeKonto) {
      const neu = liste[liste.length - 1];
      konten.push(kontostand(neu));
      if (neu.iban) ibans[neu.iban] = neu.bank;
      if (neu.inhaber) inhaber.add(neu.inhaber.toLowerCase());
      buchungen = buchungen.concat(zusammenfuehren(liste).map((b) => umwandeln(b, kennung, neu.bank)));
    }
    return { konten, ibans, inhaber, buchungen: sortiert(buchungen, (b) => b.datum) };
  }

  // ---------- Wiederkehrendes erkennen ----------

  function gruppe(b) {
    if (EIGENES.includes(b.art)) return b.iban || b.name; // eigene Konten heissen alle gleich
    if (!b.name) return b.bank + " ohne Name";
    const worte = b.name.replace("PayPal: ", "").toLowerCase().replace(FUELLWORT, " ").split(/\s+/).filter(Boolean);
    return (b.name.startsWith("PayPal: ") ? "paypal " : "") + worte.slice(0, 2).join(" ");
  }

  const istKarte = (b) => /KARTENZAHLUNG|POSD|CWDL|BARGELD/i.test(b.typ);

  // Vertraege buchen fast immer denselben Betrag ab, Roller und Taxis nicht.
  function istStabil(liste) {
    const betraege = liste.slice(-6).map((b) => Math.abs(b.betrag)), mitte = median(betraege);
    return betraege.filter((x) => Math.abs(x - mitte) <= 0.05 * mitte).length >= 0.6 * betraege.length;
  }

  // Takt der letzten Buchungen oder null. Laeden (Karte) brauchen mehr Belege.
  function rhythmus(daten, karte = false) {
    let tage = [...new Set(daten)].sort();
    if (!karte && tage.length >= 4) {
      // Abbuchungstage schwanken: fast jeder der letzten 6 Monate genau einmal?
      const nr = tage.map((t) => Number(t.slice(0, 4)) * 12 + Number(t.slice(5, 7)));
      const ende = nr[nr.length - 1], letzte = nr.filter((n) => n > ende - 6), spanne = Math.min(6, ende - nr[0] + 1);
      if (spanne >= 4 && new Set(letzte).size >= spanne - 1 && letzte.length <= spanne + 1) return "monatlich";
    }
    tage = tage.slice(-9);
    const abstaende = tage.slice(1).map((t, i) => abstand(t, tage[i]));
    for (const [name, [soll, spiel, anzahl]] of Object.entries(RHYTHMEN)) {
      const treffer = abstaende.filter((a) => Math.abs(a - soll) <= spiel).length;
      if (tage.length >= (karte ? 6 : anzahl) && treffer >= 0.75 * abstaende.length) return name;
    }
    return null;
  }

  // Ueblicher Tag im Monat. Wochenenden verschieben, deshalb der mittlere Wert.
  function monatstag(daten) {
    let z = daten.slice(-5).map(monatstagVon);
    if (Math.max(...z) >= 25 && Math.min(...z) <= 5) z = z.map((x) => (x <= 5 ? x + 31 : x)); // rund um den Monatswechsel
    const mitte = median(z, true);
    return mitte > 31 ? mitte - 31 : mitte;
  }

  function naechsterTermin(letzte, tag, monate) {
    if (tag >= 25 && monatstagVon(letzte) <= 5) monate -= 1; // Buchung war nur in den neuen Monat gerutscht
    if (tag <= 5 && monatstagVon(letzte) >= 25) monate += 1;
    return Rechnen.plusMonate(letzte, monate, tag);
  }

  function reiheBauen(liste, takt, stand, name, rein, ohneName = false) {
    const [soll, spiel] = RHYTHMEN[takt], neu = liste[liste.length - 1], alter = tagNr(stand) - tagNr(neu.datum);
    const tag = monatstag(liste.map((b) => b.datum));
    return { name, rein, takt, betrag: neu.betrag, anzahl: liste.length, bank: neu.bank, letzte: neu.datum, tag, monate: MONATE[takt],
             naechste: naechsterTermin(neu.datum, tag, MONATE[takt]),
             status: alter <= soll + spiel ? "laufend" : alter <= 2 * soll ? "ueberfaellig" : "beendet",
             ohneName, bestaetigt: false, buchungen: liste };
  }

  // Findet Reihen: gleicher Partner, aehnlicher Betrag, fester Takt.
  function wiederkehrend(buchungen, stand) {
    const toepfe = new Map(), reihen = [];
    for (const b of buchungen) dazu(toepfe, gruppe(b) + "|" + (b.betrag > 0), b);
    for (const topf of toepfe.values()) {
      const name = gruppe(topf[0]), ohneName = name.endsWith(" ohne Name"), stapel = [];
      for (const b of sortiert(topf, (x) => Math.abs(x.betrag))) {
        const letzter = stapel[stapel.length - 1];
        const mitte = letzter ? median(letzter.map((x) => Math.abs(x.betrag))) : 0;
        const grenze = ohneName ? mitte + 0.001 : Math.max(mitte * 1.25, mitte + 0.5); // ohne Namen nur exakt gleich
        if (letzter && Math.abs(b.betrag) <= grenze) letzter.push(b);
        else stapel.push([b]);
      }
      for (const roh of stapel) {
        const liste = sortiert(roh, (b) => b.datum), neu = liste[liste.length - 1];
        const takt = rhythmus(liste.map((b) => b.datum), liste.some(istKarte));
        if (takt && (neu.betrag > 0 || istStabil(liste))) reihen.push(reiheBauen(liste, takt, stand, neu.name || name, neu.betrag > 0, ohneName));
      }
    }
    return reihen;
  }

  // ---------- Round-ups ----------

  // Cent bis zum naechsten vollen Euro. Glatte Betraege zaehlen mit 1 Euro.
  const aufrunden = (b) => 100 - (Math.round(-b.betrag * 100) % 100);

  // Ergibt pflicht plus eine beliebige Auswahl aus frei genau ziel?
  function summeMoeglich(pflicht, frei, ziel) {
    let summen = new Set([pflicht]);
    for (const wert of frei) summen = new Set([...summen, ...[...summen].map((s) => s + wert)]);
    return summen.has(ziel);
  }

  // Trade Republic bucht Round-ups gesammelt an den Sparplan-Tagen ab (2., 9., 16., 23.).
  // Beweis ist die Summe: Sie muss auf den Cent zu den Kaeufen seit dem letzten Mal passen.
  // Kaeufe am Stichtag selbst koennen schon dabei sein oder erst beim naechsten Mal.
  function roundUps(buchungen) {
    const konto = buchungen.filter((b) => SPAREN.test(b.bank) && b.betrag < 0 && ["variabel", "fix", "pruefen"].includes(b.art));
    const gefunden = new Set();
    let letzter = "";
    for (const tag of [...new Set(konto.map((b) => b.datum))].sort()) {
      if (![2, 9, 16, 23].some((t) => monatstagVon(tag) >= t && monatstagVon(tag) <= t + 3)) continue;
      for (const b of konto.filter((x) => x.datum === tag && x.grund !== "deine Regel")) {
        const kaeufe = konto.filter((k) => k !== b && !gefunden.has(k) && k.datum >= letzter && k.datum <= tag);
        const innen = kaeufe.filter((k) => k.datum > letzter && k.datum < tag).map(aufrunden);
        const rand = kaeufe.filter((k) => k.datum === letzter || k.datum === tag).map(aufrunden);
        if (innen.length && summeMoeglich(innen.reduce((a, c) => a + c, 0), rand, Math.round(-b.betrag * 100))) {
          gefunden.add(b);
          letzter = tag;
          break;
        }
      }
    }
    return gefunden;
  }

  // ---------- Einordnen ----------

  function regelPasst(r, b) {
    const enthaelt = (feld) => !(feld in r) || b[feld].toLowerCase().includes(r[feld].toLowerCase());
    return enthaelt("name") && enthaelt("text") && (!("iban" in r) || r.iban === b.iban) && (!("bank" in r) || r.bank === b.bank)
      && (!("betrag" in r) || gleich(r.betrag, b.betrag)) && (!("datum" in r) || r.datum === b.datum)
      && (!("tage" in r) || r.tage.some((t) => monatstagVon(b.datum) >= t && monatstagVon(b.datum) <= t + 3))
      && ["name", "text", "iban", "betrag"].some((k) => k in r);
  }

  function kategorie(b, eigene) {
    const meine = eigene.find((k) => b.name.toLowerCase().includes(k.name));
    if (meine) return meine.kategorie;
    const treffer = KATEGORIEN.find(([, muster]) => muster.test(b.name));
    return treffer ? treffer[0] : b.name ? "Sonstiges" : "Ohne Namen";
  }

  // welt: Ergebnis von laden(). zustand: {regeln, beendet, geplant, budget, kategorien, eintraege, bargeld}. Gibt alles fuer Rechnen zurueck.
  function einordnen(welt, zustand, stand) {
    const { ibans, inhaber } = welt;
    const { regeln = [], beendet = [], geplant = [], budget = [], kategorien = [], eintraege = [], bargeld = null } = zustand;
    const buchungen = welt.buchungen.map((b) => ({ ...b, einmalig: false, intern: false }));
    const setze = (b, art, grund) => { b.art = art; b.grund = grund; };
    const offen = () => buchungen.filter((b) => !b.art);

    const mitTakt = new Map();
    for (const b of buchungen) {
      const regel = regeln.find((r) => regelPasst(r, b));
      if (!regel) continue;
      setze(b, regel.art, "deine Regel");
      b.einmalig = Boolean(regel.einmalig);
      b.name = b.name || regel.titel || "";
      if (regel.kategorie) b.kategorie = regel.kategorie;
      if (regel.takt) dazu(mitTakt, regel.titel + "|" + regel.takt, b);
    }

    // 1. Sparen: Anbieter am Namen/Text erkennen, dann auch an dessen IBAN.
    const sparIbans = new Set(buchungen.filter((b) => b.iban && !(b.iban in ibans) && SPAREN.test(b.name + " " + b.text)).map((b) => b.iban));
    for (const [iban, bank] of Object.entries(ibans)) if (SPAREN.test(bank)) sparIbans.add(iban);
    const eigen = {}, meinName = (b) => inhaber.has(b.name.toLowerCase());
    for (const b of buchungen) if (meinName(b)) eigen[b.iban] = (eigen[b.iban] || 0) + 1;
    for (const b of offen()) {
      if (sparIbans.has(b.iban)) setze(b, "sparen", "Depot-Anbieter");
      else if (b.iban && b.iban in ibans) setze(b, "umbuchung", "eigenes Konto");
      else if (meinName(b)) {
        if (eigen[b.iban] >= 3) setze(b, "umbuchung", "eigenes Konto, nicht verbunden");
        else setze(b, "pruefen", "dein Name, aber unbekanntes Konto");
      }
    }

    // 2. Trade Republic nennt keinen Partner: Gegenbuchung auf den anderen Konten suchen.
    const gegen = buchungen.filter((b) => EIGENES.includes(b.art)), benutzt = new Set();
    for (const b of offen().filter((x) => !x.name && !x.text)) {
      const g = gegen.find((x) => !benutzt.has(x) && x.konto !== b.konto && abstand(x.datum, b.datum) <= 4 && gleich(x.betrag, -b.betrag));
      if (!g) continue;
      benutzt.add(g);
      b.intern = g.intern = true; // Gegenbuchung liegt auf einem verbundenen Konto
      setze(b, g.art, "Gegenbuchung gefunden"); // hebt sich in Summe auf
    }
    for (const b of offen()) {
      if (b.betrag < 0 && /ENTGELT|ABSCHLUSS|FEES|TAXE/i.test(b.typ) && !/AUSZAHL/i.test(b.typ)) setze(b, "fix", "Kontogebühr/Zinsen");
      else if (b.betrag < 0 && ABHEBUNG.test(b.typ + " " + b.name)) {
        setze(b, "umbuchung", "Bargeld abgehoben"); // neutral
        b.abhebung = true;
      }
    }

    // 3. Fester Takt: Fixkosten und regelmaessige Einnahmen.
    const fertig = new Set([...mitTakt.values()].flat());
    const bestaetigt = buchungen.filter((b) => b.grund === "deine Regel" && !fertig.has(b) && ["fix", "einnahme"].includes(b.art) && !b.einmalig);
    let reihen = wiederkehrend([...offen(), ...bestaetigt], stand);
    for (const r of reihen) {
      if (r.takt === "jaehrlich") continue; // bei kurzer Historie nur ein Hinweis, kein Beweis
      for (const b of r.buchungen) {
        if (b.art) continue;
        if (r.ohneName) setze(b, "pruefen", `gleicher Betrag, ${r.takt}`);
        else setze(b, r.rein ? "einnahme" : "fix", r.takt);
      }
    }

    // 4. Der Rest.
    const ausgaben = new Map();
    for (const b of buchungen) if (b.betrag < 0 && b.name) dazu(ausgaben, gruppe(b) + "|" + (-b.betrag).toFixed(2), b.datum);
    // Gleicher Haendler, gleicher Betrag, in den 180 Tagen davor bezahlt?
    const schonBezahlt = (b) => (ausgaben.get(gruppe(b) + "|" + b.betrag.toFixed(2)) || []).some((t) => t <= b.datum && abstand(t, b.datum) <= 180);
    for (const b of offen()) {
      const alles = b.name + " " + b.text, unbekannt = !b.name || b.name === "PayPal: unbekannt";
      if (b.betrag > 0) {
        if (/\bLOHN|GEHALT/i.test(alles)) setze(b, "einnahme", "Lohn/Gehalt");
        else if (/RIMB|REFUND|ERSTATT|RETOURE/i.test(b.typ + alles) || (b.name && schonBezahlt(b))) setze(b, "variabel", "Rückerstattung");
        else if (b.betrag < 1) setze(b, "einnahme", "Kleinstbetrag/Zinsen");
        else setze(b, "pruefen", "Geldeingang, Grund unklar");
      } else if (/UEBERWEISUNG/i.test(b.typ) && b.betrag <= -50) setze(b, "pruefen", "Überweisung, Grund unklar");
      else if (unbekannt && b.betrag <= (b.name ? -150 : -90)) setze(b, "pruefen", "größerer Betrag ohne Empfänger");
      else setze(b, "variabel", "normale Ausgabe");
    }
    for (const b of roundUps(buchungen)) {
      setze(b, "sparen", "Round-up");
      b.name = b.name || "Round-up";
    }

    // 5. Geld, das die verbundenen Konten regelmaessig verlaesst (Sparen, Ruecklagen), und Reihen mit bekanntem Takt.
    const abfluss = buchungen.filter((b) => EIGENES.includes(b.art) && b.betrag < 0 && !b.abhebung && b.iban && !(b.iban in ibans));
    for (const r of wiederkehrend(abfluss, stand)) {
      const neu = r.buchungen[r.buchungen.length - 1];
      if (r.takt !== "monatlich" || neu.intern) continue;
      r.name = neu.text.split("DATUM")[0].trim() || r.name; // Zweck statt eigenem Namen
      reihen.push(r);
    }
    for (const [schluessel, liste] of mitTakt) {
      const [titel, takt] = schluessel.split("|");
      reihen.push({ ...reiheBauen(liste, takt, stand, titel, liste[liste.length - 1].betrag > 0), bestaetigt: true });
    }
    reihen = reihen.map(({ buchungen: liste, ...r }) => ({ ...r, art: liste[liste.length - 1].art,
      status: beendet.some((e) => r.name.toLowerCase().includes(e.name.toLowerCase()) && r.letzte <= e.seit) ? "beendet" : r.status }));
    for (const b of buchungen) if (!b.kategorie) b.kategorie = kategorie(b, kategorien);
    return { stand, konten: welt.konten, buchungen, reihen, geplant, budget, eintraege, bargeld };
  }

  return { laden, einordnen, zusammenfuehren, kontostand, monatstag, naechsterTermin,
           kategorien: [...KATEGORIEN.map(([name]) => name), "Sonstiges"] };
})();
