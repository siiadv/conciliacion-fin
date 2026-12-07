/* Mes sin datos: estructura vacía para el mes elegido. No trae datos de la empresa.
   Los datos del mes se cargan en "Archivos del mes" o con: python tc_extract.py AAAA MM */
(function () {
  const N = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  const m = window.TC_MES, [y, mm] = m.split("-").map(Number);
  window.TC_DATA = {periodo: m, periodo_label: N[mm - 1] + " " + y, generado: "sin datos (mes nuevo)", carpeta: y + "\\" + String(mm).padStart(2, "0") + ". " + N[mm - 1].toUpperCase(),
    cards: [], ec_tx: [], clasificacion: [], rendiciones: [], libro_compra: [], movilidad: [], pagos: [], debito: [], mayor: {},
    archivos: {tc: [], clasificacion: "", libro: "", rendiciones: "", cartola: ""}, plan_cuentas: {}, centros_costo: {}, vacio: true};
})();
