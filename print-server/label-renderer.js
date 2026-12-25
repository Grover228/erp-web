// Generated from the working browser print layout in src/pages/production/chzLabelPrint.ts.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const puppeteer = require("puppeteer-core");
const { PNG } = require("pngjs");
const bwipjs = require("bwip-js");
const QRCode = require("qrcode");

const esc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const png = buffer => "data:image/png;base64," + buffer.toString("base64");
const careHtml = [
    '<svg viewBox="0 0 32 32" aria-label="Бережная стирка 30 градусов"><path d="M3 7 Q7 4 11 7 T19 7 T29 7 L26 27 H6 Z M7 30 H25" fill="none" stroke="#000" stroke-width="2"/><text x="16" y="21" font-size="12" text-anchor="middle" font-weight="700" font-family="Arial">30</text></svg>',
    '<svg viewBox="0 0 32 32" aria-label="Не отбеливать"><path d="M16 4 L29 27 H3 Z M3 3 L29 29 M29 3 L3 29" fill="none" stroke="#000" stroke-width="2"/></svg>',
    '<svg viewBox="0 0 32 32" aria-label="Не сушить в барабане"><rect x="4" y="4" width="24" height="24" fill="none" stroke="#000" stroke-width="2"/><circle cx="16" cy="16" r="9" fill="none" stroke="#000" stroke-width="2"/><path d="M4 4 L28 28 M28 4 L4 28" stroke="#000" stroke-width="2"/></svg>',
  ].join("");
const CSS = "  @page { size: 58mm 40mm; margin: 0; }\n  * { box-sizing: border-box; }\n  html, body { margin: 0; padding: 0; font-family: Arial, sans-serif; color: #000; background: #fff; }\n  .label {\n    width: 55.5mm;\n    height: 40mm;\n    margin-left: 0.5mm;\n    page-break-after: always;\n    overflow: hidden;\n    display: grid;\n    grid-template-columns: 20mm 1fr;\n    gap: 1.6mm;\n    padding: 1.4mm;\n  }\n  .label:last-child { page-break-after: auto; }\n  .batch-qr { margin-left: 2.5mm; display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 1mm; padding: 1mm; }\n  .batch-qr img { width: 31mm; height: 31mm; flex: 0 0 31mm; object-fit: contain; image-rendering: pixelated; }\n  .batch-qr strong { font-size: 8pt; line-height: 1.08; overflow-wrap: anywhere; }\n  .batch-qr small { display: block; max-width: 100%; overflow-wrap: anywhere; font-size: 7pt; line-height: 1.1; }\n  .batch-meta { display: flex; flex-direction: column; justify-content: center; min-width: 0; flex: 1; gap: 1.5mm; }\n  .left {\n    display: flex;\n    flex-direction: column;\n    align-items: center;\n    justify-content: center;\n    gap: .8mm;\n    min-width: 0;\n  }\n  .dm { width: 18.5mm; height: 18.5mm; object-fit: contain; image-rendering: pixelated; }\n  .dm-code { font: 5pt/1.15 monospace; text-align: center; width: 20mm; white-space: nowrap; letter-spacing: -.1pt; }\n  .right {\n    min-width: 0;\n    border-left: .25mm solid #222;\n    padding-left: 1.6mm;\n    display: flex;\n    flex-direction: column;\n    height: 100%;\n  }\n  .brand { font-size: 10pt; font-weight: 900; line-height: 1; margin-bottom: 1mm; }\n  .name { font-size: 7.7pt; font-weight: 900; line-height: 1.05; margin-bottom: .8mm; text-transform: none; }\n  .row { font-size: 6.6pt; line-height: 1.14; margin-bottom: .35mm; }\n  .row b { font-weight: 900; }\n  .composition { font-size: 6.1pt; line-height: 1.08; margin-top: .2mm; }\n  .barcode-wrap { margin-top: auto; padding-top: .7mm; text-align: center; }\n  .barcode { width: 100%; height: 8mm; object-fit: fill; display: block; }\n  .barcode-number { font: 6.2pt monospace; line-height: 1; letter-spacing: .15mm; margin-top: .25mm; }\n  .care { display: flex; gap: 1.7mm; justify-content: center; align-items: center; margin-top: 1mm; height: 4.4mm; }\n  .care svg { width: 4.3mm; height: 4.3mm; flex: 0 0 4.3mm; display: block; }\n  .no-barcode { font-size: 6pt; border: .25mm solid #999; padding: 1mm; text-align: center; }\n  .preview-toolbar { padding: 4mm; background: #fff; margin: 0 auto 5mm; max-width: 160mm; }\n  .preview-toolbar button { padding: 8px 14px; margin-left: 8px; cursor: pointer; }\n  @media print { .preview-toolbar { display: none; } }\n  @media screen {\n    body { background: #e5e7eb; padding: 8mm; }\n    .label { margin: 0 auto 8mm; background: #fff; box-shadow: 0 2mm 5mm rgba(0,0,0,.18); }\n  }";

