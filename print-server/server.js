const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const iconv = require("iconv-lite");
const PDFDocument = require("pdfkit");
const bwipjs = require("bwip-js");
const { print: printPdf } = require("pdf-to-printer");
const os = require("os");

const MM = 72 / 25.4;
const mm = (value) => value * MM;

// The manual browser preview uses bwip-js images, not the printer's DMATRIX
// command. Render the same GS1 DataMatrix and barcode into a 58x40mm PDF.
async function printChzLabelsPdf(labels) {
  if (!Array.isArray(labels) || !labels.length) throw new Error("No CHZ labels");
  const fontPath = path.join(process.env.WINDIR || "C:\\Windows", "Fonts", "arial.ttf");
  const boldFontPath = path.join(process.env.WINDIR || "C:\\Windows", "Fonts", "arialbd.ttf");
  if (!fs.existsSync(fontPath) || !fs.existsSync(boldFontPath)) {
    throw new Error("Windows Arial fonts are required for Cyrillic CHZ labels");
  }
  const pdfPath = path.join(os.tmpdir(), "erp-chz-" + Date.now() + "-" + process.pid + ".pdf");
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0, compress: false });
  const output = fs.createWriteStream(pdfPath);
  doc.pipe(output);
  try {
    for (const label of labels) {
      const fields = ["code", "brand", "productName", "color", "size", "composition", "barcode"];
      const missing = fields.filter((field) => !String(label[field] || "").trim());
      if (missing.length) throw new Error("Incomplete CHZ label: " + missing.join(", "));
      const code = String(label.code).replace(/^\\]d2/, "");
      const human = splitHumanCode(code);
      const gs1Text = "^FNC1" + code.replace(/\\^/g, "^^").replace(/\\x1d/g, "^FNC1");
      const dm = await bwipjs.toBuffer({
        bcid: "datamatrix", text: gs1Text, parsefnc: true,
        scale: 5, padding: 2, backgroundcolor: "FFFFFF",
      });
      const barcode = String(label.barcode).trim();
      const bar = await bwipjs.toBuffer({
        bcid: /^\\d{13}$/.test(barcode) ? "ean13" : "code128",
        text: barcode, scale: 3, height: 9, includetext: false,
        padding: 0, backgroundcolor: "FFFFFF",
      });
      doc.addPage({ size: [mm(58), mm(40)], margin: 0 });
      const x = mm(3.9), right = mm(26), rightWidth = mm(29);
      doc.image(dm, x + mm(0.75), mm(8.4), { fit: [mm(18.5), mm(18.5)], align: "center", valign: "center" });
      doc.font(fontPath).fontSize(5).text(human[0], mm(3.3), mm(27.2), { width: mm(20), align: "center", lineBreak: false });
      doc.font(fontPath).fontSize(5).text(human[1], mm(3.3), mm(29.5), { width: mm(20), align: "center", lineBreak: false });
      doc.moveTo(mm(25), mm(1.4)).lineTo(mm(25), mm(39)).lineWidth(mm(0.25)).stroke();
      doc.font(boldFontPath).fontSize(10).text(String(label.brand), right, mm(2.1), { width: rightWidth, height: mm(5), ellipsis: true });
      doc.font(boldFontPath).fontSize(7.7).text(String(label.productName), right, mm(7), { width: rightWidth, height: mm(5), ellipsis: true });
      doc.font(fontPath).fontSize(6.6).text("Цвет: " + label.color, right, mm(12), { width: rightWidth, height: mm(3.2), ellipsis: true });
      doc.text("Размер: " + label.size, right, mm(15.3), { width: rightWidth, height: mm(3.2), ellipsis: true });
      doc.fontSize(6.1).text("Состав: " + label.composition, right, mm(18.6), { width: rightWidth, height: mm(4), ellipsis: true });
      doc.image(bar, right, mm(24), { fit: [rightWidth, mm(8)], align: "center", valign: "center" });
      doc.font(fontPath).fontSize(6.2).text(barcode, right, mm(32.2), { width: rightWidth, align: "center", lineBreak: false });
    }
    doc.end();
    await new Promise((resolve, reject) => {
      output.once("finish", resolve);
      output.once("error", reject);
      doc.once("error", reject);
    });
    await printPdf(pdfPath, { printer: PRINTER_NAME, scale: "noscale" });
  } catch (error) {
    doc.end();
    throw error;
  } finally {
    try { fs.unlinkSync(pdfPath); } catch { /* no temporary file to remove */ }
  }
}


const app = express();
const PORT = 3001;
const PRINTER_NAME = "Xprinter XP-365B";
const PRINTER_CODE = "xprinter-main";
const PRINT_QUEUE_URL =
  "https://jjwmaibsqdaofilxuvaw.supabase.co/functions/v1/printer-queue";
const PRINT_POLL_INTERVAL_MS = Number(
  process.env.PRINT_POLL_INTERVAL_MS || 1000
);
const PRINTER_AGENT_TOKEN = process.env.PRINTER_AGENT_TOKEN || "";

