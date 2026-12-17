// Budget- und Prognose-Rechnung. Reine Rechnung, keine Anzeige, kein Netz.
// Rechnet in Cent, damit keine Rundungsfehler entstehen. Tage sind Texte "JJJJ-MM-TT".
const Rechnen = (() => {
  const cent = (euro) => Math.round(euro * 100);
  const euro = (c) => Math.round(c) / 100;
  const nr = (tag) => Date.parse(tag + "T00:00:00Z") / 86400000;
  const tagText = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
  const plus = (tag, tage) => tagText(nr(tag) + tage);

  // Termin n Monate spaeter am gewuenschten Monatstag (31. wird notfalls 30. oder 28.)
  function plusMonate(tag, monate, monatstag) {
    const [j, m] = tag.split("-").map(Number);
    const ende = new Date(Date.UTC(j, m + monate, 0));
    ende.setUTCDate(Math.min(monatstag, ende.getUTCDate()));
    return ende.toISOString().slice(0, 10);
  }

  // Betrag, der an einem Tag gilt: die letzte Stufe, die schon begonnen hat.
  function tagesbetrag(stufen, tag) {
    const gueltig = stufen.filter((s) => s.ab <= tag).sort((a, b) => (a.ab < b.ab ? 1 : -1));
    return gueltig.length ? cent(gueltig[0].betrag) : 0;
  }

  // Ab dem ersten Budget-Tag zaehlen nur noch die eigenen Eintraege als variabel.
  const beginn = (daten) => daten.budget.map((s) => s.ab).sort()[0] || "9999-12-31";

  // Alle variablen Ausgaben ohne Doppelte: bis zum Beginn aus den Bankbuchungen, danach aus den Eintraegen.
  // Ungeklaerte Ausgaben vor dem Beginn zaehlen vorsichtshalber mit, ungeklaerte Eingaenge nicht.
  function variable(daten) {
    const ab = beginn(daten);
    return [
      ...daten.buchungen.filter((b) => b.kauftag < ab && (b.art === "variabel" || (b.art === "pruefen" && b.betrag < 0))),
      ...daten.eintraege.filter((e) => e.tag >= ab).map((e) => ({ datum: e.tag, kauftag: e.tag, betrag: e.betrag, art: "variabel",
        kategorie: e.kategorie, name: e.notiz || e.kategorie, einmalig: Boolean(e.einmalig), eintrag: e })),
    ];
  }

  // Ausgaben positiv, Rueckerstattungen negativ.
  function summeVariabel(daten, von, bis, ohneEinmalig = false) {
    return variable(daten)
      .filter((b) => b.kauftag >= von && b.kauftag <= bis && !(ohneEinmalig && b.einmalig))
      .reduce((s, b) => s - cent(b.betrag), 0);
  }

  function budget(daten, heute) {
    const start = beginn(daten);
    let erlaubt = 0;
    for (let n = nr(start); n <= nr(heute); n++) erlaubt += tagesbetrag(daten.budget, tagText(n));
    const ausgegeben = summeVariabel(daten, start, heute);
    return { guthaben: euro(erlaubt - ausgegeben), heuteAusgegeben: euro(summeVariabel(daten, heute, heute)),
             tagesbetrag: euro(tagesbetrag(daten.budget, heute)) };
  }

  // Bargeld: zuletzt gezaehlter Bestand plus alles, was seitdem bar dazukam oder wegging. null, wenn nie gezaehlt.
  // daten.bargeld: {betrag, zeit, tag, korrekturen: [{zeit, tag, betrag}]}
  // Am Tag des Zaehlens gilt: Abhebungen und bare Einnahmen sind schon mitgezaehlt, spaeter angelegte Eintraege nicht.
  function bargeld(daten, heute) {
    const b = daten.bargeld;
    if (!b) return null;
    const bewegungen = [
      ...b.korrekturen.map((k) => ({ tag: k.tag, betrag: k.betrag, name: "Von Hand geändert" })),
      ...daten.eintraege.filter((e) => e.bar && (e.angelegt || "") > b.zeit && e.tag >= b.tag && e.tag <= heute)
        .map((e) => ({ tag: e.tag, betrag: e.betrag, name: e.notiz || e.kategorie })),
      ...daten.buchungen.filter((x) => x.abhebung && x.kauftag > b.tag).map((x) => ({ tag: x.kauftag, betrag: -x.betrag, name: "Abgehoben, " + x.bank })),
    ];
    for (const g of daten.geplant.filter((x) => x.bar)) {
      for (let t = plusMonate(b.tag, 0, g.tag); t <= heute; t = plusMonate(t, 1, g.tag)) {
        if (t > b.tag && (!g.ab || t >= g.ab)) bewegungen.push({ tag: t, betrag: g.betrag, name: g.titel });
      }
    }
    bewegungen.sort((x, y) => (x.tag < y.tag ? 1 : x.tag > y.tag ? -1 : 0));
    return { stand: euro(bewegungen.reduce((s, x) => s + cent(x.betrag), cent(b.betrag))), bewegungen };
  }

  // Konten plus Bargeld. Der Dispo bleibt getrennt.
  function verfuegbar(daten, heute) {
    const bar = bargeld(daten, heute);
    return { geld: euro(daten.konten.reduce((s, k) => s + cent(k.saldo) + cent(k.vorgemerkt), bar ? cent(bar.stand) : 0)),
             dispo: euro(daten.konten.reduce((s, k) => s + cent(k.dispo), 0)) };
  }

  // Monatsuebersicht. Bar erhaltenes Geld steht getrennt, weil es kein Konto zeigt.
  // Ungeklaertes ab dem Beginn steht nur zur Info da (offen): Es koennte schon als Eintrag zaehlen.
  function monat(daten, jahrMonat) {
    const s = { einnahmen: 0, fix: 0, variabel: 0, sparen: 0, pruefen: 0, offen: 0 }, ab = beginn(daten);
    const dabei = (b) => b.datum.slice(0, 7) === jahrMonat;
    for (const b of daten.buchungen.filter(dabei)) {
      const feld = { einnahme: "einnahmen", fix: "fix", sparen: "sparen", pruefen: b.kauftag < ab ? "pruefen" : "offen" }[b.art];
      if (feld) s[feld] += cent(b.betrag);
    }
    for (const b of variable(daten).filter(dabei)) if (b.art === "variabel") s.variabel += cent(b.betrag);
    const bar = daten.geplant.filter((g) => g.bar && (!g.ab || g.ab.slice(0, 7) <= jahrMonat)).reduce((x, g) => x + cent(g.betrag), 0);
    return { einnahmen: euro(s.einnahmen), fix: euro(s.fix), variabel: euro(s.variabel), sparen: euro(s.sparen),
             pruefen: euro(s.pruefen), offen: euro(s.offen), bar: euro(bar),
             uebrig: euro(s.einnahmen + s.fix + s.variabel + s.sparen + s.pruefen) };
  }

  // Feste Einnahmen und Ausgaben, alles auf einen Monat umgerechnet (z. B. halbjaehrlich geteilt durch 6).
  function fixMonat(daten) {
    const laufend = daten.reihen.filter((r) => r.status !== "beendet" && !r.ohneName && (r.takt !== "jaehrlich" || r.bestaetigt))
      .map((r) => ({ name: r.name, art: r.art, monate: r.monate, betrag: euro(cent(r.betrag) / r.monate) }));
    const geplant = daten.geplant.map((g) => ({ name: g.titel, art: g.bar ? "einnahme" : "sparen", monate: 1, betrag: g.betrag, bar: Boolean(g.bar) }));
    const teil = (...arten) => [...laufend, ...geplant].filter((x) => arten.includes(x.art)).sort((a, b) => Math.abs(b.betrag) - Math.abs(a.betrag));
    const summe = (liste) => euro(liste.reduce((s, x) => s + cent(x.betrag), 0));
    const einnahmen = teil("einnahme"), ausgaben = teil("fix"), sparen = teil("sparen", "umbuchung");
    const s = { einnahmen: summe(einnahmen), ausgaben: summe(ausgaben), sparen: summe(sparen) };
    const bleibt = euro(cent(s.einnahmen) + cent(s.ausgaben));
    return { einnahmen, ausgaben, sparen, summen: { ...s, bleibt, nachSparen: euro(cent(bleibt) + cent(s.sparen)) } };
  }

  // Alle erwarteten Zahlungen nach heute bis einschliesslich ziel.
  function termine(daten, heute, ziel) {
    const liste = [];
    const eintragen = (erster, monate, monatstag, betrag, name) => {
      let faellig = erster;
      if (faellig <= heute) {
        liste.push({ tag: plus(heute, 1), betrag, name }); // ueberfaellig: morgen erwarten
        while (faellig <= heute) faellig = plusMonate(faellig, monate, monatstag);
      }
      for (; faellig <= ziel; faellig = plusMonate(faellig, monate, monatstag)) liste.push({ tag: faellig, betrag, name });
    };
    for (const r of daten.reihen) {
      if (r.status === "beendet" || !["fix", "einnahme", "sparen", "umbuchung"].includes(r.art)) continue;
      eintragen(r.naechste, r.monate, r.tag, cent(r.betrag), r.name);
    }
    for (const g of daten.geplant) {
      if (g.bar && !daten.bargeld) continue; // ohne Bargeld-Bestand zaehlen nur die Konten
      const diesen = plusMonate(heute, 0, g.tag);
      eintragen(diesen > heute ? diesen : plusMonate(heute, 1, g.tag), 1, g.tag, cent(g.betrag), g.titel);
    }
    return liste.filter((t) => t.tag <= ziel).sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  }

  // variante: "budget" (Tagesbetrag wird genau ausgegeben) oder "trend" (wie die letzten 30 Tage)
  function prognose(daten, heute, ziel, variante) {
    const proTag = summeVariabel(daten, plus(heute, -29), heute, true) / 30;
    const jeTag = {};
    for (const t of termine(daten, heute, ziel)) jeTag[t.tag] = (jeTag[t.tag] || 0) + t.betrag;
    let stand = cent(verfuegbar(daten, heute).geld);
    let tief = { tag: heute, stand };
    const verlauf = [{ tag: heute, stand: euro(stand) }];
    for (let n = nr(heute) + 1; n <= nr(ziel); n++) {
      const tag = tagText(n);
      stand += (jeTag[tag] || 0) - (variante === "trend" ? proTag : tagesbetrag(daten.budget, tag));
      if (stand < tief.stand) tief = { tag, stand };
      verlauf.push({ tag, stand: euro(stand) });
    }
    return { stand: euro(stand), tiefster: { tag: tief.tag, stand: euro(tief.stand) }, trendProTag: euro(proTag), verlauf };
  }

  return { plusMonate, plusTage: plus, tagesbetrag: (s, t) => euro(tagesbetrag(s, t)), beginn, variable, budget, bargeld, verfuegbar, monat, fixMonat, termine, prognose };
})();