function humanChzLines(value) {
  const code = String(value || "").replace(/^\]d2/, "");
  if (!/^01\d{14}21/.test(code)) throw new Error("Invalid GS1 01/21 marking code");
  const serial = code.slice(18).split("\x1d")[0];
  if (!serial || serial.length > 20) throw new Error("Invalid CHZ serial for label");
  return ["(01)" + code.slice(2,16), "(21)" + serial];
}

async function productBarcode(value) {
  const clean = String(value || "").trim();
  const options = { text: clean, scale: 3, height: 9, includetext: false, padding: 0, backgroundcolor: "FFFFFF" };
  try { return png(await bwipjs.toBuffer({ ...options, bcid: /^\d{13}$/.test(clean) ? "ean13" : "code128" })); }
  catch { return png(await bwipjs.toBuffer({ ...options, bcid: "code128" })); }
}

async function chzHtml(labels) {
  if (!Array.isArray(labels) || labels.length === 0) throw new Error("No CHZ labels");
  const pages = [];
  const cached = new Map();
  for (const label of labels) {
    const fields = ["code", "brand", "productName", "color", "size", "composition", "barcode"];
    if (!label || fields.some(field => !String(label[field] || "").trim())) throw new Error("Incomplete CHZ product or code");
    const labelProductData = label;
    const code = String(label.code).replace(/^\]d2/, "");
    const human = humanChzLines(code);
    const dm = png(await bwipjs.toBuffer({ bcid: "datamatrix", text: "^FNC1" + code.replace(/\^/g, "^^").replace(/\x1d/g, "^FNC1"), parsefnc: true, scale: 5, padding: 2, backgroundcolor: "FFFFFF" }));
    if (!cached.has(label.barcode)) cached.set(label.barcode, await productBarcode(label.barcode));
    const barcodeImage = cached.get(label.barcode);
    pages.push(`  <section class="label">
    <div class="left">
      <img class="dm" src="${dm}" alt="DataMatrix">
      <div class="dm-code"><div>${esc(human[0])}</div><div>${esc(human[1])}</div></div>
    </div>
    <div class="right">
      <div class="brand">${esc(labelProductData.brand)}</div>
      <div class="name">${esc(labelProductData.productName)}</div>
      ${labelProductData.color ? `<div class="row">Цвет: <b>${esc(labelProductData.color)}</b></div>` : ""}
      ${labelProductData.size ? `<div class="row">Размер: <b>${esc(labelProductData.size)}</b></div>` : ""}
      ${labelProductData.composition ? `<div class="composition">Состав: <b>${esc(labelProductData.composition)}</b></div>` : ""}
      <div class="barcode-wrap">
        ${barcodeImage
          ? `<img class="barcode" src="${barcodeImage}" alt="Штрихкод"><div class="barcode-number">${esc(labelProductData.barcode)}</div>`
          : `<div class="no-barcode">Штрихкод товара не заполнен</div>`}
      </div>
      <div class="care">${careHtml}</div>
    </div>
  </section>`);
  }
  return html(pages.join("\n"));
}

async function qrHtml(payload) {
  const batchNumber = String(payload.batchNumber || "").trim();
  const quantity = Number(payload.quantity);
  if (!batchNumber || !Number.isInteger(quantity) || quantity <= 0) throw new Error("Missing batch number or quantity");
  const batchArticle = String(payload.article || payload.productName || "");
  const supplied = payload.qrDataUrl;
  // The preview encodes the batch payload, not just the visible batch number.
  const batchQr = typeof supplied === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(supplied)
    ? supplied : await QRCode.toDataURL(batchNumber, { width: 600, margin: 2 });
  return html(`<section class="label batch-qr">
    <img src="${esc(batchQr)}" alt="QR пачки ${esc(batchNumber)}">
    <div class="batch-meta">
      <strong>${esc(batchNumber)}</strong>
      <small>${esc(batchArticle)}</small>
      <small>${quantity} шт.</small>
    </div>
  </section>`);
}

function html(pages) {
  return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>' + CSS + '</style></head><body>' + pages + '</body></html>';
}

function browserPath() {
  const paths = [process.env.ERP_PRINT_BROWSER,
    ...[process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).flatMap(base => [
      path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(base, "Google", "Chrome", "Application", "chrome.exe"),
    ])].filter(Boolean);
  const found = paths.find(file => fs.existsSync(file));
  if (!found) throw new Error("Microsoft Edge or Chrome was not found; set ERP_PRINT_BROWSER to the browser executable.");
  return found;
}