let queueWorkerBusy = false;

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
  res.json({
    ok: true,
    mode: "TSPL RAW PRINT SERVER CP1251",
    printer: PRINTER_NAME,
    queueWorker: PRINTER_AGENT_TOKEN ? "enabled" : "disabled",
    agentProtocol: 2,
    supportsChzLabels: true,
  });
});

function safeText(value, fallback = "-") {
  if (value === null || value === undefined) return fallback;
  return String(value).replace(/"/g, "'").trim() || fallback;
}

function buildTspl(data) {
  const batchNumber = safeText(data.batchNumber, "PK-TEST");
  const productName = safeText(data.productName, "Шапка бини");
  const article = safeText(data.article, "bini-black-52");
  const quantity = Number(data.quantity || 10);

  void productName;

  return `
SIZE 58 mm,40 mm
GAP 2 mm,0 mm
DENSITY 8
SPEED 4
DIRECTION 1
CODEPAGE 1251
CLS

QRCODE 20,25,L,10,A,0,"${batchNumber}"

TEXT 260,25,"3",0,1,1,"${batchNumber}"
TEXT 260,70,"2",0,1,1,"${article}"
TEXT 260,110,"2",0,1,1,"${quantity} pcs"

PRINT 1
`;
}


function escapeTsplText(value) {
  return safeText(value, "")
    .replace(/~/g, "~~")
    .replace(/"/g, "'");
}

function encodeDataMatrixValue(value) {
  const raw = String(value || "");
  let encoded = "~1";

  for (const char of raw) {
    const code = char.charCodeAt(0);

    if (char === "~") {
      encoded += "~~";
    } else if (char === '"') {
      encoded += "~d034";
    } else if (code < 32 || code === 127) {
      encoded += `~d${String(code).padStart(3, "0")}`;
    } else {
      encoded += char;
    }
  }

  return encoded;
}

function splitHumanCode(value) {
  const code = String(value || "").replace(/^\]d2/, "");
  if (!/^01\d{14}21/.test(code)) throw new Error("Invalid GS1 01/21 marking code");
  const serial = code.slice(18).split("\x1d")[0];
  if (!serial || serial.length > 20) throw new Error("Invalid CHZ serial for label");
  return ["(01)" + code.slice(2, 16), "(21)" + serial];
}

/** 6 care symbols for cotton knitwear; all coordinates in 203-dpi TSPL dots.
 * Symbols occupy x=218..449, y=270..310, safely below the barcode.
 */
function buildCareSymbolsTspl() {
  // Three care symbols centered below the product barcode (203-dpi TSPL).
  return [
    // Gentle wash at 30 C.
    "DIAGONAL 280,277,283,300,2", "DIAGONAL 309,277,306,300,2",
    "BAR 280,276,29,2", "BAR 283,299,23,2", "BAR 285,307,19,2",
    'TEXT 284,284,"1",0,1,1,"30"',
    // Do not bleach.
    "DIAGONAL 323,302,339,273,2", "DIAGONAL 339,273,355,302,2",
    "BAR 323,302,32,2", "DIAGONAL 324,275,354,306,2", "DIAGONAL 354,275,324,306,2",
    // Do not tumble dry.
    "BOX 370,274,399,303,2", "CIRCLE 374,278,21,2",
    "DIAGONAL 371,275,398,302,2", "DIAGONAL 398,275,371,302,2",
  ].join("\n");
}

function buildProductBarcode(data) {
  const barcode = String(data.barcode || "").trim();

  if (/^\d{13}$/.test(barcode)) {
    return [
      `BARCODE 215,201,"EAN13",38,0,0,2,2,"${barcode}"`,
      `TEXT 255,245,"1",0,1,1,"${barcode}"`,
    ].join("\n");
  }

  if (barcode) {
    return [
      `BARCODE 215,201,"128",38,0,0,1,2,"${escapeTsplText(barcode)}"`,
      `TEXT 235,245,"1",0,1,1,"${escapeTsplText(barcode)}"`,
    ].join("\n");
  }

  return `TEXT 230,245,"1",0,1,1,"barcode not set"`;
}

function buildChzLabelTspl(data) {
  const brand = escapeTsplText(data.brand || "СТРИТСТРИМ");
  const productName = escapeTsplText(data.productName || "Изделие");
  const color = escapeTsplText(data.color || "-");
  const size = escapeTsplText(data.size || "-");
  const composition = escapeTsplText(data.composition || "-");
  const [codeLine1, codeLine2] = splitHumanCode(data.code);
  const datamatrix = encodeDataMatrixValue(data.code);
  const barcodeCommands = buildProductBarcode(data);
  const careCommands = buildCareSymbolsTspl();

  return `
SIZE 58 mm,40 mm
GAP 2 mm,0 mm
DENSITY 8
SPEED 3
DIRECTION 1
CODEPAGE 1251
CLS

DMATRIX 20,22,170,170,C126,x4,r0,"${datamatrix}"

BAR 202,12,2,188

TEXT 218,16,"3",0,1,1,"${brand}"
TEXT 218,49,"2",0,1,1,"${productName}"
TEXT 218,76,"1",0,1,1,"Цвет: ${color}"
TEXT 218,96,"1",0,1,1,"Размер: ${size}"
TEXT 218,116,"1",0,1,1,"Состав: ${composition}"

TEXT 20,205,"1",0,1,1,"${escapeTsplText(codeLine1)}"
TEXT 20,220,"1",0,1,1,"${escapeTsplText(codeLine2)}"

${barcodeCommands}
${careCommands}

PRINT 1
`;
}

function buildChzLabelsTspl(labels) {
  if (!Array.isArray(labels) || labels.length === 0) {
    throw new Error("No Chestny Znak labels in print job");
  }

  return labels.map((label) => buildChzLabelTspl(label || {})).join("\n");
}

function writeToPrinter(tspl) {
  return new Promise((resolve, reject) => {
    const filePath = path.join(__dirname, "label.txt");
    const encoded = iconv.encode(tspl, "win1251");

    fs.writeFileSync(filePath, encoded);

    const rawPrintScript = path.join(__dirname, "raw-print.ps1");

    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        rawPrintScript,
        "-PrinterName",
        PRINTER_NAME,
        "-FilePath",
        filePath,
      ],
      { windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const details = (stderr || stdout || error.message).trim();
          reject(new Error(details || error.message));
          return;
        }

        resolve();
      }
    );
  });
}

