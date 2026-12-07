"""
Extrae los datos de un mes para la app de Gastos con Tarjeta de Credito.

Uso:
    python tc_extract.py 2026 10

Lee (todo dentro de 000-SHARED_CIERRE_CONTABLE):
  <año>/<NN. MES>/01. CARTOLAS/Tarjetas de Credito/*.pdf          estados de cuenta (EC)
  <año>/<NN. MES>/01. CARTOLAS/Tarjetas de Credito/Clasificación TC Bancos <Mes><aa>.xlsx
  <año>/<NN. MES>/01. CARTOLAS/Cartola BANCO DE CHILE CLP *.pdf, Cartola SCOTIA CLP *.xlsx, Cartola SCOTIA DEBITO CLP *.xlsx
  <año>/<NN. MES>/01. CARTOLAS/Rendiciones/Rendiciones <Mes>-<aa>.xlsx (y la del mes anterior)
  <año>/<NN. MES>/LIBRO_COMPRA_REGISTRO_*.xlsx, Cabify clasificado *.xlsx, Uber clasificado *.xlsx
  MAYORES ANUALES/<año>full.xlsx

Escribe data_<año>-<mes>.js junto a este script (window.TC_DATA = {...}).
Requiere: openpyxl, pypdf  (pip install openpyxl pypdf)
"""
import glob
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, date

import openpyxl
import pypdf

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))

MESES = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO",
         "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"]
MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"]

# Tarjetas conocidas: titular (como en el nombre del PDF) + tipo -> banco, cuenta contable
CUENTA_BANCO = {"BCHILE": "2-1-01-14", "SCOTIA": "2-1-01-17"}
CUENTA_BANCO_CARTOLA = {"BCHILE": "1-1-01-09", "SCOTIA": "1-1-01-07"}


