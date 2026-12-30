// Builds the PDFs the tests open (into test/e2e/fixtures, not committed): plain text pages, an outline,
// an attachment, layers and existing comments, so each reader feature has something real to read.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFHexString, PDFArray, PDFNumber } from 'pdf-lib';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function textDoc(pages, title, size = [612, 792]) {
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setAuthor('Inkwell tests'); doc.setSubject('Test fixture'); doc.setKeywords(['inkwell', 'test']);
  doc.setCreator('test/e2e/fixtures.mjs'); doc.setProducer('pdf-lib');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const pg = doc.addPage(size);
    pg.drawText(`${title}, page ${i + 1}`, { x: 72, y: size[1] - 96, size: 22, font, color: rgb(0.1, 0.1, 0.1) });
    const lines = ['The quick brown fox jumps over the lazy dog.', 'Pack my box with five dozen liquor jugs.', 'How vexingly quick daft zebras jump.'];
    lines.forEach((l, j) => pg.drawText(l, { x: 72, y: size[1] - 150 - j * 22, size: 13, font }));
  }
  return doc;
}

// An outline: Chapter 1 -> page 1 (with a child -> page 2), Chapter 2 -> page 3.
function addOutline(doc) {
  const ctx = doc.context, pages = doc.getPages();
  const dest = i => ctx.obj([pages[i].ref, PDFName.of('XYZ'), null, null, null]);
  const root = ctx.nextRef(), c1 = ctx.nextRef(), c1a = ctx.nextRef(), c2 = ctx.nextRef();
  ctx.assign(c1a, ctx.obj({ Title: PDFHexString.fromText('Section 1.1'), Parent: c1, Dest: dest(1) }));
  ctx.assign(c1, ctx.obj({ Title: PDFHexString.fromText('Chapter 1'), Parent: root, Next: c2, First: c1a, Last: c1a, Count: 1, Dest: dest(0) }));
  ctx.assign(c2, ctx.obj({ Title: PDFHexString.fromText('Chapter 2'), Parent: root, Prev: c1, Dest: dest(2) }));
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: c1, Last: c2, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), root);
}

// Two optional-content groups (layers); "Notes layer" starts hidden.
function addLayers(doc) {
  const ctx = doc.context, pg = doc.getPage(0);
  const a = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Base layer') }));
  const b = ctx.register(ctx.obj({ Type: 'OCG', Name: PDFString.of('Notes layer') }));
  doc.catalog.set(PDFName.of('OCProperties'), ctx.obj({ OCGs: [a, b], D: ctx.obj({ Order: [a, b], ON: [a], OFF: [b] }) }));
  const props = ctx.obj({ oc1: a, oc2: b });
  pg.node.Resources().set(PDFName.of('Properties'), props);
  const content = '/OC /oc1 BDC 0 0 1 rg 72 400 200 40 re f EMC /OC /oc2 BDC 1 0 0 rg 72 340 200 40 re f EMC';
  const s = ctx.register(ctx.stream(content));
  const contents = pg.node.Contents();
  const arr = contents instanceof PDFArray ? contents : ctx.obj([pg.node.get(PDFName.of('Contents'))]);
  arr.push(s); pg.node.set(PDFName.of('Contents'), arr);
}

// A comment from another reader with one reply, and a highlight, on page 1.
function addComments(doc) {
  const ctx = doc.context, pg = doc.getPage(0);
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [400, 700, 420, 720], Contents: PDFHexString.fromText('Please check this paragraph.'), T: PDFHexString.fromText('Alex Reviewer'), M: PDFString.fromDate(new Date(Date.UTC(2026, 10, 2, 9, 30))), NM: PDFString.of('fixture-note-1'), C: [1, 0.84, 0.29], F: 4, Name: 'Comment' }));
  const reply = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [400, 700, 420, 720], Contents: PDFHexString.fromText('Checked, it is fine.'), T: PDFHexString.fromText('Sam Author'), M: PDFString.fromDate(new Date(Date.UTC(2026, 10, 3, 14, 0))), IRT: note, RT: PDFName.of('R'), NM: PDFString.of('fixture-reply-1'), F: 4 }));
  const hl = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [70, 638, 340, 656], QuadPoints: [70, 656, 340, 656, 70, 638, 340, 638], C: [1, 0.88, 0.3], T: PDFHexString.fromText('Alex Reviewer'), Contents: PDFHexString.fromText('Nice sentence'), NM: PDFString.of('fixture-hl-1'), F: 4 }));
  pg.node.set(PDFName.of('Annots'), ctx.obj([note, reply, hl]));
}