function sendToPrinter(tspl, res, successMessage) {
  writeToPrinter(tspl)
    .then(() => {
      res.json({
        ok: true,
        message: successMessage,
      });
    })
    .catch((error) => {
      console.log(error);

      res.status(500).json({
        ok: false,
        error: error.message,
      });
    });
}

async function queueRequest(action, extra = {}) {
  if (!PRINTER_AGENT_TOKEN) {
    throw new Error(
      "PRINTER_AGENT_TOKEN is not configured. Queue printing is disabled."
    );
  }

  const response = await fetch(PRINT_QUEUE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-printer-token": PRINTER_AGENT_TOKEN,
    },
    body: JSON.stringify({
      action,
      supportsChzLabels: true,
      agentProtocol: 2,
      ...extra,
    }),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || result.ok === false) {
    throw new Error(
      result.error || `Printer queue returned HTTP ${response.status}`
    );
  }

  return result;
}

async function processQueueOnce() {
  if (!PRINTER_AGENT_TOKEN || queueWorkerBusy) return;

  queueWorkerBusy = true;

  try {
    const result = await queueRequest("claim");
    const job = result.job;

    if (!job) return;

    try {
      const payload = job.payload || {};
      let tspl;
      if (job.job_type === "chz_labels") {
        await printChzLabelsPdf(payload.labels || []);
      } else if (job.job_type === "qr" || job.job_type === "test") {
        tspl = buildTspl(payload);
      } else {
        throw new Error("Unsupported print job type: " + String(job.job_type));
      }
      if (tspl) await writeToPrinter(tspl);
      await queueRequest("complete", { jobId: job.id });

      console.log(
        `Queue print completed: ${job.id} (${job.payload?.batchNumber || job.job_type})`
      );
    } catch (printError) {
      console.error("Queue print failed:", printError);

      try {
        await queueRequest("fail", {
          jobId: job.id,
          error:
            printError instanceof Error
              ? printError.message
              : String(printError),
        });
      } catch (reportError) {
        console.error("Could not report print failure:", reportError);
      }
    }
  } catch (error) {
    console.error("Print queue polling error:", error);
  } finally {
    queueWorkerBusy = false;
  }
}

function startQueueWorker() {
  if (!PRINTER_AGENT_TOKEN) {
    console.log(
      "Print queue worker is disabled: set PRINTER_AGENT_TOKEN and restart the server."
    );
    return;
  }

  console.log(
    `Print queue worker started: ${PRINTER_CODE}, poll every ${PRINT_POLL_INTERVAL_MS} ms`
  );

  const tick = async () => {
    await processQueueOnce();
    setTimeout(tick, PRINT_POLL_INTERVAL_MS);
  };

  void tick();
}

app.post("/print-label", async (req, res) => {
  try {
    const tspl = buildTspl(req.body || {});

    sendToPrinter(
      tspl,
      res,
      "Этикетка отправлена на печать"
    );
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post("/print-qr", async (req, res) => {
  try {
    const tspl = buildTspl(req.body || {});

    sendToPrinter(
      tspl,
      res,
      "QR отправлен на печать"
    );
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

app.post("/print-test", async (req, res) => {
  try {
    const tspl = buildTspl({
      batchNumber: "PK-TEST-001",
      productName: "Шапка бини",
      article: "bini-black-52",
      quantity: 15,
    });

    sendToPrinter(
      tspl,
      res,
      "Тестовая этикетка отправлена на печать"
    );
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

app.listen(PORT, () => {
  console.log(`Print server started: http://localhost:${PORT}`);
  startQueueWorker();
});
