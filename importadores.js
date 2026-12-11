/* Importadores de todas las fuentes del mes: estados de cuenta TC (PDF), clasificación TC y centros de costo,
   cartolas (cargos y pagos de tarjeta), libro de compra, rendiciones, Cabify/Uber y mayor con plan de cuentas.
   Lo importado se guarda por período (y en la nube cuando la app está en línea) y reemplaza los datos precargados.
   Se carga antes del script principal de index.html. */
"use strict";
(function () {
  const D = window.TC_DATA;
  const IKEY = "gastosTCprod:imports:" + D.periodo, CKEY = "gastosTCprod:catalogos";
  const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/";

  const BANCOS = {
    "SCOTIA_DEB": {nombre: "Scotiabank débito", cuenta: "1-1-01-07"},
    "SCOTIA": {nombre: "Scotiabank cuenta corriente", cuenta: "1-1-01-07"},
    "BCHILE": {nombre: "Banco de Chile", cuenta: "1-1-01-09"},
    "SECURITY": {nombre: "Banco Security", cuenta: "1-1-01-05"},
    "SANTANDER": {nombre: "Banco Santander", cuenta: "1-1-01-02"}
  };
  const PAGO_TC = /PAGO TC|TARJETA DE CREDITO|PAC VISA|PAGO TARJETA|PAGO AUTOMATICO TARJ/i;
  // movimientos de cartola que no son gasto: pagos a proveedores, traspasos, sueldos, inversiones, impuestos fiscales
  const NO_GASTO = /PROVEEDOR|TRASPASO|TRANSFERENCIA|TRANSF[ .]|REMUNERA|SUELDO|NOMINA|APORTE FONDO|FONDO MUTUO|INVERSION|DEPOSITO A PLAZO|PREVIRED|TGR|TESORERIA|LBTR|PAGO DE IMPUESTO|RESCATE/i;

  /* ---------- utilidades ---------- */
  const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
  const numCl = s => parseInt(String(s).replace(/[$\s.]/g, ""), 10) || 0;
  const numUs = s => { s = String(s).replace(/\s/g, ""); if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); return parseFloat(s) || 0; };
  function dmy(s) {
    if (s instanceof Date) return new Date(s.getTime() - s.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    if (typeof s === "number") { const d = new Date(Math.round((s - 25569) * 864e5)); return d.toISOString().slice(0, 10); }
    const m = String(s || "").trim().match(/^(\d\d)[\/-](\d\d)[\/-](\d{2,4})/);
    if (!m) return String(s || "");
    const y = m[3].length === 2 ? "20" + m[3] : m[3];
    return `${y}-${m[2]}-${m[1]}`;
  }
  const CUENTA_TC = {BCHILE: "2-1-01-14", SCOTIA: "2-1-01-17"};
  const sumMes = (p, d) => { const [y, m] = p.split("-").map(Number), t = new Date(y, m - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}`; };
  const finMes = p => { const [y, m] = p.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
  const leerImp = p => { try { return JSON.parse(localStorage.getItem("gastosTCprod:imports:" + p) || "{}"); } catch (e) { return {}; } };
  const title = s => String(s).toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase());
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("No se pudo cargar " + src + " (requiere internet)")); document.head.appendChild(s); }); }

  /* ---------- PDF ---------- */
  async function pdfText(file) {
    if (!window.pdfjsLib) { await loadScript(PDFJS + "pdf.min.js"); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker.min.js"; }
    const pdf = await pdfjsLib.getDocument({data: await file.arrayBuffer()}).promise;
    const out = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      const lines = [];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const y = Math.round(it.transform[5]);
        let L = lines.find(l => Math.abs(l.y - y) <= 2);
        if (!L) { L = {y, items: []}; lines.push(L); }
        L.items.push({x: it.transform[4], s: it.str});
      }
      lines.sort((a, b) => b.y - a.y);
      for (const l of lines) { l.items.sort((a, b) => a.x - b.x); out.push(l.items.map(i => i.s).join(" ").replace(/\s+/g, " ").trim()); }
    }
    return out.join("\n");
  }
  function kindOf(desc) {
    const d = norm(desc);
    if (d.includes("TRASPASO DEUDA")) return "traspaso";
    if (d.includes("MONTO CANCELADO") || d.startsWith("PAGO EN EFECTIVO") || d.startsWith("PAGO ")) return "pago";
    if (d.includes("INTERES")) return "interes";
    if (d.includes("IMPUESTO")) return "impuesto";
    if (d.includes("COMISION") || d.includes("SERVICIO DE ACTIVIDAD") || d.includes("ADMINISTRACION MENSUAL")) return "comision";
    return "compra";
  }
  const g = (t, re, i = 1) => { const m = t.match(re); return m ? m[i] : null; };

  function parseBchileNac(t) {
    const h = {fecha_ec: dmy(g(t, /FECHA ESTADO DE CUENTA (\d\d\/\d\d\/\d{4})/)), desde: dmy(g(t, /PER[IÍ]ODO FACTURADO (\d\d\/\d\d\/\d{4})/)), hasta: dmy(g(t, /PER[IÍ]ODO FACTURADO \S+ (\d\d\/\d\d\/\d{4})/)),
      facturado: numCl(g(t, /MONTO TOTAL FACTURADO A PAGAR \([^)]*\) \$ (-?[\d.]+)/)),
      facturado_anterior: numCl(g(t, /MONTO FACTURADO A PAGAR \(PER[IÍ]ODO ANTERIOR\) A \$ (-?[\d.]+)/)), pagado_anterior: -numCl(g(t, /MONTO PAGADO PER[IÍ]ODO ANTERIOR \$ (-?[\d.]+)/)),
      last4: g(t, /XXXX XXX0 \d{4} (\d{4})/)};
    const tx = [];
    for (const line of t.split("\n")) {
      const m = line.match(/^(.*?)\s*(\d\d\/\d\d\/\d\d) (\d{12}) (.+?) \$ (-?[\d.]+) \$ (-?[\d.]+) (\d\d\/\d\d) \$ (-?[\d.]+)$/);
      if (!m) continue;
      let lugar = m[1].trim(), desc = m[4].trim();
      if (lugar && desc.endsWith(lugar)) desc = desc.slice(0, -lugar.length).trim();
      tx.push({fecha: dmy(m[2]), ref: m[3], desc, monto: numCl(m[8]), lugar});
    }
    return [h, tx];
  }
  function parseBchileInt(t) {
    const h = {fecha_ec: dmy(g(t, /FECHA ESTADO DE CUENTA (\d\d\/\d\d\/\d{4})/)), desde: dmy(g(t, /PERIODO FACTURADO DESDE (\S+)/)), hasta: dmy(g(t, /PERIODO FACTURADO HASTA (\S+)/)),
      facturado_anterior: numUs(g(t, /SALDO ANTERIOR FACTURADO US\$ (-?[\d.,]+)/)), pagado_anterior: numUs(g(t, /ABONO REALIZADO US\$ (-?[\d.,]+)/)),
      facturado: numUs(g(t, /DEUDA TOTAL US\$ (-?[\d.,]+)/)), last4: g(t, /XXXX XXX0 \d{4} (\d{4})/)};
    const tx = [];
    for (const line of t.split("\n")) {
      let m = line.match(/^(\d{4}) (\d{20,26}) (\d\d\/\d\d\/\d\d) (.+?) (-?[\d.]+,\d\d) (-?[\d.]+,\d\d)$/);
      if (m) { tx.push({fecha: dmy(m[3]), ref: m[2], desc: m[4].replace(/\s+[A-Z]{2}$/, "").trim(), monto: numUs(m[6]), monto_origen: numUs(m[5])}); continue; }
      m = line.match(/^(\d{4}) (\d\d\/\d\d\/\d\d) (TRASPASO DEUDA INTERNACIONAL)\s*\w*\s+(-?[\d.]+,\d\d)$/);
      if (m) tx.push({fecha: dmy(m[2]), ref: "", desc: m[3], monto: numUs(m[4])});
    }
    return [h, tx];
  }
  function parseScotiaNac(t) {
    const h = {fecha_ec: dmy(g(t, /Fecha Estado de Cuenta (\d\d\/\d\d\/\d{4})/)), desde: dmy(g(t, /Per[ií]odo Facturado (\d\d\/\d\d\/\d{4})/)), hasta: dmy(g(t, /Per[ií]odo Facturado \S+ (\d\d\/\d\d\/\d{4})/)),
      facturado: numCl(g(t, /Monto Total Facturado a Pagar\s*\(A\+B\+C\+D\) \$ (-?[\d.]+)/)),
      facturado_anterior: numCl(g(t, /\(Per[ií]odo Anterior\)\(A\) \$ (-?[\d.]+)/)), pagado_anterior: -numCl(g(t, /Monto Pagado Per[ií]odo Anterior \$ (-?[\d.]+)/)),
      last4: g(t, /XXXX-XXXX-XXXX-(\d{4})/)};
    const L = t.split("\n"), tx = [];
    L.forEach((line, i) => {
      const next = L[i + 1] || "";
      let m = line.match(/^(?:(.*?) )?(\d\d\/\d\d\/\d{4}) (\d{4}) (.+?) \$ (-?[\d.]+) \$ (-?[\d.]+) (\d+\/\d+) \$ (-?[\d.]+)$/);
      if (m) { tx.push({fecha: dmy(m[2]), ref: g(next, /^(\d{6,})/) || "", desc: m[4].trim(), monto: numCl(m[8]), lugar: (m[1] || "").trim()}); return; }
      m = line.match(/^(?:(.*?) )?(\d\d\/\d\d\/\d{4}) (\d{4}) (.+?) \$ \$ (\d+\/\d+) \$$/);
      const n = next.match(/^(\d{6,}) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)$/);
      if (m && n) tx.push({fecha: dmy(m[2]), ref: n[1], desc: m[4].trim(), monto: numCl(n[4])});
    });
    return [h, tx];
  }
  function parseScotiaInt(t) {
    const h = {fecha_ec: dmy(g(t, /Fecha Estado de Cuenta (\d\d\/\d\d\/\d{4})/)), desde: dmy(g(t, /Per[ií]odo Facturado Desde (\S+)/)), hasta: dmy(g(t, /Per[ií]odo Facturado Hasta (\S+)/)),
      facturado_anterior: numUs(g(t, /Saldo Anterior Facturado (?:USD )?(-?[\d.,]+)/)), pagado_anterior: numUs(g(t, /Abono Realizado USD (-?[\d.,]+)/)),
      facturado: numUs(g(t, /Deuda Total USD (-?[\d.,]+)/)), last4: g(t, /XXXX-XXXX-XXXX-(\d{4})/)};
    const L = t.split("\n"), tx = [];
    L.forEach((line, i) => {
      const m = line.match(/^(\d{18}) (\d\d\/\d\d\/\d{4}) (.+?) (-?[\d.,]+) USD ?(-?[\d.,]+)?$/);
      if (m) tx.push({fecha: dmy(m[2]), ref: m[1], desc: m[3].trim(), monto: numUs(m[5] || (L[i + 1] || m[4]).trim()), monto_origen: numUs(m[4])});
    });
    return [h, tx];
  }
  async function parseEC(file) {
    const t = await pdfText(file);
    let banco, tipo;
    let m = t.match(/^ESTADO DE CUENTA (NACIONAL|INTERNACIONAL) DE TARJETA/m);
    if (m) { banco = "BCHILE"; tipo = m[1]; }
    else if ((m = t.match(/^Estado de Cuenta (Nacional|Internacional) de Tarjeta/m))) { banco = "SCOTIA"; tipo = m[1].toUpperCase(); }
    else throw new Error(file.name + ": no reconozco el formato (se esperan EC de Banco de Chile o Scotiabank)");
    const [h, tx] = banco === "BCHILE" ? (tipo === "NACIONAL" ? parseBchileNac(t) : parseBchileInt(t)) : (tipo === "NACIONAL" ? parseScotiaNac(t) : parseScotiaInt(t));
    if (!h.fecha_ec || !tx.length) throw new Error(file.name + ": no pude leer la fecha o los movimientos del EC");
    const fn = file.name.match(/TC (NACIONAL|INTERNACIONAL) (.+?) \w{3}-\d\d\.pdf$/i);
    const titular = fn ? title(fn[2]) : title((g(t, /(?:NOMBRE DEL TITULAR|Nombre del Titular) (.+)/) || "Sin nombre").replace(/[ .]+$/, ""));
    const cid = `${banco}-${h.last4 || "0000"}-${tipo === "NACIONAL" ? "NAC" : "INT"}`;
    const card = {id: cid, banco, banco_nombre: banco === "BCHILE" ? "Banco de Chile" : "Scotiabank", titular, tipo, last4: h.last4, moneda: tipo === "NACIONAL" ? "CLP" : "USD",
      cuenta: banco === "BCHILE" ? "2-1-01-14" : "2-1-01-17", archivo: file.name, ...h};
    tx.forEach((x, i) => Object.assign(x, {id: `${cid}-${String(i + 1).padStart(3, "0")}`, card: cid, moneda: card.moneda, kind: kindOf(x.desc)}));
    // control: el EC debe cuadrar
    const s = tx.reduce((a, x) => a + x.monto, 0);
    const esperado = (h.facturado_anterior || 0) + s; // los pagos y traspasos ya vienen como movimientos
    card.cuadra = Math.abs(esperado - h.facturado) < (card.moneda === "USD" ? 0.02 : 1);
    return {card, tx};
  }

  /* ---------- Excel ---------- */
  async function readBook(file) {
    if (!window.XLSX) throw new Error("No se pudo cargar la librería de Excel (requiere internet)");
    if (/\.(csv|txt)$/i.test(file.name)) { // CSV propio: separador ; o , y campos entre comillas con saltos de línea
      const rows = csvRows(await textoDe(file)).map(r => r.map(v => /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v === "" ? null : v));
      return {SheetNames: ["CSV"], Sheets: {CSV: XLSX.utils.aoa_to_sheet(rows)}};
    }
    return XLSX.read(await file.arrayBuffer(), {cellDates: true});
  }
  async function textoDe(file) {
    const buf = await file.arrayBuffer();
    let t = new TextDecoder("utf-8").decode(buf);
    if (t.includes("\uFFFD")) t = new TextDecoder("windows-1252").decode(buf);
    return t.replace(/^\uFEFF/, "");
  }
  function csvRows(t) {
    const muestra = t.split(/\r?\n/).slice(0, 15).join("\n"), cuenta = c => muestra.split(c).length;
    const sep = cuenta(";") > cuenta(",") ? ";" : cuenta("\t") > cuenta(",") ? "\t" : ",";
    const out = []; let row = [], cel = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += ch; continue; }
      if (ch === '"') q = true;
      else if (ch === sep) { row.push(cel); cel = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; row.push(cel); out.push(row); row = []; cel = ""; }
      else cel += ch;
    }
    if (cel !== "" || row.length) { row.push(cel); out.push(row); }
    return out.filter(r => r.some(v => v !== ""));
  }
  function sheetRows(ws) { return XLSX.utils.sheet_to_json(ws, {header: 1, raw: true, defval: null}); }
  function findHeader(rows, must) {
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const h = (rows[i] || []).map(norm);
      if (must.every(k => h.some(c => c.includes(k)))) return i;
    }
    return -1;
  }
  function tableFrom(wb, must, prefer) {
    const names = prefer ? [...wb.SheetNames].sort((a, b) => (norm(b).includes(prefer) ? 1 : 0) - (norm(a).includes(prefer) ? 1 : 0)) : wb.SheetNames;
    for (const n of names) {
      const rows = sheetRows(wb.Sheets[n]);
      const hi = findHeader(rows, must);
      if (hi >= 0) {
        const hdr = rows[hi].map(c => norm(c));
        const col = (...keys) => { for (const k of keys) { const i = hdr.findIndex(c => c === k); if (i >= 0) return i; } for (const k of keys) { const i = hdr.findIndex(c => c.includes(k)); if (i >= 0) return i; } return -1; };
        return {rows: rows.slice(hi + 1).filter(r => r && r.some(v => v !== null && v !== "")), col, sheet: n};
      }
    }
    return null;
  }
  const val = (r, i) => i >= 0 ? r[i] : null;

  // centros de costo (XX-000 = área, XX-YYY = grupo): pares código + nombre, en la hoja Params o en cualquier hoja
  function centrosDe(wb) {
    const C = {}, hojas = [...wb.SheetNames].sort((a, b) => (norm(b) === "PARAMS") - (norm(a) === "PARAMS"));
    for (const n of hojas) {
      for (const r of sheetRows(wb.Sheets[n])) for (let i = 0; r && i < r.length - 1; i++)
        if (typeof r[i] === "string" && /^\d\d-\d{3}$/.test(r[i].trim()) && typeof r[i + 1] === "string" && r[i + 1].trim()) C[r[i].trim()] = r[i + 1].trim();
      if (Object.keys(C).length) break;
    }
    return C;
  }
  // plan de cuentas: columnas código y nombre (1-1-01-01 | Caja), o el mayor de Softland ("1-1-01-01 Caja" en la primera columna)
  async function parsePlan(file) {
    const wb = await readBook(file), plan = {};
    for (const n of wb.SheetNames) {
      for (const r of sheetRows(wb.Sheets[n])) {
        if (!r) continue;
        for (let i = 0; i < Math.min(r.length, 4); i++) {
          const c = String(r[i] ?? "").trim();
          if (/^\d+(-\d+){2,}$/.test(c) && typeof r[i + 1] === "string" && r[i + 1].trim()) { if (!(c in plan)) plan[c] = r[i + 1].replace(/\s+/g, " ").trim(); break; }
          const m = c.match(/^(\d+(?:-\d+){2,})\s+(.+)$/);
          if (m) { if (!(m[1] in plan)) plan[m[1]] = m[2].replace(/\s+/g, " ").trim(); break; }
        }
      }
      if (Object.keys(plan).length) break;
    }
    if (!Object.keys(plan).length) throw new Error(file.name + ": no encontré cuentas (se espera una columna con el código, como 1-1-01-01, y otra con el nombre, o el mayor de Softland)");
    return plan;
  }
  async function parseClasificacion(file) {
    const wb = await readBook(file), T = tableFrom(wb, ["FECHA", "MONTO", "USUARIO"], "DATA");
    if (!T) throw new Error("No encontré la hoja con columnas Fecha, Monto y Usuario");
    const c = {f: T.col("FECHA"), d: T.col("DESCRIPCION"), m: T.col("MONTO"), mo: T.col("MONEDA"), o: T.col("ARCHIVO ORIGEN"), u: T.col("USUARIO"), bu: T.col("BU/AREA"),
      gl: T.col("DESCRIPCION RENDICION"), cta: T.col("CTA CONTABLE"), cd: T.col("DESCRIPCION CUENTA"), cc: T.col("CENTRO DE COSTO")};
    const rows = T.rows.filter(r => val(r, c.f) && typeof val(r, c.m) === "number").map(r => ({fecha: dmy(val(r, c.f)), desc: String(val(r, c.d) ?? ""), monto: val(r, c.m), moneda: val(r, c.mo) || "CLP",
      origen: val(r, c.o), usuario: val(r, c.u), bu: val(r, c.bu), glosa: val(r, c.gl), cuenta: val(r, c.cta), cuenta_desc: val(r, c.cd), cc: val(r, c.cc)}));
    return {rows, centros: centrosDe(wb)};
  }
  function cardOfClasif(r, cards) {
    const u = norm(r.usuario), intl = norm(r.origen).includes("INTERNACIONAL");
    const k = cards.find(k => { const p = norm(k.titular).split(" "); return u.includes(p[0]) && u.includes(p[p.length - 1]) && (k.tipo === "INTERNACIONAL") === intl; });
    return k ? k.id : null;
  }

  // todos = true (cuenta corriente): se guardan TODOS los cargos de la cartola; los que no son gasto (pagos de tarjeta, pagos masivos,
  // transferencias, impuestos...) quedan marcados como movimiento para conciliarlos con su respaldo, sin asiento automático
  async function parseCartola(file, bancoKey, todos) {
    const B = BANCOS[bancoKey];
    let rows = [];
    if (/\.pdf$/i.test(file.name)) {
      const t = await pdfText(file);
      const y = D.periodo.slice(0, 4);
      for (const line of t.split("\n")) {
        const m = line.match(/^(\d\d\/\d\d) (.+?) ((?:\d{1,3}(?:\.\d{3})+|\d+))(?: [\d.]+)?$/);
        if (!m || /SALDO|TRASPASO DE:|DEPOSITO|ABONO/i.test(m[2])) continue;
        const [d, mo] = m[1].split("/");
        rows.push({fecha: `${y}-${mo}-${d}`, desc: m[2].replace(/\s+(INTERNET|CENTRAL|OF\. \w+)$/, ""), doc: "", monto: numCl(m[3])});
      }
    } else {
      const T = tableFrom(await readBook(file), ["FECHA", "DESCRIP", "CARGO"]);
      if (!T) throw new Error("No encontré columnas Fecha, Descripción y Cargo en la cartola");
      const c = {f: T.col("FECHA"), d: T.col("DESCRIPCION", "DESCRIP"), doc: T.col("NUMERO DOCUMENTO", "N° DOCUMENTO", "DOCUMENTO"), cargo: T.col("CARGO", "CARGOS"), idr: T.col("ID RENDICION"),
        bu: T.col("BU/AREA"), gl: T.col("DESCRIPCION RENDICION"), cta: T.col("CTA CONTABLE"), cd: T.col("DESCRIPCION"), cc: T.col("CENTRO DE COSTO")};
      // la 2a "Descripción" (de la cuenta) va después de "Cta Contable"
      const hdrIdx = c.cta >= 0 ? c.cta + 1 : -1;
      for (const r of T.rows) {
        const cargo = val(r, c.cargo); const f = val(r, c.f);
        if (typeof cargo !== "number" || !cargo || !f) continue;
        if (typeof f === "number" && (f < 30000 || f > 80000)) continue; // filas de totales
        if (typeof f === "string" && !/^\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}/.test(f.trim())) continue; // detalle de nóminas Scotiabank (RUT del beneficiario en la columna fecha)
        rows.push({fecha: dmy(f), desc: String(val(r, c.d) ?? ""), doc: val(r, c.doc), monto: Math.abs(cargo), id_rend: val(r, c.idr), bu: val(r, c.bu), glosa: val(r, c.gl),
          cuenta: val(r, c.cta), cuenta_desc: hdrIdx >= 0 ? val(r, hdrIdx) : null, cc: val(r, c.cc)});
      }
    }
    const total = rows.length;
    if (todos) rows = rows.map(r => PAGO_TC.test(r.desc) ? {...r, mov: "pagotc"} : MASIVO.test(r.desc.trim()) ? {...r, mov: "masivo", masivo_id: r.desc.trim().match(MASIVO)[2]} : NO_GASTO.test(r.desc) || /IMPTO|IMPUESTO|ALTOVALOR|PAGO POR SWEB|^TEF\b/i.test(r.desc) ? {...r, mov: "otro"} : r);
    else rows = rows.filter(r => !PAGO_TC.test(r.desc) && !NO_GASTO.test(r.desc)); // débito: pagos de tarjeta van en Pagos; el resto no es gasto
    rows.excluidos = total - rows.length;
    const out = rows.map(r => ({...r, banco: bancoKey, banco_nombre: B.nombre, cuenta_banco: B.cuenta, archivo: file.name}));
    out.excluidos = rows.excluidos;
    return out;
  }

  // pagos de tarjeta en la cartola de la cuenta corriente (Banco de Chile en PDF, Scotiabank en Excel)
  async function parsePagos(file, banco) {
    const B = BANCOS[banco], out = [];
    if (/\.pdf$/i.test(file.name)) {
      const t = await pdfText(file), y = D.periodo.slice(0, 4);
      for (const line of t.split("\n")) {
        const m = line.match(/^(\d\d\/\d\d)\s+(.+?)\s+((?:\d{1,3}(?:\.\d{3})+|\d+))(?:\s+[\d.]+)?\s*$/);
        if (!m || !PAGO_TC.test(m[2]) || /LINEA/i.test(m[2])) continue;
        const [d, mo] = m[1].split("/");
        out.push({fecha: `${y}-${mo}-${d}`, desc: m[2].replace(/\s+(INTERNET|CENTRAL|OF\. \w+)$/, ""), monto: numCl(m[3]), doc: ""});
      }
    } else {
      const wb = await readBook(file);
      for (const n of wb.SheetNames) for (const r of sheetRows(wb.Sheets[n])) {
        if (!r || !r[0] || !PAGO_TC.test(String(r[1] ?? ""))) continue;
        const f0 = r[0] instanceof Date ? r[0] : String(r[0]).trim();
        if (!(f0 instanceof Date) && !/^\d\d[-\/]\d\d[-\/]\d{4}/.test(f0)) continue;
        const monto = typeof r[3] === "number" ? Math.abs(r[3]) : numCl(r[3]);
        if (monto) out.push({fecha: dmy(f0), desc: String(r[1]).trim(), monto, doc: r[2] ?? ""});
      }
      if (!out.length) { // cartola con encabezados (Fecha, Descripción, Cargo)
        const T = tableFrom(wb, ["FECHA", "DESCRIP", "CARGO"]);
        if (T) { const c = {f: T.col("FECHA"), d: T.col("DESCRIPCION", "DESCRIP"), doc: T.col("NUMERO DOCUMENTO", "N° DOCUMENTO", "DOCUMENTO"), cargo: T.col("CARGO", "CARGOS")};
          for (const r of T.rows) { const d = String(val(r, c.d) ?? ""), m = val(r, c.cargo);
            if (val(r, c.f) && PAGO_TC.test(d) && m) out.push({fecha: dmy(val(r, c.f)), desc: d.trim(), monto: Math.abs(typeof m === "number" ? m : numCl(m)), doc: val(r, c.doc) ?? ""}); } }
      }
    }
    return out.map((p, i) => ({...p, id: `PAGO-${banco}-${String(i + 1).padStart(3, "0")}`, banco, cuenta_banco: B.cuenta, archivo: file.name}));
  }

  /* ---------- pagos masivos de Scotiabank ----------
     En la cartola de la cuenta corriente, "PROVEEDORES  20261113151742724" o "REMUNERACION 20261113100000420" es el cargo de una nómina;
     "RECH PROVEEDO20261106163120382" devuelve lo rechazado de esa nómina. El detalle viene en el Excel "consulta-nomina-<número>.xls" de la web del banco. */
  const MASIVO = /^(PROVEEDORES|REMUNERACION(?:ES)?)\s+(\d{12,20})/i, RECHAZO = /^RECH\s*\S*?(\d{12,20})/i;
  async function parseMasivos(file) {
    if (/\.pdf$/i.test(file.name)) return [];
    const wb = await readBook(file), L = new Map();
    for (const n of wb.SheetNames) for (const r of sheetRows(wb.Sheets[n])) {
      if (!r) continue;
      const di = r.findIndex(c => typeof c === "string" && (MASIVO.test(c.trim()) || RECHAZO.test(c.trim()))); if (di < 1) continue;
      const d = String(r[di]).trim(), f = r[di - 1] ?? r[0];
      const num = c => typeof c === "number" ? Math.abs(c) : String(c ?? "").trim() ? Math.abs(numCl(String(c).replace("-", ""))) : 0;
      const cargo = num(r[di + 2]), abono = num(r[di + 3]);
      let m = d.match(MASIVO);
      if (m && cargo) { const x = L.get(m[2]) || {id: m[2], rech: 0}; Object.assign(x, {fecha: dmy(f), desc: d.replace(/\s+/g, " "), tipo: /^REMUN/i.test(m[1]) ? "Remuneraciones" : "Proveedores", monto: cargo}); L.set(m[2], x); }
      else if ((m = d.match(RECHAZO)) && abono) { const x = L.get(m[1]) || {id: m[1], rech: 0}; x.rech += abono; L.set(m[1], x); }
    }
    return [...L.values()].filter(x => x.monto);
  }
  const MES3 = {ENE: 1, JAN: 1, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SEP: 9, SET: 9, OCT: 10, NOV: 11, DIC: 12, DEC: 12};
  const fechaTxt = v => { if (v instanceof Date || typeof v === "number") return dmy(v); const m = norm(v).match(/^(\d{1,2})\s+([A-Z]{3})[A-Z]*\.?,?\s+(\d{4})/);
    return m && MES3[m[2]] ? `${m[3]}-${String(MES3[m[2]]).padStart(2, "0")}-${m[1].padStart(2, "0")}` : dmy(v); };
  async function parseNomina(file) {
    const wb = await readBook(file), rows = sheetRows(wb.Sheets[wb.SheetNames[0]]);
    const campo = k => { for (const r of rows) { if (!r) continue; const i = r.findIndex(c => norm(c) === k); if (i >= 0) return r[i + 1]; } return null; };
    const hi = rows.findIndex(r => r && r.some(c => norm(c) === "RUT") && r.some(c => norm(c) === "MONTO"));
    if (hi < 0) throw new Error(file.name + ': no parece una nómina de pago masivo de Scotiabank (faltan las columnas Nombre, Rut y Monto). Descárgala desde "Consulta de nóminas" en la web del banco.');
    const h = rows[hi].map(norm), col = (...ks) => h.findIndex(x => ks.includes(x));
    const c = {n: col("NOMBRE"), rut: col("RUT"), medio: col("MEDIO DE PAGO"), banco: col("BANCO"), cta: col("CUENTA N°", "CUENTA N", "CUENTA"), est: col("ESTADO"), m: col("MONTO"), ds: col("DESCRIPCION DEL PAGO", "DESCRIPCION")};
    const txt = (r, i) => i >= 0 ? String(r[i] ?? "").replace(/\s+/g, " ").trim() : "";
    const pagos = [];
    for (const r of rows.slice(hi + 1)) {
      if (!r || !txt(r, c.rut)) continue;
      pagos.push({nombre: txt(r, c.n), rut: txt(r, c.rut), medio: txt(r, c.medio), banco: txt(r, c.banco), cuenta: txt(r, c.cta), estado: txt(r, c.est),
        monto: typeof r[c.m] === "number" ? r[c.m] : numCl(r[c.m]), desc: txt(r, c.ds)});
    }
    if (!pagos.length) throw new Error(file.name + ": la nómina no trae pagos");
    const id = (file.name.match(/(\d{17,20})/) || [])[1] || null;
    const conv = String(campo("CONVENIO") ?? "");
    return {id, archivo: file.name, nombre: String(campo("NOMBRE NOMINA") ?? "").trim(), convenio: conv, tipo: /REMUNERA/i.test(conv) ? "Remuneraciones" : "Proveedores",
      estado: String(campo("ESTADO") ?? "").trim(), fecha_pago: fechaTxt(campo("FECHA DE PAGO")), fecha_cargo: fechaTxt(campo("FECHA DE CARGO")),
      pagos, total: pagos.reduce((a, p) => a + p.monto, 0), cuando: stamp()};
  }

  /* ---------- finiquitos del MIDT (Mi DT, Dirección del Trabajo) ----------
     Los finiquitos se pagan por TGR ("PAGO IMPTO TGR <rut>" en la cartola). El reporte trae un trabajador por fila:
     RUT y nombre del trabajador, fechas de contrato, fecha de ratificación, causal y MONTO A PAGAR. */
  async function parseMidt(file) {
    const T = tableFrom(await readBook(file), ["RUT TRABAJADOR", "MONTO A PAGAR"]);
    if (!T) throw new Error(file.name + ': no parece un reporte de finiquitos del MIDT (faltan las columnas "RUT TRABAJADOR" y "MONTO A PAGAR")');
    const c = {rut: T.col("RUT TRABAJADOR"), n: T.col("NOMBRE TRABAJADOR"), ini: T.col("FECHA INICIO CONTRATO"), fin: T.col("FECHA FIN CONTRATO"), rat: T.col("FECHA DE RATIFICACION DEL FINIQUITO"),
      cau: T.col("CAUSAL FINIQUITO"), m: T.col("MONTO A PAGAR"), res: T.col("EXISTE RESERVA DE DERECHOS")};
    const rows = T.rows.filter(r => val(r, c.rut)).map(r => { const m = val(r, c.m); return {rut: String(val(r, c.rut)).trim(), nombre: String(val(r, c.n) ?? "").replace(/\s+/g, " ").trim(),
      inicio: dmy(val(r, c.ini)), fin: dmy(val(r, c.fin)), ratificacion: val(r, c.rat) ? dmy(val(r, c.rat)) : "", causal: String(val(r, c.cau) ?? "").replace(/\s+/g, " ").trim(),
      monto: typeof m === "number" ? m : numCl(m), reserva: String(val(r, c.res) ?? "").trim(), archivo: file.name}; });
    if (!rows.length) throw new Error(file.name + ": el reporte del MIDT no trae finiquitos");
    return rows;
  }

  /* ---------- libro de remuneraciones (Buk) ----------
     Una fila por trabajador con RUT y SUELDO LÍQUIDO; también se usan ANTICIPO, BONO VACACIONES PAGADO (bono de vacaciones adelantado en la nómina de anticipo), SOBREGIRO, RETENCIÓN JUDICIAL, PRÉSTAMOS y DÍAS TRABAJADOS.
     Arriba trae "Periodo: Noviembre 2026". */
  async function parseLibroRem(file) {
    const wb = await readBook(file), T = tableFrom(wb, ["RUT", "SUELDO LIQUIDO"]);
    if (!T) throw new Error(file.name + ': no parece un libro de remuneraciones de Buk (faltan las columnas "RUT" y "SUELDO LÍQUIDO")');
    const c = {rut: T.col("RUT"), cod: T.col("CODIGO"), ap: T.col("AP PATERNO"), am: T.col("AP MATERNO"), nom: T.col("NOMBRES"), dias: T.col("DIAS TRABAJADOS"),
      liq: T.col("SUELDO LIQUIDO"), ant: T.col("ANTICIPO"), bvp: T.col("BONO VACACIONES PAGADO"), sob: T.col("SOBREGIRO"), rj: T.col("RETENCION JUDICIAL"), pre: T.col("PRESTAMOS/CREDITOS PERSONALES", "PRESTAMOS"),
      hab: T.col("TOTAL HABERES"), des: T.col("TOTAL DESCUENTOS")};
    const rows = [];
    for (const r of T.rows) {
      const n = i => { const v = val(r, i); return typeof v === "number" ? Math.round(v) : v ? numCl(v) : 0; };
      const rut = String(val(r, c.rut) ?? "").trim();
      if (!/^\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK]$/.test(rut)) continue; // totales y filas vacías
      rows.push({rut, codigo: String(val(r, c.cod) ?? "").trim(), nombre: [val(r, c.ap), val(r, c.am)].filter(Boolean).join(" ") + (val(r, c.nom) ? ", " + val(r, c.nom) : ""),
        dias: n(c.dias), liquido: n(c.liq), anticipo: n(c.ant), bonovac: n(c.bvp), sobregiro: n(c.sob), retencion: n(c.rj), prestamos: n(c.pre), haberes: n(c.hab), descuentos: n(c.des)});
    }
    if (!rows.length) throw new Error(file.name + ": el libro de remuneraciones no trae trabajadores");
    let periodo = "";
    for (const r of sheetRows(wb.Sheets[T.sheet]).slice(0, 10)) { const m = norm((r || []).join(" ")).match(/PERIODO:?\s*([A-Z]+)\s+(\d{4})/);
      if (m) { const i = MESES.findIndex(x => norm(x) === m[1]); if (i >= 0) periodo = `${m[2]}-${String(i + 1).padStart(2, "0")}`; break; } }
    return {rows, periodo};
  }

  // viajes de Cabify o Uber ("Cabify clasificado" / "Uber clasificado": hojas Consumption reports y PARAMS)
  // número con punto o coma decimal ("4718.00", "4.718,00", "13293")
  function numAny(v) {
    if (typeof v === "number") return v;
    let t = String(v ?? "").replace(/[^\d.,-]/g, "");
    if (!t) return NaN;
    const c = t.lastIndexOf(","), d = t.lastIndexOf(".");
    if (c > d) t = t.replace(/\./g, "").replace(",", "."); else if (c >= 0) t = t.replace(/,/g, "");
    return parseFloat(t);
  }
  // fecha de Uber: viene mes/día (11/17/2026) o mes-día (11-03-2026); si es ambigua se prefiere la que cae en el mes que se carga
  function fechaMD(v) {
    if (v instanceof Date) return dmy(v);
    const m = String(v || "").trim().match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
    if (!m) { const iso = String(v || "").match(/^(\d{4}-\d\d-\d\d)/); return iso ? iso[1] : ""; }
    const a = +m[1], b = +m[2], mes = +D.periodo.slice(5, 7);
    const [mm, dd] = a > 12 ? [b, a] : b > 12 ? [a, b] : a === mes ? [a, b] : b === mes ? [b, a] : [a, b];
    return `${m[3]}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  }
  // persona → centro de costo, tomado de los "clasificado" importados antes (hoja PARAMS)
  function paramsGuardados() {
    const P = {}, PRE = "gastosTCprod:imports:", ks = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PRE)) ks.push(k); }
    for (const k of ks.sort()) { const I = leerImp(k.slice(PRE.length)); for (const x of Object.values(I.movilidad || {})) Object.assign(P, x.params || {}); }
    return Object.assign(P, ...Object.values(IMP.movilidad || {}).map(x => x.params || {}));
  }
  const CTA_MOVILIDAD = "5-1-01-72"; // Taxi y Movilización, la cuenta que usan los "clasificado"
  // reporte original de Uber (CSV de transacciones) o de Cabify (invoice en CSV o XLS)
  function movilidadCruda(rows, kind, nombre) {
    const hi = rows.findIndex(r => r && r.some(c => ["CODIGO TICKET", "ID. DE VIAJE/PEDIDO"].includes(norm(c))));
    if (hi < 0) return null;
    const h = rows[hi].map(norm), col = (...ks) => { for (const k of ks) { const i = h.indexOf(k); if (i >= 0) return i; } return -1; };
    const esCabify = h.includes("CODIGO TICKET");
    if (esCabify !== (kind === "CABIFY")) throw new Error(`${nombre}: este archivo es de ${esCabify ? "Cabify" : "Uber"}. Impórtalo en la fila "Viajes ${esCabify ? "Cabify" : "Uber"}".`);
    const P = paramsGuardados(), out = [];
    if (esCabify) {
      const c = {code: col("CODIGO TICKET"), sol: col("SOLICITADO POR"), pas: col("PASAJERO"), tot: col("PRECIO TOTAL TRAS DESCUENTO"), imp: col("IMPORTE"), mon: col("DIVISA"), f: col("HORA DE INICIO DEL VIAJE"), est: col("ESTADO FINAL")};
      for (const r of rows.slice(hi + 1)) {
        const code = val(r, c.code); if (!code) continue;
        const monto = numAny(val(r, c.tot) ?? val(r, c.imp)); if (!(monto > 0)) continue;
        const persona = val(r, c.sol) || val(r, c.pas);
        out.push({code: String(code), persona, monto, moneda: val(r, c.mon) || "CLP", cuenta: CTA_MOVILIDAD, cc: P[norm(persona)] || null, en_tc: null, fuente: kind,
          fecha: String(val(r, c.f) || "").slice(0, 10), estado: val(r, c.est)});
      }
    } else {
      const c = {code: col("ID. DE VIAJE/PEDIDO"), n: col("NOMBRE"), a: col("APELLIDO"), t: col("TIPO DE TRANSACCION"), m: col("MONTO DE LA TRANSACCION (MONEDA LOCAL)"), mon: col("CODIGO DE LA MONEDA LOCAL"),
        clp: col("MONTO DE LA TRANSACCION CLP"), f: col("FECHA DE PEDIDO (LOCAL)", "FECHA DEL PEDIDO (UTC)"), gc: col("CODIGO DE GASTOS"), nota: col("NOTA DE GASTOS")};
      for (const r of rows.slice(hi + 1)) {
        const code = val(r, c.code), tipo = String(val(r, c.t) || "");
        if (!code || /PAYMENT|PAGO/i.test(tipo)) continue; // la fila "Payment" es el pago a Uber, no un viaje
        const monto = numAny(val(r, c.m)); if (!(monto > 0)) continue;
        const persona = [val(r, c.n), val(r, c.a)].filter(Boolean).join(" ");
        out.push({code: String(code), persona, monto, moneda: val(r, c.mon) || "CLP", monto_clp: numAny(val(r, c.clp)) || null, cuenta: CTA_MOVILIDAD, cc: P[norm(persona)] || null, en_tc: null, fuente: kind,
          fecha: fechaMD(val(r, c.f)), tipo, glosa: [val(r, c.gc), val(r, c.nota)].filter(x => x && !/^[-\s]*$/.test(String(x))).join(" · ")});
      }
    }
    if (!out.length) throw new Error(nombre + ": no encontré viajes con monto en el archivo");
    return out;
  }

  async function parseMovilidad(file, kind) {
    const wb = await readBook(file);
    const hoja = nom => { const n = wb.SheetNames.find(x => norm(x) === norm(nom)); return n ? sheetRows(wb.Sheets[n]) : null; };
    const cons = hoja("Consumption reports");
    if (!cons) {
      for (const n of wb.SheetNames) { const r = movilidadCruda(sheetRows(wb.Sheets[n]), kind, file.name); if (r) return r; }
      throw new Error(file.name + `: no reconozco el formato. Se espera el "${kind === "UBER" ? "Uber" : "Cabify"} clasificado" (hoja Consumption reports) o el reporte original ` +
        (kind === "UBER" ? "de transacciones de Uber (CSV)." : "de Cabify (invoice en CSV o XLS)."));
    }
    const params = {};
    for (const r of hoja("PARAMS") || []) if (r && r[1] && r[2]) params[norm(r[1])] = r[2];
    const U = kind === "UBER", out = [];
    for (const r of cons.slice(1)) {
      if (!r || !r[0]) continue;
      const monto = typeof r[2] === "number" ? r[2] : parseFloat(String(r[2]).replace(",", "."));
      if (isNaN(monto)) continue;
      out.push({code: r[0], persona: r[1], monto, moneda: U ? r[3] || "CLP" : "CLP", cuenta: U ? r[4] : r[3], cc: (U ? r[6] : r[5]) || params[norm(r[1])] || null,
        en_tc: U ? null : r[6] ?? null, fuente: kind});
    }
    out.params = params;
    return out;
  }

  // mayor anual de Softland (MAYORES ANUALES\AAAAfull.xlsx): cuentas de tarjeta hasta fin de mes + plan de cuentas
  async function parseMayor(file) {
    const wb = await readBook(file), rows = sheetRows(wb.Sheets[wb.SheetNames[0]]), hasta = finMes(D.periodo);
    const mayor = Object.fromEntries(Object.values(CUENTA_TC).map(c => [c, {lineas: [], saldo_inicial: null, nombre: ""}])), plan = {};
    // dos formatos de Softland: "1-1-01-01 Caja" en la primera columna (sin encabezado útil), o con encabezado CUENTA | DESCRIPCION | FECHA | ... | DEBE | HABER | SALDO | DESCRIPCION
    const hi = rows.findIndex(r => r && r.some(c => norm(c) === "CUENTA") && r.some(c => norm(c) === "DEBE"));
    const H = hi >= 0 ? rows[hi].map(norm) : null, ix = (k, last) => H ? (last ? H.lastIndexOf(k) : H.indexOf(k)) : -1;
    const C = H ? {cta: ix("CUENTA"), nom: ix("DESCRIPCION"), f: ix("FECHA"), comp: H.findIndex(x => x.includes("COMPROBANTE")), tipo: ix("TIPO"), aux: ix("AUXILIAR"),
      td: ix("TIPO DOC."), nd: ix("NUMERO DOC"), debe: ix("DEBE"), haber: ix("HABER"), saldo: ix("SALDO"), glosa: ix("DESCRIPCION", true)}
      : {cta: 0, nom: -1, f: 1, comp: 2, tipo: 3, aux: 7, td: 8, nd: 9, debe: 11, haber: 12, saldo: 13, glosa: 14};
    for (const r of rows.slice(hi >= 0 ? hi + 1 : 1)) {
      if (!r || !r[C.cta]) continue;
      const s0 = String(r[C.cta]).trim(), code = s0.split(/\s+/)[0], nombre = (C.nom >= 0 ? String(r[C.nom] ?? "") : s0.slice(code.length)).replace(/\s+/g, " ").trim();
      if (!/^\d+-\d/.test(code)) continue;
      if (!(code in plan)) plan[code] = nombre;
      const o = mayor[code]; if (!o) continue;
      o.nombre = nombre;
      const f = dmy(r[C.f]), debe = Number(r[C.debe]) || 0, haber = Number(r[C.haber]) || 0, saldo = Number(r[C.saldo]) || 0;
      if (o.saldo_inicial === null) o.saldo_inicial = saldo - debe + haber;
      if (f > hasta) continue;
      o.lineas.push({fecha: f, comp: r[C.comp], tipo: r[C.tipo], aux: r[C.aux], tipo_doc: r[C.td], num_doc: r[C.nd], debe, haber, saldo, glosa: r[C.glosa]});
    }
    for (const o of Object.values(mayor)) if (o.saldo_inicial === null) o.saldo_inicial = 0;
    if (!Object.keys(plan).length) throw new Error(file.name + ": no parece un mayor de Softland (primera columna: código y nombre de la cuenta)");
    return {mayor, plan};
  }

  async function parseLibro(file) {
    const T = tableFrom(await readBook(file), ["FOLIO", "RAZON SOCIAL"], "LIBRO");
    if (!T) throw new Error("No encontré columnas Folio y Razón Social (libro de compra del SII)");
    const c = {id: T.col("ID INTERNO"), rut: T.col("RUT PROVEEDOR"), rz: T.col("RAZON SOCIAL"), fo: T.col("FOLIO"), td: T.col("TIPO DOC"), f: T.col("FECHA DOCTO"),
      tot2: T.col("MONTO TOTAL2"), tot: T.col("MONTO TOTAL"), cta: T.col("CUENTA"), cc: T.col("CENTRO COSTO"), ds: T.col("DESCRIPCION")};
    // el SII a veces exporta nombres con acentos mal codificados ("COMPAÃ‘IA"): se reparan
    const W = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
    const fix = v => { if (typeof v !== "string" || !/[ÃÂ]/.test(v)) return v;
      const by = []; for (const ch of v) { const k = ch.charCodeAt(0), w = W.indexOf(ch); if (w >= 0) by.push(0x80 + w); else if (k < 256) by.push(k); else return v; }
      try { return new TextDecoder("utf-8", {fatal: true}).decode(new Uint8Array(by)); } catch (e) { return v; } };
    return T.rows.filter(r => val(r, c.fo)).map(r => ({id_interno: val(r, c.id), rut: val(r, c.rut), razon: fix(val(r, c.rz)), folio: val(r, c.fo), tipo_doc: val(r, c.td), fecha: dmy(val(r, c.f)),
      total: Number(val(r, c.tot2) ?? val(r, c.tot)) || 0, cuenta: val(r, c.cta), cc: val(r, c.cc), desc: val(r, c.ds)}));
  }

  async function parseRendiciones(file) {
    const T = tableFrom(await readBook(file), ["ID", "MONTO"], "RENDICIONES");
    if (!T) throw new Error("No encontré la hoja de rendiciones (columnas ID y Monto)");
    const c = {id: T.col("ID"), p: T.col("CREE PAR", "CREADO POR"), f: T.col("FECHA DE TRANSACCION", "FECHA"), d: T.col("DESCRIPCION (INGRESAR EN MAYOR)", "DESCRIPCION"),
      m: T.col("MONTO (CLP)", "MONTO"), medio: T.col("CENTRO COSTO2", "MEDIO"), e: T.col("ESTADO DE APROBACION"), dv: T.col("DIVISA"), sp: T.col("STATUS PAGO"),
      cta: T.col("CTA CONTABLE"), cc: T.col("CENTRO DE COSTO"), cat: T.col("CENTRO COSTO"), bu: T.col("BU/AREA")};
    const txt = v => v == null ? "" : String(v).trim(), ok = v => txt(v) && !/^(-|#N\/A)$/i.test(txt(v));
    const out = T.rows.filter(r => val(r, c.id) !== null && !isNaN(Number(val(r, c.id)))).map(r => {
      const x = {id: Number(val(r, c.id)), persona: val(r, c.p), fecha: dmy(val(r, c.f)), desc: val(r, c.d), monto: Number(val(r, c.m)) || 0, medio: val(r, c.medio), estado: val(r, c.e),
        divisa: val(r, c.dv) || "CLP", status_pago: val(r, c.sp), cuenta: ok(val(r, c.cta)) ? txt(val(r, c.cta)) : null, cc: ok(val(r, c.cc)) ? txt(val(r, c.cc)) : null,
        categoria: txt(val(r, c.cat)), bu: txt(val(r, c.bu)), archivo: file.name};
      // base completa (sin cuenta ni centro de costo): el centro de costo sale del área (BU) y el grupo de la categoría; la cuenta se sugiere por categoría
      if (!x.cc) { const a = RENDAREA[x.bu.toUpperCase()], g = RENDGRUPO[x.categoria.split(" - ")[0].trim()]; if (a && g) x.cc = `${a}-${String(g).padStart(3, "0")}`; }
      if (!x.cuenta) { const k = RENDCTA[x.categoria.split(" - ")[0].trim()]; if (k) { x.cuenta = k; x.cuenta_sugerida = true; } }
      return x;
    });
    out.conCuenta = c.cta >= 0; return out;
  }
  // tablas de la hoja Params de las rendiciones mensuales; la cuenta sugerida es la más usada para cada categoría
  const RENDAREA = {GOB: 20, BIS: 21, BU1: 21, BIT: 22, LS: 22, BU2: 22, OPS: 23, FIN: 24, ADV: 25, AXE: 26, REC: 27, PIO: 28, COM: 29, ITO: 30, OTROS: 31, DOV: 32};
  const RENDGRUPO = {"RepCosts&Gifts": 19, IndirectExp: 18, DirectExp: 17, DirectExpenses: 17, OtherOfficeExp: 4, ITCosts: 6, LegalAccount: 10, Taxes: 12, Training: 2, "Post and Telecom Expenses": 3, HQCosts: 23};
  const RENDCTA = {"RepCosts&Gifts": "5-1-01-48", IndirectExp: "5-1-01-48", DirectExp: "5-1-01-48", DirectExpenses: "5-1-01-48", HQCosts: "5-1-01-48", OtherOfficeExp: "5-1-01-31",
    "Post and Telecom Expenses": "5-1-01-31", LegalAccount: "5-1-01-35", ITCosts: "5-1-01-79", Training: "5-1-01-56"};

  /* ---------- almacenamiento y aplicación ---------- */
  let IMP = {};
  try { IMP = JSON.parse(localStorage.getItem(IKEY) || "{}"); } catch (e) { IMP = {}; }
  const saveImp = () => localStorage.setItem(IKEY, JSON.stringify(IMP));
  async function guardarMasivos(file, banco) {
    if (banco !== "SCOTIA") return [];
    const rows = await parseMasivos(file); if (!rows.length) return [];
    IMP.masivos = IMP.masivos || {}; IMP.masivos[banco] = {rows, archivo: file.name, cuando: stamp()};
    return [`${rows.length} pagos masivos (Proveedores y Remuneraciones): su detalle se importa en el asistente de pagos masivos`];
  }

  // cargos de cartola precargados (débito Scotia) con el mismo formato que los importados
  D.cartola_cargos = (D.debito || []).filter(r => !PAGO_TC.test(r.desc) && !NO_GASTO.test(r.desc)).map(r => ({...r, banco: "SCOTIA_DEB", banco_nombre: BANCOS.SCOTIA_DEB.nombre, cuenta_banco: BANCOS.SCOTIA_DEB.cuenta}));
  D.archivos = D.archivos || {};
  D.fuente = {}; // clave de importación → fecha y hora en que se importó (sin clave: datos precargados o nada)
  D.movilidad = D.movilidad || []; D.pagos = D.pagos || []; D.mayor = D.mayor || {}; D.plan_cuentas = D.plan_cuentas || {}; D.centros_costo = D.centros_costo || {};

  if (IMP.tc) {
    const ids = new Set(IMP.tc.cards.map(c => c.id));
    D.cards = D.cards.filter(c => !ids.has(c.id)).concat(IMP.tc.cards);
    D.ec_tx = D.ec_tx.filter(x => !ids.has(x.card)).concat(IMP.tc.ec_tx);
    D.archivos.tc = D.cards.map(c => c.archivo); D.fuente.tc = IMP.tc.cuando;
  }
  // la clasificación TC del banco ya no se usa (se clasifica en la app): una importada antes se ignora
  // si la clasificación se importó antes que los EC, se vuelve a buscar la tarjeta de cada fila
  D.clasificacion.forEach(r => { if (!r.card) r.card = cardOfClasif(r, D.cards.filter(k => !k.virtual)); });
  // pagos masivos de la cartola y sus nóminas
  D.masivos = IMP.masivos && IMP.masivos.SCOTIA ? IMP.masivos.SCOTIA.rows : [];
  D.nominas = Object.entries(IMP.nominas || {}).map(([k, n]) => ({...n, key: k}));
  if (D.nominas.length) D.fuente.nominas = D.nominas.map(n => n.cuando).sort().slice(-1)[0];
  // remuneraciones: libro Buk del mes y nóminas del mes siguiente (rezagos pagados a inicios de M+1)
  D.remu = IMP.remu ? IMP.remu.rows : [];
  if (IMP.remu) { D.archivos.remu = IMP.remu.archivo; D.fuente.remu = IMP.remu.cuando; }
  D.nominas_sig = window.TC_MES_SIG ? Object.entries(leerImp(window.TC_MES_SIG).nominas || {}).map(([k, n]) => ({...n, key: k})) : [];
  if (IMP.pagos) for (const [b, x] of Object.entries(IMP.pagos)) {
    D.pagos = D.pagos.filter(p => p.banco !== b).concat(x.rows); D.archivos["pagos:" + b] = x.archivo; D.fuente["pagos:" + b] = x.cuando;
  }
  if (IMP.movilidad) for (const [k, x] of Object.entries(IMP.movilidad)) {
    D.movilidad = D.movilidad.filter(m => m.fuente !== k || m.mes_anterior).concat(x.rows); D.archivos["movilidad:" + k] = x.archivo; D.fuente["movilidad:" + k] = x.cuando;
  }
  if (IMP.mayor) { D.mayor = IMP.mayor.mayor; D.archivos.mayor = IMP.mayor.archivo; D.fuente.mayor = IMP.mayor.cuando; }
  // plan de cuentas y centros de costo: no son de un mes, viven en Configuración (una sola clave para todos los meses)
  let CAT = {};
  try { CAT = JSON.parse(localStorage.getItem(CKEY) || "{}"); } catch (e) { CAT = {}; }
  const saveCat = () => localStorage.setItem(CKEY, JSON.stringify(CAT));
  // finiquitos del MIDT: no son de un mes (un reporte de septiembre trae finiquitos que se pagan en octubre), se acumulan
  const MKEY = "gastosTCprod:midt";
  let MIDT = []; try { MIDT = JSON.parse(localStorage.getItem(MKEY) || "[]"); } catch (e) { MIDT = []; }
  const llaveMidt = r => `${r.rut}|${r.fin}|${r.monto}`;
  D.midt = MIDT;
  if (!CAT.plan || !CAT.centros) { // traspaso único desde lo importado antes por mes (mayor y clasificación)
    const PRE = "gastosTCprod:imports:", ks = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PRE)) ks.push(k); }
    let cambio = false;
    for (const k of ks.sort().reverse()) {
      const I = leerImp(k.slice(PRE.length));
      if (!CAT.plan && I.mayor && I.mayor.plan && Object.keys(I.mayor.plan).length) { CAT.plan = {map: I.mayor.plan, archivo: I.mayor.archivo, cuando: I.mayor.cuando}; cambio = true; }
      if (!CAT.centros && I.centros && Object.keys(I.centros.map || {}).length) { CAT.centros = {map: I.centros.map, archivo: I.centros.archivo, cuando: I.centros.cuando}; cambio = true; }
    }
    if (cambio) saveCat();
  }
  if (CAT.plan) Object.assign(D.plan_cuentas, CAT.plan.map);
  if (CAT.centros) Object.assign(D.centros_costo, CAT.centros.map);
  if (IMP.cartola) {
    const bancos = new Set(Object.keys(IMP.cartola.bancos));
    D.cartola_cargos = D.cartola_cargos.filter(r => !bancos.has(r.banco)).concat(...Object.values(IMP.cartola.bancos).map(b => b.rows));
    D.archivos.cartola = Object.values(IMP.cartola.bancos).map(b => b.archivo).join(", "); D.fuente.cartola = IMP.cartola.cuando;
  }
  if (IMP.libro) { D.libro_compra = IMP.libro.rows.concat(D.libro_compra.filter(x => x.mes_anterior)); D.archivos.libro = IMP.libro.archivo; D.fuente.libro = IMP.libro.cuando; }
  if (IMP.rendiciones) {
    const ids = new Set(IMP.rendiciones.rows.map(r => String(r.id)));
    D.rendiciones = D.rendiciones.filter(r => !ids.has(String(r.id))).concat(IMP.rendiciones.rows.map(r => r.fecha && !r.fecha.startsWith(D.periodo) ? {...r, mes_anterior: true} : r));
    D.archivos.rendiciones = IMP.rendiciones.archivo; D.fuente.rendiciones = IMP.rendiciones.cuando;
  }
  if (IMP.rendman) { D.rendiciones = D.rendiciones.filter(r => r.id !== 1).concat(IMP.rendman.rows.map(r => ({...r, manual_archivo: true})));
    if (!IMP.rendiciones) { D.archivos.rendiciones = IMP.rendman.archivo; D.fuente.rendiciones = IMP.rendman.cuando; } }
  // mes anterior importado: facturas y viajes que llegaron tarde también sirven para conciliar este mes
  const ANT = leerImp(sumMes(D.periodo, -1));
  if (ANT.libro && !D.libro_compra.some(x => x.mes_anterior)) D.libro_compra = D.libro_compra.concat(ANT.libro.rows.map(x => ({...x, mes_anterior: true})));
  if (ANT.rendiciones) { const ids = new Set(D.rendiciones.map(r => String(r.id))); D.rendiciones = D.rendiciones.concat(ANT.rendiciones.rows.filter(r => !ids.has(String(r.id)) && (!r.fecha || r.fecha < D.periodo)).map(r => ({...r, mes_anterior: true}))); }
  if (ANT.movilidad) for (const [k, x] of Object.entries(ANT.movilidad))
    if (!D.movilidad.some(m => m.fuente === k && m.mes_anterior)) D.movilidad = D.movilidad.concat(x.rows.map(m => ({...m, mes_anterior: true})));
  // mes siguiente (M+1) armado con lo importado en ese mes, si no vino precargado
  if (!window.TC_NEXT && window.TC_MES_SIG) {
    const S = leerImp(window.TC_MES_SIG);
    if (S.tc || S.pagos || S.libro || S.rendiciones) {
      const cards = S.tc ? S.tc.cards : [];
      window.TC_NEXT = {periodo: window.TC_MES_SIG, importado: true, cards, ec_tx: S.tc ? S.tc.ec_tx : [], pagos: [].concat(...Object.values(S.pagos || {}).map(x => x.rows)),
        libro_compra: S.libro ? S.libro.rows : [], rendiciones: S.rendiciones ? S.rendiciones.rows : [],
        archivos: {tc: cards.map(c => c.archivo), libro: S.libro ? S.libro.archivo : "", rendiciones: S.rendiciones ? S.rendiciones.archivo : ""}};
    }
  }

  // tarjetas virtuales para los cargos de cartola (una por banco)
  for (const k of [...new Set(D.cartola_cargos.map(r => r.banco))]) {
    const r0 = D.cartola_cargos.find(r => r.banco === k);
    const [y, m] = D.periodo.split("-").map(Number);
    D.cards.push({id: "CART-" + k, banco: k, banco_nombre: r0.banco_nombre, titular: r0.banco_nombre, tipo: "CARTOLA", last4: "", moneda: "CLP", cuenta: r0.cuenta_banco,
      archivo: r0.archivo, fecha_ec: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), desde: D.periodo + "-01", hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), facturado: 0, virtual: true});
  }
  D.cartola_cargos.forEach((r, i) => D.ec_tx.push({id: `CART-${r.banco}-${String(i + 1).padStart(3, "0")}`, card: "CART-" + r.banco, fecha: r.fecha, ref: r.doc ?? "", desc: r.desc, monto: r.monto,
    moneda: "CLP", kind: r.mov ? "movimiento" : /SEGURO|MANTENCION|PLAN CTA/i.test(r.desc) ? "comision" : ["comision", "interes", "impuesto"].includes(kindOf(r.desc)) ? kindOf(r.desc) : "compra", src: "cartola", cart: r}));

  const stamp = () => new Date().toLocaleString("es-CL", {dateStyle: "short", timeStyle: "short"});

  /* ---------- archivos repetidos: se comparan los datos leídos con todo lo ya importado (este mes y otros meses) ---------- */
  const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const mesNom = m => { const [y, mm] = m.split("-").map(Number); return MESES[mm - 1] + " " + y; };
  const LLAVE = {
    tc: x => `${x.card}|${x.fecha}|${x.monto}|${x.ref || x.desc}`,
    clasificacion: r => `${r.fecha}|${r.monto}|${r.desc}|${r.usuario}`,
    cartola: r => `${r.fecha}|${r.monto}|${r.desc}|${r.doc ?? ""}`,
    pagos: r => `${r.fecha}|${r.monto}|${r.desc}`,
    libro: r => `${r.rut}|${r.folio}|${r.tipo_doc}`,
    rendiciones: r => String(r.id),
    movilidad: r => String(r.code)
  };
  // lo ya importado de un tipo: [{mes, destino, donde, archivo, cuando, rows}]
  function importados(tipo) {
    const out = [], PRE = "gastosTCprod:imports:";
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i); if (!k || !k.startsWith(PRE)) continue;
      const mes = k.slice(PRE.length), I = mes === D.periodo ? IMP : leerImp(mes), x = I[tipo];
      if (!x) continue;
      if (tipo === "tc") for (const c of x.cards) out.push({mes, destino: c.id, donde: `la tarjeta de ${c.titular} (${c.tipo.toLowerCase()})`, archivo: c.archivo, cuando: x.cuando, rows: x.ec_tx.filter(t => t.card === c.id)});
      else if (tipo === "cartola") for (const [b, y] of Object.entries(x.bancos || {})) out.push({mes, destino: b, donde: "los cargos de " + BANCOS[b].nombre, archivo: y.archivo, cuando: x.cuando, rows: y.rows});
      else if (tipo === "pagos") for (const [b, y] of Object.entries(x)) out.push({mes, destino: b, donde: "los pagos de " + BANCOS[b].nombre, archivo: y.archivo, cuando: y.cuando, rows: y.rows});
      else if (tipo === "movilidad") for (const [b, y] of Object.entries(x)) out.push({mes, destino: b, donde: "los viajes de " + (b === "UBER" ? "Uber" : "Cabify"), archivo: y.archivo, cuando: y.cuando, rows: y.rows});
      else if (tipo === "rendiciones") out.push({mes, destino: tipo, donde: "", archivo: x.archivo, cuando: x.cuando, rows: (x.rows || []).filter(r => !r.fecha || r.fecha.startsWith(mes))});
      else out.push({mes, destino: tipo, donde: "", archivo: x.archivo, cuando: x.cuando, rows: x.rows || []});
    }
    return out;
  }
  // avisos si los datos nuevos ya están cargados: idénticos a lo de esta misma fuente, o (en más de la mitad) en otra fuente u otro mes
  function repetido(tipo, rows, destino) {
    const f = LLAVE[tipo], nuevas = new Set(rows.map(f)), avisos = [];
    if (!nuevas.size) return avisos;
    for (const o of importados(tipo)) {
      const viejas = new Set(o.rows.map(f)); let n = 0;
      for (const k of nuevas) if (viejas.has(k)) n++;
      if (!n) continue;
      const ref = `archivo "${o.archivo}", importado ${o.cuando}`;
      if (o.mes === D.periodo && o.destino === destino) {
        if (n === nuevas.size && viejas.size === nuevas.size) avisos.push(`Los datos son idénticos a lo que ya está cargado (${ref}). Importarlo otra vez no cambia nada.`);
      } else if (n / nuevas.size >= 0.5) {
        avisos.push(`${n === nuevas.size ? "Todos los" : n + " de " + nuevas.size} registros ya están importados en ${o.mes === D.periodo ? "este mes" : mesNom(o.mes)}${o.donde ? ", en " + o.donde : ""} (${ref}).` +
          (o.mes !== D.periodo ? ` ¿Estás en el mes correcto? Estás cargando ${mesNom(D.periodo)}.` : o.destino !== destino ? " Revisa que elegiste la fuente o el banco correcto." : ""));
      }
    }
    return avisos;
  }
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // pide confirmación; si el usuario cancela, no se guarda nada
  function confirmar(avisos) {
    avisos = [...new Set(avisos)];
    if (!avisos.length) return [];
    if (!window.confirm("Parece un archivo repetido.\n\n" + avisos.map(a => "• " + a).join("\n\n") + "\n\n¿Importarlo de todas formas?")) {
      const e = new Error("Importación cancelada: el archivo parecía repetido. " + avisos.join(" ")); e.cancelado = true; throw e;
    }
    return ["Aviso aceptado: " + avisos.join(" ")];
  }
  window.IMPORTADORES = {
    BANCOS,
    async tc(files) {
      const res = [], errs = [];
      for (const f of files) { try { res.push(await parseEC(f)); } catch (e) { errs.push(e.message); } }
      if (!res.length) throw new Error(errs.join("\n"));
      const av = [], vistos = new Map();
      for (const r of res) {
        if (vistos.has(r.card.id)) av.push(`Elegiste dos estados de cuenta de la misma tarjeta (${r.card.titular}, ${r.card.tipo.toLowerCase()}): "${vistos.get(r.card.id)}" y "${r.card.archivo}". Queda solo el último.`);
        vistos.set(r.card.id, r.card.archivo);
        av.push(...repetido("tc", r.tx, r.card.id).map(a => `${r.card.archivo}: ${a}`));
      }
      const aceptado = confirmar(av);
      const prev = IMP.tc || {cards: [], ec_tx: []};
      const ids = new Set(res.map(r => r.card.id));
      IMP.tc = {cards: prev.cards.filter(c => !ids.has(c.id)).concat(res.map(r => r.card)), ec_tx: prev.ec_tx.filter(x => !ids.has(x.card)).concat(...res.map(r => r.tx)), cuando: stamp()};
      saveImp();
      return {ok: res.map(r => `${r.card.titular} ${r.card.tipo.toLowerCase()} (${r.tx.length} movimientos${r.card.cuadra ? "" : ", NO cuadra con el facturado"})`).concat(aceptado), errs};
    },
    async clasificacion(file) {
      const {rows, centros} = await parseClasificacion(file);
      rows.forEach(r => r.card = cardOfClasif(r, D.cards));
      const aceptado = confirmar(repetido("clasificacion", rows, "clasificacion"));
      IMP.clasificacion = {rows, archivo: file.name, cuando: stamp()};
      saveImp();
      return {ok: [`${rows.length} filas (${rows.filter(r => !r.card).length} sin tarjeta reconocida)`].concat(aceptado), errs: []};
    },
    // Configuración: catálogos que valen para todos los meses
    async centros(file) {
      const map = centrosDe(await readBook(file)), n = Object.keys(map).length;
      if (!n) throw new Error(file.name + ": no encontré centros de costo (pares de código XX-YYY y nombre, por ejemplo en la hoja Params)");
      const aceptado = confirmar(CAT.centros && igual(CAT.centros.map, map) ? [`Los centros de costo son idénticos a los ya cargados (archivo "${CAT.centros.archivo}", importado ${CAT.centros.cuando}).`] : []);
      CAT.centros = {map, archivo: file.name, cuando: stamp()}; saveCat();
      return {ok: [`${n} centros de costo`].concat(aceptado), errs: []};
    },
    async plan(file) {
      const map = await parsePlan(file), n = Object.keys(map).length;
      const aceptado = confirmar(CAT.plan && igual(CAT.plan.map, map) ? [`El plan de cuentas es idéntico al ya cargado (archivo "${CAT.plan.archivo}", importado ${CAT.plan.cuando}).`] : []);
      CAT.plan = {map, archivo: file.name, cuando: stamp()}; saveCat();
      return {ok: [`${n} cuentas en el plan de cuentas`].concat(aceptado), errs: []};
    },
    // archivo PARAMS: hojas Area (Area, AreaID), GrupoCuentas (Grupo, GrupoID) y Cuentas (Cuenta, Descripcion).
    // El centro de costo es área-grupo: XX-000 es el área y XX-YYY el grupo de cuentas dentro del área.
    async params(file) {
      const wb = await readBook(file);
      const hoja = (...ns) => { const n = wb.SheetNames.find(x => ns.includes(norm(x).replace(/\s+/g, ""))); return n ? sheetRows(wb.Sheets[n]) : null; };
      const A = hoja("AREA", "AREAS"), G = hoja("GRUPOCUENTAS", "GRUPODECUENTAS", "GRUPOS"), C = hoja("CUENTAS", "PLANDECUENTAS");
      if (!A && !G && !C) throw new Error(file.name + ': no encontré las hojas "Area", "GrupoCuentas" ni "Cuentas" del archivo PARAMS');
      const ok = [], aviso = [];
      const pares = rows => (rows || []).slice(1).filter(r => r && r[0] != null && r[1] != null && String(r[0]).trim() !== "");
      if (C) {
        const map = {};
        for (const r of pares(C)) { const c = String(r[0]).trim(); if (/^\d+(-\d+)+$/.test(c)) map[c] = String(r[1]).replace(/\s+/g, " ").trim(); }
        if (!Object.keys(map).length) aviso.push('la hoja "Cuentas" no trae cuentas con código (1-1-01-01)');
        else { CAT.plan = {map, archivo: file.name, cuando: stamp()}; ok.push(`${Object.keys(map).length} cuentas`); }
      } else aviso.push('falta la hoja "Cuentas"');
      if (A && G) {
        const areas = {}, grupos = {};
        for (const r of pares(A)) { const id = parseInt(r[1], 10); if (isNaN(id)) continue; const k = String(id).padStart(2, "0"), n = String(r[0]).trim();
          areas[k] = areas[k] && !areas[k].split(" / ").includes(n) ? areas[k] + " / " + n : areas[k] || n; }
        for (const r of pares(G)) { const id = parseInt(r[1], 10); if (!isNaN(id)) grupos[String(id).padStart(3, "0")] = String(r[0]).replace(/\s+/g, " ").trim(); }
        const map = {};
        for (const [a, an] of Object.entries(areas)) { map[a + "-000"] = an; for (const [g, gn] of Object.entries(grupos)) map[a + "-" + g] = gn; }
        if (!Object.keys(areas).length || !Object.keys(grupos).length) aviso.push('las hojas "Area" o "GrupoCuentas" no traen códigos');
        else { CAT.centros = {map, areas, grupos, archivo: file.name, cuando: stamp()}; ok.push(`${Object.keys(areas).length} áreas y ${Object.keys(grupos).length} grupos de cuentas (${Object.keys(map).length} centros de costo)`); }
      } else aviso.push('faltan las hojas "Area" y "GrupoCuentas"');
      if (!ok.length) throw new Error(file.name + ": " + aviso.join("; "));
      saveCat();
      return {ok: ok.concat(aviso.length ? ["Ojo: " + aviso.join("; ")] : []), errs: []};
    },
    catalogo(k) { return CAT[k] || null; },
    quitarCatalogo(k) { delete CAT[k]; saveCat(); },
    async cartola(file, banco) {
      const cc = !!CUENTA_TC[banco], rows = await parseCartola(file, banco, cc);
      const ok = [cc ? `${rows.length} cargos de ${BANCOS[banco].nombre}` : `${rows.length} cargos de ${BANCOS[banco].nombre} (${rows.excluidos} movimientos excluidos por no ser gasto: pagos de tarjeta, proveedores, traspasos, sueldos, inversiones)`];
      ok.push(...confirmar(repetido("cartola", rows, banco)));
      IMP.cartola = IMP.cartola || {bancos: {}};
      IMP.cartola.bancos[banco] = {rows, archivo: file.name}; IMP.cartola.cuando = stamp();
      // la misma cartola trae los pagos de tarjeta de esa cuenta corriente
      if (CUENTA_TC[banco]) { const pg = await parsePagos(file, banco); if (pg.length) { IMP.pagos = IMP.pagos || {}; IMP.pagos[banco] = {rows: pg, archivo: file.name, cuando: stamp()}; ok.push(`${pg.length} pagos de tarjeta`); } }
      ok.push(...await guardarMasivos(file, banco));
      saveImp();
      return {ok, errs: []};
    },
    async pagos(file, banco) {
      const rows = await parsePagos(file, banco);
      const aceptado = confirmar(repetido("pagos", rows, banco));
      IMP.pagos = IMP.pagos || {}; IMP.pagos[banco] = {rows, archivo: file.name, cuando: stamp()};
      const todos = await parseCartola(file, banco, true);
      IMP.cartola = IMP.cartola || {bancos: {}}; IMP.cartola.bancos[banco] = {rows: todos, archivo: file.name}; IMP.cartola.cuando = stamp();
      const mas = await guardarMasivos(file, banco); saveImp();
      return {ok: [`${todos.length} cargos de la cartola (${rows.length} pagos de tarjeta)`].concat(mas, aceptado), errs: []};
    },
    async movilidad(file, kind) {
      const rows = await parseMovilidad(file, kind);
      const aceptado = confirmar(repetido("movilidad", rows, kind));
      IMP.movilidad = IMP.movilidad || {};
      const params = rows.params || (IMP.movilidad[kind] && IMP.movilidad[kind].params) || null; // el reporte original no trae PARAMS: se conservan los anteriores
      IMP.movilidad[kind] = {rows, archivo: file.name, cuando: stamp(), params}; saveImp();
      const sinCc = rows.filter(r => !r.cc).length;
      return {ok: [`${rows.length} viajes de ${kind === "UBER" ? "Uber" : "Cabify"}` + (sinCc ? ` (${sinCc} sin centro de costo en el archivo)` : "")].concat(aceptado), errs: []};
    },
    async mayor(file) {
      const {mayor, plan} = await parseMayor(file);
      const aceptado = confirmar(IMP.mayor && igual(IMP.mayor.mayor, mayor) && igual(IMP.mayor.plan, plan) ? [`El mayor es idéntico al ya cargado para ${mesNom(D.periodo)} (archivo "${IMP.mayor.archivo}", importado ${IMP.mayor.cuando}). Importarlo otra vez no cambia nada.`] : []);
      IMP.mayor = {mayor, plan, archivo: file.name, cuando: stamp()}; saveImp();
      // las cuentas del mayor que falten en el plan de cuentas de Configuración se agregan ahí
      const nuevas = Object.keys(plan).filter(c => !CAT.plan || !(c in CAT.plan.map));
      if (nuevas.length) { CAT.plan = CAT.plan ? {...CAT.plan, map: {...CAT.plan.map, ...Object.fromEntries(nuevas.map(c => [c, plan[c]]))}} : {map: plan, archivo: file.name, cuando: stamp()}; saveCat(); }
      const mov = Object.entries(mayor).map(([c, m]) => `${c}: ${m.lineas.filter(l => l.fecha.startsWith(D.periodo)).length} movimientos del mes`);
      return {ok: [mov.join(", ")].concat(nuevas.length ? [`${nuevas.length} cuentas nuevas agregadas al plan de cuentas`] : [], aceptado), errs: []};
    },
    async libro(file) { const rows = await parseLibro(file);
      if (!rows.length) throw new Error(file.name + ": no se encontraron facturas. Usa el libro de compras del SII (Registro de Compras y Ventas, CSV o Excel) con columnas Folio, Razón Social, Fecha Docto y Monto Total.");
      const aceptado = confirmar(repetido("libro", rows, "libro"));
      IMP.libro = {rows, archivo: file.name, cuando: stamp()}; saveImp(); return {ok: [`${rows.length} documentos`].concat(aceptado), errs: []}; },
    // se puede subir la base completa de rendiciones: se guardan las con fecha de este mes y de los 3 meses anteriores
    // y del mes siguiente: sirven para conciliar cargos de este mes (p. ej. una compra rendida tarde), sin contar como pendientes; el resto se ignora
    // las filas con ID 1 son rendiciones manuales (no están en la base): se guardan aparte y solo las reemplaza otro archivo que traiga filas ID 1
    async rendiciones(file) { const leidas = await parseRendiciones(file), desde = sumMes(D.periodo, -3), hasta = sumMes(D.periodo, 2);
      const man = leidas.filter(r => r.id === 1), todas = leidas.filter(r => r.id !== 1);
      const prev = new Map(((IMP.rendiciones || {}).rows || []).filter(r => r.cuenta && !r.cuenta_sugerida).map(r => [r.id + "|" + r.fecha + "|" + r.monto, r]));
      let rows = todas.filter(r => !r.fecha || (r.fecha >= desde && r.fecha < hasta)).map(r => { const p = prev.get(r.id + "|" + r.fecha + "|" + r.monto);
        return p && r.cuenta_sugerida ? {...r, cuenta: p.cuenta, cc: r.cc || p.cc, cuenta_sugerida: false} : r; });
      // planilla mensual (trae CTA CONTABLE) sobre una base ya cargada: no reemplaza la base, solo completa cuentas y agrega las que falten
      if (leidas.conCuenta && IMP.rendiciones) { const m = new Map(IMP.rendiciones.rows.map(r => [r.id + "|" + r.fecha + "|" + r.monto, r]));
        for (const r of rows) m.set(r.id + "|" + r.fecha + "|" + r.monto, r); rows = [...m.values()]; }
      const delMes = rows.filter(r => !r.fecha || r.fecha.startsWith(D.periodo));
      const aceptado = leidas.conCuenta && IMP.rendiciones ? [] : confirmar(repetido("rendiciones", delMes, "rendiciones"));
      if (todas.length) IMP.rendiciones = {rows, archivo: file.name, cuando: stamp()};
      if (man.length) IMP.rendman = {rows: man.filter(r => !r.fecha || r.fecha.startsWith(D.periodo)), archivo: file.name, cuando: stamp()};
      saveImp();
      const ok = [`${delMes.length} rendiciones de ${mesNom(D.periodo)}`];
      if (rows.length > delMes.length) ok.push(`${rows.length - delMes.length} de los 3 meses anteriores o del siguiente, disponibles para conciliar (no cuentan como pendientes)`);
      if (todas.length > rows.length) ok.push(`${todas.length - rows.length} de otros meses no se cargan`);
      if (!todas.length) ok.length = 0;
      if (man.length) ok.push(`${IMP.rendman.rows.length} rendiciones manuales (ID 1) de ${mesNom(D.periodo)}; reemplazan a las manuales importadas antes en este mes`);
      const sug = delMes.filter(r => r.cuenta_sugerida).length;
      if (sug) ok.push(`${sug} sin cuenta contable en el archivo: se sugirió la cuenta por categoría (puedes cambiarla en cada rendición)`);
      if (todas.length && !delMes.length) ok.push(`Ojo: ninguna rendición tiene fecha de ${mesNom(D.periodo)}. ¿Estás en el mes correcto?`);
      return {ok: ok.concat(aceptado), errs: []}; },
    // nóminas de pago masivo (Excel "consulta-nomina" de Scotiabank): se pueden elegir varias; la misma nómina se reemplaza
    async nominas(files) {
      const ok = [], errs = [];
      IMP.nominas = IMP.nominas || {};
      for (const f of files) {
        try { const n = await parseNomina(f), k = n.id || f.name, ya = !!IMP.nominas[k]; IMP.nominas[k] = n;
          ok.push(`${n.nombre || f.name}: ${n.pagos.length} pago${n.pagos.length > 1 ? "s" : ""} por $${n.total.toLocaleString("es-CL")}${ya ? " (reemplaza la que ya estaba)" : ""}`); }
        catch (e) { errs.push(e.message); }
      }
      if (!ok.length) throw new Error(errs.join("\n"));
      saveImp();
      return {ok, errs};
    },
    // libro de remuneraciones de Buk: reemplaza el del mes
    async remu(file) {
      const {rows, periodo} = await parseLibroRem(file);
      const av = periodo && periodo !== D.periodo ? [`El libro es de ${mesNom(periodo)} y estás en ${mesNom(D.periodo)}.`] : [];
      if (IMP.remu && JSON.stringify(IMP.remu.rows) === JSON.stringify(rows)) av.push(`Es idéntico al libro ya cargado ("${IMP.remu.archivo}", importado ${IMP.remu.cuando}).`);
      const aceptado = confirmar(av);
      IMP.remu = {rows, periodo, archivo: file.name, cuando: stamp()}; saveImp();
      return {ok: [`${rows.length} trabajadores, líquido $${rows.reduce((a, r) => a + r.liquido, 0).toLocaleString("es-CL")}`].concat(aceptado), errs: []};
    },
    // reportes de finiquitos del MIDT: se pueden elegir varios; un finiquito que ya estaba (mismo RUT, fecha de término y monto) se actualiza
    async midt(files) {
      const ok = [], errs = [];
      for (const f of files) {
        try { const rows = await parseMidt(f); let nuevos = 0;
          for (const r of rows) { const i = MIDT.findIndex(x => llaveMidt(x) === llaveMidt(r)); if (i >= 0) MIDT[i] = r; else { MIDT.push(r); nuevos++; } }
          ok.push(`${f.name}: ${rows.length} finiquitos (${nuevos} nuevos)`); }
        catch (e) { errs.push(e.message); }
      }
      if (!ok.length) throw new Error(errs.join("\n"));
      localStorage.setItem(MKEY, JSON.stringify(MIDT));
      return {ok, errs};
    },
    quitarMidt(archivo) { MIDT = MIDT.filter(r => r.archivo !== archivo); localStorage.setItem(MKEY, JSON.stringify(MIDT)); },
    // "pagos:BCHILE" o "movilidad:UBER" quitan solo ese banco o esa fuente
    quitar(fuente) {
      const [k, sub] = fuente.split(":");
      if (sub) { if (IMP[k]) { delete IMP[k][sub]; if (!Object.keys(IMP[k]).length) delete IMP[k]; } }
      else delete IMP[k];
      saveImp();
    },
    _parsers: {parseLibroRem, parseMasivos, parseNomina, parseEC, parseCartola, parseLibro, parseRendiciones, parseClasificacion, parsePagos, parseMovilidad, parseMayor, parsePlan}
  };
})();