// A scanned page: printed text rendered to a canvas in the browser (Node has no canvas), as a PNG that fills the whole
// page, on warm paper in dark blue ink. SCAN describes it for the text recognition tests. Called once the browser is up.
export const SCAN = {
  dpi: 200, paper: [243, 239, 228], ink: [30, 42, 58], px: 44,   // 44 px at 200 dpi is a 15.84 pt font
  lines: [['Quarterly maintenance report', 300, 60], ['The boiler was inspected on 4 March.', 520], ['Please pay within thirty days.', 620],
    ['All filters were replaced and cleaned.', 720], ['Contact the office with any questions.', 820]],   // [text, baseline y in px, size in px]
  left: 200, width: 1700, height: 2200,
};
export async function buildBrowserFixtures(b) {
  const png = await b.ev(`(() => {
    const S = ${JSON.stringify(SCAN)}, c = document.createElement('canvas'); c.width = S.width; c.height = S.height;
    const g = c.getContext('2d'); g.fillStyle = 'rgb(' + S.paper + ')'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgb(' + S.ink + ')';
    for (const [text, y, size] of S.lines) { g.font = (size || S.px) + 'px "DejaVu Sans", "Liberation Sans", Arial, sans-serif'; g.fillText(text, S.left, y); }
    return c.toDataURL('image/png').split(',')[1];
  })()`);
  const doc = await PDFDocument.create();
  doc.setTitle('Scanned page'); doc.setCreator('test/e2e/fixtures.mjs');
  const img = await doc.embedPng(Buffer.from(png, 'base64'));
  const pg = doc.addPage([SCAN.width / SCAN.dpi * 72, SCAN.height / SCAN.dpi * 72]);
  pg.drawImage(img, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() });
  writeFileSync(join(dir, 'scan.pdf'), await doc.save());
}

// Text inside form XObjects, the way LaTeX's \includepdf and many report tools draw it: page 1 is one form, like a
// thesis cover with two names on one line; a header form is drawn twice on page 2 and once on page 3; page 4 draws a
// form that draws a form, scaled. Each source is saved first, so its font is written before the page is embedded.
async function formsDoc() {
  const src = await PDFDocument.create(), sf = await src.embedFont(StandardFonts.Helvetica);
  const cover = src.addPage([612, 792]);
  cover.drawText('Doctoral thesis cover', { x: 180, y: 640, size: 22, font: sf });
  cover.drawText('Supervisor: Dr Ada Lovelace', { x: 72, y: 560, size: 13, font: sf });
  cover.drawText('Co-supervisor: Dr Alan Turing', { x: 340, y: 560, size: 13, font: sf });
  src.addPage([612, 60]).drawText('Running header in a shared form', { x: 72, y: 24, size: 11, font: sf });
  src.addPage([400, 100]).drawText('Nested form text to change', { x: 10, y: 40, size: 12, font: sf });
  const srcBytes = await src.save();
  const mid = await PDFDocument.create(), [innerE] = await mid.embedPdf(srcBytes, [2]);
  mid.addPage([500, 200]).drawPage(innerE, { x: 40, y: 40 });
  const doc = await PDFDocument.create();
  doc.setTitle('Forms document'); doc.setCreator('test/e2e/fixtures.mjs');
  const [coverE, headerE] = await doc.embedPdf(srcBytes, [0, 1]), [midE] = await doc.embedPdf(await mid.save(), [0]);
  doc.addPage([612, 792]).drawPage(coverE);
  const p2 = doc.addPage([612, 792]); p2.drawPage(headerE, { x: 0, y: 720 }); p2.drawPage(headerE, { x: 0, y: 40 });
  doc.addPage([612, 792]).drawPage(headerE, { x: 0, y: 720 });
  doc.addPage([612, 792]).drawPage(midE, { x: 50, y: 400, xScale: 1.2, yScale: 1.2 });
  // page 5: a text form drawn by the page, and again, 100 pt lower, by a form with no resources of its own, which finds
  // it by name through the page's resources
  const ctx = doc.context, p5 = doc.addPage([612, 792]);
  const helv = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
  const inner = ctx.register(ctx.flateStream('BT /F1 12 Tf 72 300 Td (Inherited inner text) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: { Font: { F1: helv } } }));
  const wrapper = ctx.register(ctx.flateStream('q 1 0 0 1 0 -100 cm /Inner Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792] }));
  p5.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Inner: inner, Wrapper: wrapper } }));
  p5.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream('/Inner Do /Wrapper Do')));
  return doc;
}