def norm(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().upper()


def num_cl(s):
    """'1.234.567' -> 1234567 ; '-73.587' -> -73587"""
    s = str(s).strip().replace("$", "").replace(" ", "")
    return int(s.replace(".", "")) if s else 0


def num_us(s):
    """'1.789,82' -> 1789.82 ; '-113.04' -> -113.04 ; '100' -> 100"""
    s = str(s).strip().replace(" ", "")
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    return float(s)


def dmy(s):
    s = s.strip()
    for f in ("%d/%m/%Y", "%d/%m/%y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, f).date().isoformat()
        except ValueError:
            pass
    return s


def iso(v):
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, str):
        return dmy(v)
    return None


def pdf_text(path):
    return "\n".join(p.extract_text() or "" for p in pypdf.PdfReader(path).pages)


# ---------------------------------------------------------------- EC parsers
def kind_of(desc):
    d = norm(desc)
    if "TRASPASO DEUDA" in d:
        return "traspaso"
    if "MONTO CANCELADO" in d or d.startswith("PAGO EN EFECTIVO") or d.startswith("PAGO "):
        return "pago"
    if "INTERES" in d:
        return "interes"
    if "IMPUESTO" in d:
        return "impuesto"
    if "COMISION" in d or "SERVICIO DE ACTIVIDAD" in d or "ADMINISTRACION MENSUAL" in d:
        return "comision"
    return "compra"


def parse_bchile_nac(t):
    h = {}
    m = re.search(r"FECHA ESTADO DE CUENTA\s+(\d\d/\d\d/\d{4})", t)
    h["fecha_ec"] = dmy(m.group(1))
    m = re.search(r"^(\d\d/\d\d/\d{4}) (\d\d/\d\d/\d{4})\s*$", t, re.M)
    h["desde"], h["hasta"] = dmy(m.group(1)), dmy(m.group(2))
    m = re.search(r"MONTO TOTAL FACTURADO A PAGAR \(\s*\$\s*([\d.\-]+)", t)
    h["facturado"] = num_cl(m.group(1))
    m = re.search(r"FINAL PERÍODO ANTERIOR\s*\nA\s*\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)", t)
    if m:
        h["facturado_anterior"] = num_cl(m.group(2))
        h["pagado_anterior"] = -num_cl(m.group(3))
    m = re.search(r"PAGAR HASTA[\s\S]*?(\d\d/\d\d/\d{4})\s*\n\s*\$\s*[\d.]+ \$", t)
    rx = re.compile(r"^(.*?)\s*(\d\d/\d\d/\d\d)\s+(\d{12})\s+(.+?)\s+\$\s+(-?[\d.]+)\s+\$\s+(-?[\d.]+)\s+(\d\d/\d\d)\s+\$\s+(-?[\d.]+)\s*$")
    tx = []
    for line in t.splitlines():
        mm = rx.match(line)
        if not mm:
            continue
        lugar, f, ref, desc, monto = mm.group(1).strip(), mm.group(2), mm.group(3), mm.group(4).strip(), mm.group(8)
        if lugar and desc.endswith(lugar):
            desc = desc[: -len(lugar)].strip()
        tx.append({"fecha": dmy(f), "ref": ref, "desc": desc, "monto": num_cl(monto), "lugar": lugar})
    return h, tx


def parse_bchile_int(t):
    h = {}
    m = re.search(r"FECHA ESTADO DE CUENTA\s+(\d\d/\d\d/\d{4})", t)
    h["fecha_ec"] = dmy(m.group(1))
    m = re.search(r"PAGAR HASTA\s*\n(\d\d/\d\d/\d{4})\n(\d\d/\d\d/\d{4})\n(\d\d/\d\d/\d{4})", t)
    h["desde"], h["hasta"] = dmy(m.group(1)), dmy(m.group(2))
    m = re.search(r"DEUDA TOTAL\s*\nUS\$ ([\d.,\-]+)\nUS\$ ([\d.,\-]+)\nUS\$ ([\d.,\-]+)\nUS\$ ([\d.,\-]+)", t)
    h["facturado_anterior"] = num_us(m.group(1))
    h["pagado_anterior"] = num_us(m.group(2))
    h["facturado"] = num_us(m.group(4))
    tx = []
    rx = re.compile(r"^(\d{4})\s+(\d{20,26})\s+(\d\d/\d\d/\d\d)\s+(.+?)\s+(-?[\d.]+,\d\d)\s+(-?[\d.]+,\d\d)\s*$")
    rx_tr = re.compile(r"^(\d{4})\s+(\d\d/\d\d/\d\d)\s+(TRASPASO DEUDA INTERNACIONAL)\s+\w*\s+(-?[\d.]+,\d\d)\s*$")
    for line in t.splitlines():
        mm = rx.match(line)
        if mm:
            desc = re.sub(r"\s+[A-Z]{2}$", "", mm.group(4).strip())
            tx.append({"fecha": dmy(mm.group(3)), "ref": mm.group(2), "desc": desc,
                       "monto": num_us(mm.group(6)), "monto_origen": num_us(mm.group(5))})
            continue
        mm = rx_tr.match(line)
        if mm:
            tx.append({"fecha": dmy(mm.group(2)), "ref": "", "desc": mm.group(3), "monto": num_us(mm.group(4))})
    return h, tx


def parse_scotia_nac(t):
    h = {}
    m = re.search(r"Fecha Estado de Cuenta\s*\n.*\n.*\n(\d\d/\d\d/\d{4})", t)
    h["fecha_ec"] = dmy(m.group(1))
    m = re.search(r"Período Facturado (\d\d/\d\d/\d{4}) (\d\d/\d\d/\d{4})", t)
    h["desde"], h["hasta"] = dmy(m.group(1)), dmy(m.group(2))
    m = re.search(r"Monto Total Facturado a\s*\nPagar \$ ([\d.\-]+)", t)
    h["facturado"] = num_cl(m.group(1))
    m = re.search(r"Saldo Adeudado Final Período Anterior\s*\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)\n\$ ([\d.\-]+)", t)
    if m:
        h["facturado_anterior"] = num_cl(m.group(2))
        h["pagado_anterior"] = -num_cl(m.group(3))
    rx = re.compile(r"(\d\d/\d\d/\d{4})\s+\d{4}\s*\n(\d{6,})\s*\n(.+?)\s*\$\s*(-?[\d.]+)\s*\$\s*(-?[\d.]+)\s*(\d+/\d+)\s*\$\s*(-?[\d.]+)", re.S)
    tx = []
    for mm in rx.finditer(t):
        desc = re.sub(r"\s+", " ", mm.group(3)).strip()
        tx.append({"fecha": dmy(mm.group(1)), "ref": mm.group(2), "desc": desc, "monto": num_cl(mm.group(7))})
    return h, tx


def parse_scotia_int(t):
    h = {}
    m = re.search(r"Fecha Estado de Cuenta\s*\n.*\n.*\n(\d\d/\d\d/\d{4})", t)
    h["fecha_ec"] = dmy(m.group(1))
    m = re.search(r"Pagar Hasta\s*\n(\d\d/\d\d/\d{4})\n(\d\d/\d\d/\d{4})\n([\d.,\-]+)\nUSD ([\d.,\-]+)\nUSD ([\d.,\-]+)\nUSD ([\d.,\-]+)", t)
    h["desde"], h["hasta"] = dmy(m.group(1)), dmy(m.group(2))
    h["facturado_anterior"] = num_us(m.group(3))
    h["pagado_anterior"] = num_us(m.group(4))
    h["facturado"] = num_us(m.group(6))
    rx = re.compile(r"^(\d{18})\s+(\d\d/\d\d/\d{4})\s+(.+?)\s+(-?[\d.,]+)\s+USD\s*(-?[\d.,]+)?\s*$", re.M)
    tx = []
    lines = t.splitlines()
    for i, line in enumerate(lines):
        mm = rx.match(line)
        if not mm:
            continue
        monto = mm.group(5) or (lines[i + 1].strip() if i + 1 < len(lines) else mm.group(4))
        tx.append({"fecha": dmy(mm.group(2)), "ref": mm.group(1), "desc": mm.group(3).strip(),
                   "monto": num_us(monto), "monto_origen": num_us(mm.group(4))})
    return h, tx


def load_ecs(tc_dir):
    cards, txs = [], []
    for path in sorted(glob.glob(os.path.join(tc_dir, "TC *.pdf"))):
        fn = os.path.basename(path)
        m = re.match(r"TC (NACIONAL|INTERNACIONAL) (.+?) \w{3}-\d\d\.pdf", fn)
        if not m:
            continue
        tipo, titular = m.group(1), m.group(2).title()
        t = pdf_text(path)
        banco = "BCHILE" if "DUMMY@" in t or "ESTADO DE CUENTA NACIONAL DE TARJETA" in t or "ESTADO DE CUENTA INTERNACIONAL DE TARJETA" in t else "SCOTIA"
        if banco == "BCHILE":
            h, tx = (parse_bchile_nac if tipo == "NACIONAL" else parse_bchile_int)(t)
            m4 = re.search(r"XXXX XXX0\s+\d{4}\s+(\d{4})", t)
        else:
            h, tx = (parse_scotia_nac if tipo == "NACIONAL" else parse_scotia_int)(t)
            m4 = re.search(r"XXXX-XXXX-XXXX-(\d{4})", t)
        last4 = m4.group(1) if m4 else "????"
        cid = f"{banco}-{last4}-{'NAC' if tipo == 'NACIONAL' else 'INT'}"
        card = {"id": cid, "banco": banco, "banco_nombre": "Banco de Chile" if banco == "BCHILE" else "Scotiabank",
                "titular": titular, "tipo": tipo, "last4": last4, "moneda": "CLP" if tipo == "NACIONAL" else "USD",
                "cuenta": CUENTA_BANCO[banco], "archivo": fn, **h}
        cards.append(card)
        for i, x in enumerate(tx):
            x.update({"id": f"{cid}-{i+1:03d}", "card": cid, "moneda": card["moneda"], "kind": kind_of(x["desc"])})
            txs.append(x)
    return cards, txs


# ---------------------------------------------------------------- Excel sources
def rows(path, sheet=None, header_row=1):
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = wb[sheet] if sheet else wb.worksheets[0]
    it = ws.iter_rows(values_only=True)
    for _ in range(header_row - 1):
        next(it)
    hdr = [str(c).strip() if c is not None else f"col{i}" for i, c in enumerate(next(it))]
    out = []
    for r in it:
        if all(c is None for c in r):
            continue
        out.append(dict(zip(hdr, r)))
    return out


def first(pattern):
    g = sorted(glob.glob(pattern))
    return g[0] if g else None


def load_clasificacion(path):
    out = []
    for r in rows(path, "Data"):
        vals = list(r.values())
        if not isinstance(vals[0], (datetime, date)):
            continue
        out.append({"fecha": iso(vals[0]), "desc": str(vals[1]), "monto": vals[2], "moneda": vals[3],
                    "origen": vals[4], "usuario": vals[5], "bu": vals[6], "glosa": vals[7],
                    "cuenta": vals[8], "cuenta_desc": vals[9], "cc": vals[10]})
    return out


def card_of_clasif(c, cards):
    u = norm(c["usuario"])
    intl = "INTERNACIONAL" in norm(c["origen"])
    for k in cards:
        if norm(k["titular"]).split()[0] in u and norm(k["titular"]).split()[-1] in u and (k["tipo"] == "INTERNACIONAL") == intl:
            return k["id"]
    return None


def load_rendiciones(paths):
    out = {}
    for p in paths:
        if not p:
            continue
        for r in rows(p, "Rendiciones"):
            rid = r.get("ID")
            if rid is None:
                continue
            out[str(rid)] = {"id": rid, "persona": r.get("Créé par") or r.get(list(r.keys())[2]),
                             "fecha": iso(r.get("Fecha de Transacción") or list(r.values())[3]),
                             "desc": list(r.values())[4], "monto": list(r.values())[7],
                             "medio": list(r.values())[8], "estado": list(r.values())[9],
                             "divisa": list(r.values())[10], "status_pago": list(r.values())[11],
                             "cuenta": r.get("CTA CONTABLE"), "cc": r.get("Centro de Costo"),
                             "archivo": os.path.basename(p)}
    return list(out.values())


def load_libro(path):
    out = []
    if not path:
        return out
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    ws = [w for w in wb.worksheets if w.title.startswith("LIBRO")][0]
    it = ws.iter_rows(values_only=True)
    hdr = [str(c) for c in next(it)]
    for r in it:
        d = dict(zip(hdr, r))
        if not d.get("Folio"):
            continue
        out.append({"id_interno": d.get("ID Interno"), "rut": d.get("RUT Proveedor"), "razon": d.get("Razon Social"),
                    "folio": d.get("Folio"), "tipo_doc": d.get("Tipo Doc"), "fecha": iso(d.get("Fecha Docto")),
                    "total": d.get("Monto Total2") or d.get("Monto Total"), "cuenta": d.get("Cuenta"),
                    "cc": d.get("Centro Costo"), "desc": d.get("Descripción")})
    return out


def load_movilidad(path, kind):
    out = []
    if not path:
        return out
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    params = {}
    for r in wb["PARAMS"].iter_rows(values_only=True):
        if r[1] and r[2]:
            params[norm(r[1])] = r[2]
    it = wb["Consumption reports"].iter_rows(values_only=True)
    hdr = [str(c) for c in next(it)]
    for r in it:
        if not r[0]:
            continue
        try:
            monto = float(str(r[2]).replace(",", "."))
        except ValueError:
            continue
        moneda = r[3] if kind == "UBER" else "CLP"
        cuenta = r[4] if kind == "UBER" else r[3]
        cc = (r[6] if kind == "UBER" else r[5]) or params.get(norm(r[1]))
        out.append({"code": r[0], "persona": r[1], "monto": monto, "moneda": moneda, "cuenta": cuenta, "cc": cc,
                    "en_tc": (r[6] if kind == "CABIFY" else None), "fuente": kind})
    return out


# ---------------------------------------------------------------- Cartolas (pagos)
PAGO_TC = re.compile(r"PAGO TC|TARJETA DE CREDITO|PAC VISA|PAGO TARJETA|PAGO AUTOMATICO TARJ", re.I)


def load_pagos(cart_dir):
    pagos = []
    p = first(os.path.join(cart_dir, "Cartola BANCO DE CHILE CLP*.pdf"))
    if p:
        t = pdf_text(p)
        for line in t.splitlines():
            m = re.match(r"^(\d\d/\d\d)\s+(.+?)\s+((?:\d{1,3}(?:\.\d{3})+|\d+))(?:\s+[\d.]+)?\s*$", line)
            if m and PAGO_TC.search(m.group(2)) and "LINEA" not in m.group(2).upper():
                desc = re.sub(r"\s+(INTERNET|CENTRAL|OF\. \w+)$", "", m.group(2))
                pagos.append({"banco": "BCHILE", "cuenta_banco": CUENTA_BANCO_CARTOLA["BCHILE"], "fecha_dm": m.group(1),
                              "desc": desc, "monto": num_cl(m.group(3)), "archivo": os.path.basename(p)})
    p = first(os.path.join(cart_dir, "Cartola SCOTIA CLP*.xlsx"))
    if p:
        ws = openpyxl.load_workbook(p, data_only=True, read_only=True).active
        for r in ws.iter_rows(values_only=True):
            if r and isinstance(r[0], str) and re.match(r"\d\d-\d\d-\d{4}", r[0]) and PAGO_TC.search(str(r[1])):
                pagos.append({"banco": "SCOTIA", "cuenta_banco": CUENTA_BANCO_CARTOLA["SCOTIA"], "fecha": dmy(r[0]),
                              "desc": r[1], "monto": abs(int(r[3] or 0)), "doc": r[2], "archivo": os.path.basename(p)})
    return pagos


def load_debito(cart_dir):
    p = first(os.path.join(cart_dir, "Cartola SCOTIA DEBITO CLP*.xlsx"))
    out = []
    if not p:
        return out
    ws = openpyxl.load_workbook(p, data_only=True, read_only=True).active
    for r in ws.iter_rows(values_only=True):
        if not (r and isinstance(r[0], str) and re.match(r"\d\d-\d\d-\d{4}", r[0])):
            continue
        cargo = r[3]
        if not isinstance(cargo, (int, float)) or cargo >= 0:
            continue
        out.append({"fecha": dmy(r[0]), "desc": r[1], "doc": r[2], "monto": -cargo, "id_rend": r[6], "bu": r[7],
                    "glosa": r[8], "cuenta": r[9], "cuenta_desc": (r[10] or "").strip() if isinstance(r[10], str) else r[10],
                    "cc": r[11], "archivo": os.path.basename(p)})
    return out


# ---------------------------------------------------------------- Mayor
def load_mayor(path, cuentas, hasta, plan):
    out = {c: {"lineas": [], "saldo_inicial": None, "nombre": ""} for c in cuentas}
    ws = openpyxl.load_workbook(path, data_only=True, read_only=True).active
    it = ws.iter_rows(values_only=True)
    next(it)
    for r in it:
        if not r[0]:
            continue
        code = str(r[0]).split()[0]
        if code not in plan:
            plan[code] = re.sub(r"\s+", " ", str(r[0])[len(code):]).strip()
        if code not in out:
            continue
        o = out[code]
        o["nombre"] = re.sub(r"\s+", " ", str(r[0])[len(code):]).strip()
        f = dmy(str(r[1]))
        debe, haber, saldo = r[11] or 0, r[12] or 0, r[13] or 0
        if o["saldo_inicial"] is None:
            o["saldo_inicial"] = saldo - debe + haber
        if f > hasta:
            continue
        o["lineas"].append({"fecha": f, "comp": r[2], "tipo": r[3], "aux": r[7], "tipo_doc": r[8], "num_doc": r[9],
                            "debe": debe, "haber": haber, "saldo": saldo, "glosa": r[14]})
    return out


# ---------------------------------------------------------------- main
def main(year, month):
    mes_dir = first(os.path.join(ROOT, str(year), f"{month:02d}*"))
    cart_dir = os.path.join(mes_dir, "01. CARTOLAS")
    tc_dir = os.path.join(cart_dir, "Tarjetas de Credito")
    prev_dir = first(os.path.join(ROOT, str(year if month > 1 else year - 1), f"{(month - 2) % 12 + 1:02d}*"))

    cards, txs = load_ecs(tc_dir)
    clasif_path = first(os.path.join(tc_dir, "Clasificaci*TC*.xlsx"))
    clasif = load_clasificacion(clasif_path) if clasif_path else []
    for c in clasif:
        c["card"] = card_of_clasif(c, cards)

    rend = load_rendiciones([
        first(os.path.join(cart_dir, "Rendiciones", "Rendiciones *.xlsx")),
        first(os.path.join(prev_dir, "01. CARTOLAS", "Rendiciones", "Rendiciones *.xlsx")) if prev_dir else None,
    ])
    libro = load_libro(first(os.path.join(mes_dir, "LIBRO_COMPRA*.xlsx")))
    if prev_dir:
        libro += [dict(x, mes_anterior=True) for x in load_libro(first(os.path.join(prev_dir, "LIBRO_COMPRA*.xlsx")))]
    movil = load_movilidad(first(os.path.join(mes_dir, "Cabify clasificado*.xlsx")), "CABIFY") + \
        load_movilidad(first(os.path.join(mes_dir, "Uber clasificado*.xlsx")), "UBER")
    if prev_dir:
        for kind in ("Cabify", "Uber"):
            movil += [dict(x, mes_anterior=True) for x in load_movilidad(first(os.path.join(prev_dir, kind + " clasificado*.xlsx")), kind.upper())]
    pagos = load_pagos(cart_dir)
    debito = load_debito(cart_dir)
    hasta = f"{year}-{month:02d}-31"
    plan = {}
    mayor = load_mayor(os.path.join(ROOT, "MAYORES ANUALES", f"{year}full.xlsx"), sorted(set(CUENTA_BANCO.values())), hasta, plan)
    centros = {}
    # centros de costo (XX-000 = área, XX-YYY = grupo de cuentas) desde la hoja Params de la clasificación TC;
    # si el mes aún no la tiene, se usa la del mes más cercano hacia atrás
    params_path = clasif_path
    for back in range(1, 13):
        if params_path:
            break
        yy, mm = (year, month - back) if month - back >= 1 else (year - 1, month - back + 12)
        d = first(os.path.join(ROOT, str(yy), f"{mm:02d}*"))
        params_path = d and first(os.path.join(d, "01. CARTOLAS", "Tarjetas de Credito", "Clasificaci*TC*.xlsx"))
    if params_path:
        wb = openpyxl.load_workbook(params_path, data_only=True, read_only=True)
        for r in wb["Params"].iter_rows(values_only=True):
            for i in range(len(r) - 1):
                if isinstance(r[i], str) and re.match(r"^\d\d-\d{3}$", r[i]) and isinstance(r[i + 1], str):
                    centros[r[i]] = r[i + 1].strip()

    for p in pagos:
        if "fecha_dm" in p:
            d, m = p.pop("fecha_dm").split("/")
            p["fecha"] = f"{year}-{m}-{d}"
    for i, p in enumerate(pagos):
        p["id"] = f"PAGO-{i+1:03d}"
    for i, d in enumerate(debito):
        d["id"] = f"DEB-{i+1:03d}"

    data = {"periodo": f"{year}-{month:02d}", "periodo_label": f"{MESES[month-1].title()} {year}",
            "generado": datetime.now().isoformat(timespec="seconds"),
            "carpeta": os.path.relpath(mes_dir, ROOT), "cards": cards, "ec_tx": txs, "clasificacion": clasif,
            "rendiciones": rend, "libro_compra": libro, "movilidad": movil, "pagos": pagos, "debito": debito,
            "mayor": mayor,
            "archivos": {"tc": [k["archivo"] for k in cards], "clasificacion": os.path.basename(clasif_path or ""),
                         "libro": os.path.basename(first(os.path.join(mes_dir, "LIBRO_COMPRA*.xlsx")) or ""),
                         "rendiciones": os.path.basename(first(os.path.join(cart_dir, "Rendiciones", "Rendiciones *.xlsx")) or ""),
                         "cartola": os.path.basename(first(os.path.join(cart_dir, "Cartola SCOTIA DEBITO CLP*.xlsx")) or "")}, "plan_cuentas": dict(sorted(plan.items())), "centros_costo": dict(sorted(centros.items()))}
    out = os.path.join(HERE, f"data_{year}-{month:02d}.js")
    with open(out, "w", encoding="utf-8") as f:
        f.write("window.TC_DATA = ")
        json.dump(data, f, ensure_ascii=False, default=str, indent=1)
        f.write(";\n")
    escribir_meses()
    print("OK", out)
    for k in cards:
        n = [x for x in txs if x["card"] == k["id"]]
        print(f"  {k['id']:<22} {k['titular']:<20} EC {k['fecha_ec']} facturado {k['facturado']:>12} tx {len(n)}")
    print(f"  clasificacion {len(clasif)} (sin tarjeta: {sum(1 for c in clasif if not c['card'])})  rend {len(rend)}  libro {len(libro)}  movil {len(movil)}  pagos {len(pagos)}  debito {len(debito)}")


def escribir_meses():
    """meses.js: lista de meses con datos, para el selector de mes de la app.
    data_actual.js queda como copia del último mes (respaldo si se abre sin selector)."""
    import shutil
    meses = sorted(re.match(r"data_(\d{4}-\d\d)\.js$", f).group(1) for f in os.listdir(HERE) if re.match(r"data_\d{4}-\d\d\.js$", f))
    with open(os.path.join(HERE, "meses.js"), "w", encoding="utf-8") as f:
        f.write("window.TC_MESES = " + json.dumps(meses) + ";\n")
    # en producción data_actual.js es la plantilla vacía para meses sin datos: no se reemplaza


if __name__ == "__main__":
    # python tc_extract.py 2026 10        un mes
    # python tc_extract.py 2026 4 11      un rango de meses (los que fallen se informan y se saltan)
    y = int(sys.argv[1]) if len(sys.argv) > 1 else 2026
    m = int(sys.argv[2]) if len(sys.argv) > 2 else 10
    m2 = int(sys.argv[3]) if len(sys.argv) > 3 else m
    for mm in range(m, m2 + 1):
        try:
            main(y, mm)
        except Exception as e:
            print(f"ERROR {y}-{mm:02d}: {type(e).__name__}: {e}")
    escribir_meses()
