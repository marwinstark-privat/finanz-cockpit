// Schluessel, Passwort und Entschluesseln. Alles passiert auf diesem Geraet.
// - Beim Einrichten entsteht ein Schluesselpaar. Der private Teil wird nur mit dem App-Passwort
//   verschluesselt gespeichert, der oeffentliche geht an den Abruf-Job.
// - Regeln und Budget liegen mit demselben Passwort verschluesselt im Browser-Speicher.
const Tresor = (() => {
  const RUNDEN = 600000; // bremst das Durchprobieren von Passwoertern
  const RSA = { name: "RSA-OAEP", hash: "SHA-256" };
  const krypto = crypto.subtle, text = new TextEncoder(), lesen = new TextDecoder();
  let passwortSchluessel = null, privat = null;

  const b64 = (bytes) => { let s = ""; for (const x of new Uint8Array(bytes)) s += String.fromCharCode(x); return btoa(s); };
  const bytes = (s) => Uint8Array.from(atob(s), (z) => z.charCodeAt(0));
  const zufall = (n) => crypto.getRandomValues(new Uint8Array(n));
  const speicher = (name, wert) => (wert === undefined ? JSON.parse(localStorage.getItem(name)) : localStorage.setItem(name, JSON.stringify(wert)));

  async function ausPasswort(passwort, salz, runden) {
    const roh = await krypto.importKey("raw", text.encode(passwort.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
    return krypto.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salz, iterations: runden }, roh, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function zu(schluessel, daten) {
    const iv = zufall(12);
    return { iv: b64(iv), daten: b64(await krypto.encrypt({ name: "AES-GCM", iv }, schluessel, daten)) };
  }
  const auf = (schluessel, kiste) => krypto.decrypt({ name: "AES-GCM", iv: bytes(kiste.iv) }, schluessel, bytes(kiste.daten));

  async function einrichten(passwort) {
    const paar = await krypto.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
    const salz = zufall(16), schluessel = await ausPasswort(passwort, salz, RUNDEN);
    const pkcs8 = await krypto.exportKey("pkcs8", paar.privateKey);
    const zeilen = b64(await krypto.exportKey("spki", paar.publicKey)).match(/.{1,64}/g).join("\n");
    speicher("fc.tresor", { v: 1, salz: b64(salz), runden: RUNDEN, ...(await zu(schluessel, pkcs8)),
      oeffentlich: `-----BEGIN PUBLIC KEY-----\n${zeilen}\n-----END PUBLIC KEY-----\n` });
    await oeffnen(passwort);
  }

  // Gibt false zurueck, wenn das Passwort nicht stimmt.
  async function oeffnen(passwort) {
    const t = speicher("fc.tresor"), schluessel = await ausPasswort(passwort, bytes(t.salz), t.runden);
    let pkcs8;
    try { pkcs8 = await auf(schluessel, t); } catch { return false; }
    privat = await krypto.importKey("pkcs8", pkcs8, RSA, false, ["decrypt"]);
    passwortSchluessel = schluessel;
    return true;
  }
  function schliessen() { passwortSchluessel = privat = null; }

  async function zustandLesen() {
    const kiste = speicher("fc.zustand");
    return kiste ? JSON.parse(lesen.decode(await auf(passwortSchluessel, kiste))) : null;
  }
  async function zustandSpeichern(zustand) {
    speicher("fc.zustand", await zu(passwortSchluessel, text.encode(JSON.stringify(zustand))));
  }

  // Gegenstueck zu abruf/verschluesseln.py
  async function paketOeffnen(paket) {
    const huelle = bytes(paket.huelle), daten = bytes(paket.daten);
    const kern = new Uint8Array(await krypto.decrypt(RSA, privat, huelle));
    const pruef = await krypto.importKey("raw", kern.slice(64), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const beides = new Uint8Array([...huelle, ...daten]);
    if (!(await krypto.verify("HMAC", pruef, bytes(paket.summe), beides))) throw new Error("Die Datendatei ist beschädigt.");
    const einmal = await krypto.importKey("raw", kern.slice(0, 64), "PBKDF2", false, ["deriveBits"]);
    const bits = new Uint8Array(await krypto.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: daten.slice(8, 16), iterations: 10000 }, einmal, 384));
    const aes = await krypto.importKey("raw", bits.slice(0, 32), "AES-CBC", false, ["decrypt"]);
    const klar = await krypto.decrypt({ name: "AES-CBC", iv: bits.slice(32) }, aes, daten.slice(16));
    return new Response(new Blob([klar]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
  }

  // Sicherung: bleibt verschluesselt und laesst sich nur mit dem App-Passwort oeffnen.
  const sicherung = () => JSON.stringify({ art: "finanz-cockpit-sicherung", tresor: speicher("fc.tresor"), zustand: speicher("fc.zustand") });
  function wiederherstellen(inhalt) {
    const s = JSON.parse(inhalt);
    if (s.art !== "finanz-cockpit-sicherung" || !s.tresor?.daten) throw new Error("falsche Datei");
    speicher("fc.tresor", s.tresor);
    if (s.zustand) speicher("fc.zustand", s.zustand);
  }

  return { vorhanden: () => Boolean(speicher("fc.tresor")), oeffentlich: () => speicher("fc.tresor").oeffentlich,
           einrichten, oeffnen, schliessen, zustandLesen, zustandSpeichern, paketOeffnen, sicherung, wiederherstellen };
})();