export async function buildFixtures() {
  mkdirSync(dir, { recursive: true });
  const basic = await textDoc(3, 'Basic document');
  writeFileSync(join(dir, 'basic.pdf'), await basic.save());
  const other = await textDoc(1, 'Second document');
  writeFileSync(join(dir, 'second.pdf'), await other.save());
  const rich = await textDoc(4, 'Rich document');
  addOutline(rich); addLayers(rich); addComments(rich);
  await rich.attach(new TextEncoder().encode('id,value\n1,alpha\n2,beta\n'), 'data.csv', { mimeType: 'text/csv', description: 'Sample data' });
  writeFileSync(join(dir, 'rich.pdf'), await rich.save({ useObjectStreams: false }));
  const land = await textDoc(2, 'Landscape document', [792, 612]);
  writeFileSync(join(dir, 'landscape.pdf'), await land.save());
  // a page in French, which the natural voice leaves to a system voice
  const fr = await PDFDocument.create(), font = await fr.embedFont(StandardFonts.Helvetica), frPage = fr.addPage([612, 792]);
  ['Le rapport annuel est prêt.', 'Nous vous remercions de votre confiance et de votre patience.', 'La réunion aura lieu dans la salle des fêtes.']
    .forEach((l, j) => frPage.drawText(l, { x: 72, y: 700 - j * 22, size: 13, font }));
  writeFileSync(join(dir, 'french.pdf'), await fr.save());
  // one short English page, then the French one; and a title page with a few words and no picture
  const mixed = await PDFDocument.create(), mFont = await mixed.embedFont(StandardFonts.Helvetica);
  mixed.addPage([612, 792]).drawText('This first page is in English.', { x: 72, y: 700, size: 13, font: mFont });
  const [frCopy] = await mixed.copyPages(fr, [0]); mixed.addPage(frCopy);
  writeFileSync(join(dir, 'mixed.pdf'), await mixed.save());
  const sparse = await PDFDocument.create();
  sparse.addPage([612, 792]).drawText('Chapter 3', { x: 240, y: 420, size: 28, font: await sparse.embedFont(StandardFonts.Helvetica) });
  writeFileSync(join(dir, 'sparse.pdf'), await sparse.save());
  writeFileSync(join(dir, 'forms.pdf'), await (await formsDoc()).save());
  writeFileSync(join(dir, 'photo.pdf'), await photoDoc());
}

// A page with one large photo-like picture (soft gradients with grain, stored losslessly), for Reduce file size.
async function photoDoc() {
  const doc = await PDFDocument.create(), W = 1500, H = 1100, px = new Uint8Array(W * H * 3);
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, g = (rnd() - 0.5) * 36;
    px[i] = Math.max(0, Math.min(255, 40 + x / W * 180 + g)); px[i + 1] = Math.max(0, Math.min(255, 90 + y / H * 120 + g)); px[i + 2] = Math.max(0, Math.min(255, 200 - x / W * 90 + g));
  }
  const ctx = doc.context, img = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  const pg = doc.addPage([612, 450]);
  pg.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Photo: img } }));
  pg.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream('q 612 0 0 450 0 0 cm /Photo Do Q')));
  return await doc.save();}