// XP-365B: 8 dots/mm, 58 mm across the head and 40 mm in the feed direction.
const DOT_W = 58 * 8;
const DOT_H = 40 * 8;
const BYTE_W = DOT_W / 8;
const CSS_ZOOM = 8 * 25.4 / 96;

function packTsplBitmap(image, copies = 1) {
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > 5000) throw new Error("Invalid label copy count");
  const png = PNG.sync.read(Buffer.from(image));
  if (png.width !== DOT_W || png.height !== DOT_H) {
    throw new Error("Unexpected label raster dimensions: " + png.width + "x" + png.height);
  }
  // TSPL raw bitmap: most-significant bit is leftmost; 0 is black, 1 is white.
  const pixels = Buffer.alloc(BYTE_W * DOT_H, 0xff);
  for (let y = 0; y < DOT_H; y++) {
    for (let x = 0; x < DOT_W; x++) {
      const i = (y * DOT_W + x) * 4;
      const alpha = png.data[i + 3] / 255;
      const lum = (png.data[i] * 0.299 + png.data[i + 1] * 0.587 + png.data[i + 2] * 0.114) * alpha + 255 * (1 - alpha);
      if (lum < 128) pixels[y * BYTE_W + (x >> 3)] &= ~(0x80 >> (x & 7));
    }
  }
  const head = Buffer.from("SIZE 58 mm,40 mm\r\nGAP 2 mm,0 mm\r\nDENSITY 8\r\nSPEED 3\r\nDIRECTION 1\r\nCODEPAGE 1251\r\nCLS\r\nBITMAP 0,0," + BYTE_W + "," + DOT_H + ",0,", "ascii");
  return Buffer.concat([head, pixels, Buffer.from(copies === 1 ? "\r\nPRINT 1\r\n" : "\r\nPRINT 1," + copies + "\r\n", "ascii")]);
}

async function renderTspl(markup, options = {}) {
  const exe = browserPath();
  const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "erp-label-"));
  let browser;
  try {
    const args = ["--disable-gpu", "--no-first-run", "--disable-background-networking"];
    if (process.platform !== "win32" && options.testBrowserArgs) args.push(...options.testBrowserArgs);
    browser = await puppeteer.launch({
      executablePath: exe, headless: options.testHeadlessShell && process.platform !== "win32" ? "shell" : true,
      args, userDataDir: path.join(folder, "profile"), timeout: 45000,
    });
    const page = await browser.newPage();
    await page.setViewport({ width: DOT_W, height: DOT_H, deviceScaleFactor: 1 });
    await page.setContent(markup, { waitUntil: "load", timeout: 30000 });
    await page.emulateMediaType("print");
    await page.addStyleTag({ content: "html { zoom: " + CSS_ZOOM + "; } .label[hidden] { display: none !important; }" });
    await page.evaluate(async () => { await document.fonts.ready; });
    const count = await page.evaluate(() => document.querySelectorAll(".label").length);
    if (!count) throw new Error("No label pages");
    const invalid = await page.evaluate(() => [...document.images].some(img => !img.complete || !img.naturalWidth));
    if (invalid) throw new Error("A label barcode image did not render");
    if (options.copies !== undefined && (count !== 1 || !Number.isSafeInteger(options.copies) || options.copies < 1 || options.copies > 5000)) throw new Error("Copies require one valid label page");
    const output = [];
    for (let i = 0; i < count; i++) {
      const bounds = await page.evaluate(index => {
        const labels = [...document.querySelectorAll(".label")];
        labels.forEach((label, position) => { label.hidden = position !== index; });
        const label = labels[index];
        const box = label.getBoundingClientRect();
        const dm = label.querySelector(".dm");
        if (label.classList.contains("package-label") && Array.from(label.querySelectorAll(".line")).some(line => line.scrollWidth > line.clientWidth + 1)) throw new Error("Product label text does not fit printer canvas");
        const dmBox = dm && dm.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, dmLeft: dmBox?.left, dmRight: dmBox?.right };
      }, i);
      if (bounds.left < -1 || bounds.top < -1 || bounds.right > DOT_W + 1 || bounds.bottom > DOT_H + 1 ||
          (bounds.dmLeft != null && (bounds.dmLeft < 0 || bounds.dmRight > DOT_W))) {
        throw new Error("Label does not fit printer canvas");
      }
      const screenshot = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: DOT_W, height: DOT_H }, captureBeyondViewport: false });
      output.push(packTsplBitmap(screenshot, options.copies ?? 1));
    }
    return Buffer.concat(output);
  } finally {
    if (browser) await browser.close().catch(() => {});
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

module.exports = { chzHtml, qrHtml, renderTspl, browserPath, packTsplBitmap };
