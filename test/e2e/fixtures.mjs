// Builds the PDFs the tests open (into test/e2e/fixtures, not committed): plain text pages, an outline,
// an attachment, layers and existing comments, so each reader feature has something real to read.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFHexString, PDFArray, PDFNumber, PDFDict, TextRenderingMode,
  pushGraphicsState, popGraphicsState, beginText, endText, setFontAndSize, setTextRenderingMode, setTextMatrix, showText } from 'pdf-lib';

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
  // a French page, then the scan with the hidden text a scanner's recognition lays over it (rendering mode 3), then the
  // scan alone: a translated copy keeps the last two as they are
  const mixed = await PDFDocument.create(), [fr] = await mixed.copyPages(await PDFDocument.load(readFileSync(join(dir, 'french.pdf'))), [0]);
  mixed.addPage(fr);
  const font = await mixed.embedFont(StandardFonts.Helvetica), scan = await mixed.embedPng(Buffer.from(png, 'base64'));
  for (const layer of [true, false]) {
    const p = mixed.addPage([SCAN.width / SCAN.dpi * 72, SCAN.height / SCAN.dpi * 72]);
    p.drawImage(scan, { x: 0, y: 0, width: p.getWidth(), height: p.getHeight() });
    if (!layer) continue;
    const key = p.node.newFontDictionary(font.name, font.ref);
    for (const [, y, size] of SCAN.lines) {
      p.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(key, (size || SCAN.px) / SCAN.dpi * 72), setTextRenderingMode(TextRenderingMode.Invisible),
        setTextMatrix(1, 0, 0, 1, SCAN.left / SCAN.dpi * 72, p.getHeight() - y / SCAN.dpi * 72), showText(font.encodeText('Rapport de maintenance du trimestre')), endText(), popGraphicsState());
    }
  }
  writeFileSync(join(dir, 'scanned-mix.pdf'), await mixed.save());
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
  // three pages in French, for a translated copy's progress
  const fr3 = await PDFDocument.create(), font3 = await fr3.embedFont(StandardFonts.Helvetica);
  [['Le rapport annuel est prêt.', 'Nous vous remercions de votre confiance.'], ['La réunion aura lieu mardi.', 'Le budget sera présenté par la directrice.'],
    ['Les ventes ont augmenté cette année.', 'Merci de votre patience.']].forEach(lines => {
    const p = fr3.addPage([612, 792]);
    lines.forEach((l, j) => p.drawText(l, { x: 72, y: 700 - j * 40, size: 13, font: font3 }));
  });
  writeFileSync(join(dir, 'french3.pdf'), await fr3.save());
  // one short English page, then the French one; and a title page with a few words and no picture
  const mixed = await PDFDocument.create(), mFont = await mixed.embedFont(StandardFonts.Helvetica);
  mixed.addPage([612, 792]).drawText('This first page is in English.', { x: 72, y: 700, size: 13, font: mFont });
  const [frCopy] = await mixed.copyPages(fr, [0]); mixed.addPage(frCopy);
  writeFileSync(join(dir, 'mixed.pdf'), await mixed.save());
  const sparse = await PDFDocument.create();
  sparse.addPage([612, 792]).drawText('Chapter 3', { x: 240, y: 420, size: 28, font: await sparse.embedFont(StandardFonts.Helvetica) });
  writeFileSync(join(dir, 'sparse.pdf'), await sparse.save());
  writeFileSync(join(dir, 'toc-fr.pdf'), await tocDoc());
  writeFileSync(join(dir, 'abbr-sq.pdf'), await proseDoc(ABBR_SQ));
  writeFileSync(join(dir, 'abbr-en.pdf'), await proseDoc(ABBR_EN));
  writeFileSync(join(dir, 'forms.pdf'), await (await formsDoc()).save());
  writeFileSync(join(dir, 'photo.pdf'), await photoDoc());
  writeFileSync(join(dir, 'report.pdf'), await reportDoc());
  // a paper set with LaTeX (pdflatex's output, committed with its source in test/e2e/latex)
  writeFileSync(join(dir, 'latex-paper.pdf'), readFileSync(join(dir, '..', 'latex', 'paper.pdf')));
  // documents set by a word processor (LibreOffice's output, committed with their source in test/e2e/word): a French
  // report (a contents entry that wraps, a figure under a heading, a paragraph across a page break, citations, a
  // bullet list, an English bibliography) and an English cover page (centred, right-aligned, justified, indented)
  for (const f of ['report-fr', 'cover-en']) writeFileSync(join(dir, f + '.pdf'), readFileSync(join(dir, '..', 'word', f + '.pdf')));
  // encrypted with the standard security handler by qpdf: each revision, most marked "no changes" (as Word's export
  // can do), one that needs a password to open, one that permits everything, and a French page for translated copies
  const enc = (src, out, args) => execFileSync('qpdf', ['--allow-weak-crypto', ...args, '--', join(dir, src), join(dir, out)]);
  enc('basic.pdf', 'enc-r2.pdf', ['--encrypt', '', 'owner-pw', '40', '--print=y', '--modify=n', '--extract=n', '--annotate=y']);
  enc('basic.pdf', 'enc-r3.pdf', ['--encrypt', '', 'owner-pw', '128', '--use-aes=n', '--modify=none', '--extract=n']);
  enc('basic.pdf', 'enc-r4.pdf', ['--object-streams=generate', '--encrypt', '', 'owner-pw', '128', '--use-aes=y', '--modify=none', '--extract=n']);
  enc('basic.pdf', 'enc-r6.pdf', ['--encrypt', '', 'owner-pw', '256', '--modify=none', '--extract=n']);
  enc('basic.pdf', 'enc-user.pdf', ['--encrypt', 'secret', 'owner-pw', '256', '--modify=none']);
  enc('basic.pdf', 'enc-open.pdf', ['--encrypt', '', 'owner-pw', '128', '--use-aes=y']);
  // (and one whose XMP metadata stays in the clear, /EncryptMetadata false)
  const withXmp = await PDFDocument.load(readFileSync(join(dir, 'basic.pdf')));
  const xmp = withXmp.context.stream('<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Clear metadata</dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>', { Type: 'Metadata', Subtype: 'XML' });
  withXmp.catalog.set(PDFName.of('Metadata'), withXmp.context.register(xmp));
  writeFileSync(join(dir, 'xmp.pdf'), await withXmp.save({ useObjectStreams: false }));
  enc('xmp.pdf', 'enc-meta.pdf', ['--encrypt', '', 'owner-pw', '256', '--modify=none', '--cleartext-metadata']);
  enc('french.pdf', 'enc-french.pdf', ['--object-streams=generate', '--encrypt', '', 'owner-pw', '128', '--use-aes=y', '--modify=none', '--extract=n']);
}

// A table of contents in French, as Word sets one: each level's number, title and page number at tab stops of their
// own, the third level's title one em after its number (narrower than a gap between columns), and a one-word entry;
// below it a paragraph in a font named Calibri and not embedded, which a translated copy sets in Carlito.
export const TOC_ROWS = [
  [null, 72, 'Préface', 'v'], ['1.', 90, 'Introduction générale', '1'], ['1.1', 117, 'Le cadre de l’étude', '1'],
  ['1.1.1', 126, 'La gestion de la mémoire', '2'], ['1.1.2', 126, 'Les algorithmes et les structures de données', '3'],
  ['1.2', 117, 'Les objectifs de l’étude', '4'], ['2.', 90, 'Étude de la littérature', '5'], ['2.1', 117, 'Le cadre théorique', '6'],
  ['2.1.1', 126, 'Les systèmes de mémoire partagée', '7'],
  // (an entry that wraps, as Word sets one: its title runs past the page numbers' column, goes on under itself on the
  // next line, and the page number is on that line)
  ['2.2', 117, 'L’influence de la gestion de la mémoire sur la performance générale et durable du', null], [null, 151, 'système informatique', '8'],
  ['2.2.1', 126, 'Les ressources utilisées', '9'],
  // (and one whose translation fits on one line: its page number comes up to that line, and the rows below close up)
  ['2.3', 117, 'Les effets', null], [null, 151, 'de la mémoire', '10'], ['2.3.1', 126, 'Les mesures', '11'],
];
export const TOC_TITLE_X = { 72: 72, 90: 108, 117: 151, 126: 162 };
async function tocDoc() {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('Table des matières', { x: 72, y: 720, size: 16, font: bold });
  TOC_ROWS.forEach(([num, x, title, page], k) => {
    const y = 684 - k * 18;
    if (num) pg.drawText(num, { x, y, size: 12, font });
    pg.drawText(title, { x: num ? TOC_TITLE_X[x] : x, y, size: 12, font });
    if (page) pg.drawText(page, { x: 520, y, size: 12, font });
  });
  // (and a paragraph, so that the page's language is plain to see)
  ['Ce mémoire présente les résultats de notre étude sur la gestion de la mémoire dans les systèmes de calcul à',
    'haute performance, ainsi que les algorithmes que nous avons développés et les mesures que nous avons faites.']
    .forEach((l, j) => pg.drawText(l, { x: 72, y: 380 - j * 15, size: 11, font: sans }));
  pg.drawText('i', { x: 304, y: 50, size: 12, font });
  // (pdf-lib writes a standard font's dictionary when it saves: it is renamed in the saved file)
  const again = await PDFDocument.load(await doc.save());
  again.context.enumerateIndirectObjects().forEach(([, o]) => { if (o instanceof PDFDict && o.get(PDFName.of('BaseFont'))?.toString() === '/Helvetica') o.set(PDFName.of('BaseFont'), PDFName.of('Calibri')); });
  return await again.save();
}

// Paragraphs that define abbreviations and use them again, for a translated copy to write them in the new language's
// form: in Albanian (IA, BE, OBSH; HPC is already English) and in English (AI, EU, WHO; HPC stays HPC in French). NASA
// and MPI_Init are a name and a code, never changed.
export const ABBR_SQ = [
  'Inteligjenca artificiale (IA) po ndryshon mënyrën se si punojmë dhe mësojmë. Shumë kompani të mëdha përdorin IA çdo ditë në punën e tyre.',
  'Bashkimi Europian (BE) ka miratuar rregulla të reja për IA në vitin e kaluar. Të gjitha vendet e BE duhet t’i zbatojnë këto rregulla brenda dy viteve.',
  'Organizata Botërore e Shëndetësisë (OBSH) publikon raporte të rëndësishme çdo vit. Sipas OBSH, shëndeti publik në Europë po përmirësohet ngadalë.',
  'Sistemet High Performance Computing (HPC) përdoren gjerësisht në kërkimin shkencor. Qendrat HPC janë të shtrenjta, por ato kursejnë shumë kohë.',
  'Agjencia NASA dhe funksioni MPI_Init përmenden këtu vetëm si emra, që nuk duhet të ndryshojnë kurrë në asnjë gjuhë.',
  'Arkitekturat NUMA (Qasja Jo e Barabartë në Memorje) janë të zakonshme në serverët e mëdhenj të sotëm.',
];
export const ABBR_EN = [
  'Artificial intelligence (AI) is changing how we work and learn every day. Many large companies now use AI in their daily work and in their products.',
  'The European Union (EU) adopted new rules for AI last year. All the countries of the EU must apply these rules within two years of their adoption.',
  'The World Health Organization (WHO) publishes important reports every year. According to the WHO, public health in Europe is slowly improving.',
  'High Performance Computing (HPC) systems are widely used in scientific research. HPC centres are expensive, but they save researchers a lot of time.',
  'The NASA agency and the MPI_Init function are mentioned here only as names, which must never change in any language.',
];
async function proseDoc(paras) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), pg = doc.addPage([612, 792]);
  let y = 700;
  for (const para of paras) {
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(t, 11) > 468) { pg.drawText(line, { x: 72, y, size: 11, font }); y -= 14; line = w; } else line = t;
    }
    pg.drawText(line, { x: 72, y, size: 11, font }); y -= 24;
  }
  return await doc.save();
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

// ---------- a report in English, for translated copies (electron/smoke.js; test/e2e/suites/88-translate-copy.mjs) ----------
// One Letter page: a header and a footer, a coloured heading, a paragraph with bold and italic words, two columns
// (paragraphs under subheadings, a table with ruled cells and a shaded header row, a picture with a caption, a short
// list), a title and two bookmarks. The body text is in an embedded TrueType font, whole (Liberation Serif, so it has
// the letters a translation needs); the heading is in a subset of one (Liberation Sans Bold, cut down to the heading's
// own letters, as PDF makers do); the rest uses the standard fonts, which are not embedded. Without the Liberation
// fonts on this computer, the standard fonts draw everything. REPORT describes where things are, for the checks.
export const REPORT = {
  size: [612, 792], heading: 'Quarterly results at a glance', columns: [[72, 294], [318, 540]], gutter: [294, 318],
  image: { x0: 318, y0: 520, x1: 540, y1: 640, px: [300, 160] },
  table: { x0: 72, x1: 294, top: 470, row: 18, cols: [72, 164, 234, 294], rows: [['Region', 'Revenue', 'Growth'], ['North America', '4.2 million', '12%'], ['Europe', '3.1 million', '8%'], ['Asia Pacific', '2.7 million', '15%']] },
  english: ['quarter', 'warehouse', 'customers', 'Confidential', 'Growth', 'Revenue', 'Next steps', 'Sales by region', 'internal use'],
};
const FONT_DIRS = ['/usr/share/fonts/truetype/liberation', '/usr/share/fonts/liberation', '/usr/share/fonts/truetype/liberation2', '/usr/share/fonts/liberation-serif', '/usr/share/fonts/liberation-sans'];
const fontFile = name => FONT_DIRS.map(d => join(d, name)).find(f => existsSync(f)) || null;

// A TrueType font's tables, its character map (format 4) and advance widths, and a copy with a smaller character map.
function sfnt(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tables = new Map();
  for (let i = 0, n = v.getUint16(4); i < n; i++) {
    const o = 12 + i * 16, tag = String.fromCharCode(...bytes.subarray(o, o + 4));
    tables.set(tag, bytes.subarray(v.getUint32(o + 8), v.getUint32(o + 8) + v.getUint32(o + 12)));
  }
  const dv = b => new DataView(b.buffer, b.byteOffset, b.byteLength), cm = dv(tables.get('cmap'));
  let at = -1; for (let i = 0, n = cm.getUint16(2); i < n; i++) if (cm.getUint16(4 + i * 8) === 3 && cm.getUint16(6 + i * 8) === 1) at = cm.getUint32(8 + i * 8);
  const seg = cm.getUint16(at + 6) / 2, ends = at + 14, starts = ends + seg * 2 + 2, deltas = starts + seg * 2, ranges = deltas + seg * 2;
  const gid = cp => {
    for (let i = 0; i < seg; i++) {
      if (cm.getUint16(ends + i * 2) < cp) continue;
      const start = cm.getUint16(starts + i * 2), delta = cm.getInt16(deltas + i * 2), ro = cm.getUint16(ranges + i * 2);
      if (start > cp) return 0;
      const g = ro ? cm.getUint16(ranges + i * 2 + ro + (cp - start) * 2) : cp;
      return g ? (g + delta) & 0xffff : 0;
    }
    return 0;
  };
  const upem = dv(tables.get('head')).getUint16(18), nh = dv(tables.get('hhea')).getUint16(34), hm = dv(tables.get('hmtx'));
  const width = cp => { const g = gid(cp); return Math.round(hm.getUint16(4 * Math.min(g, nh - 1)) * 1000 / upem); };
  const write = map => {
    const tags = [...map.keys()].sort(), out = [];
    let off = 12 + tags.length * 16;
    const head = new Uint8Array(off), hv = new DataView(head.buffer);
    hv.setUint32(0, 0x00010000); hv.setUint16(4, tags.length);
    tags.forEach((t, i) => { const b = map.get(t); for (let k = 0; k < 4; k++) head[12 + i * 16 + k] = t.charCodeAt(k); hv.setUint32(12 + i * 16 + 8, off); hv.setUint32(12 + i * 16 + 12, b.length); const pad = new Uint8Array((b.length + 3) & ~3); pad.set(b); out.push(pad); off += pad.length; });
    return Buffer.concat([head, ...out]);
  };
  // the same font, its character map cut to `chars` (one segment per character), as a subsetting PDF maker leaves it
  const subset = chars => {
    const cps = [...new Set([...chars].map(c => c.codePointAt(0)))].sort((a, b) => a - b), n = cps.length + 1;
    const len = 16 + n * 8, b = new Uint8Array(12 + len), w = new DataView(b.buffer);
    w.setUint16(2, 1); w.setUint16(4, 3); w.setUint16(6, 1); w.setUint32(8, 12);
    w.setUint16(12, 4); w.setUint16(14, len); w.setUint16(18, n * 2);
    const e = 26, st = e + n * 2 + 2, de = st + n * 2;
    [...cps, 0xffff].forEach((cp, i) => { w.setUint16(e + i * 2, cp); w.setUint16(st + i * 2, cp); w.setInt16(de + i * 2, cp === 0xffff ? 1 : (gid(cp) - cp) & 0xffff); });
    return write(new Map([...tables, ['cmap', b]]));
  };
  return { width, subset, tables };
}

export async function reportDoc() {
  const doc = await PDFDocument.create(), ctx = doc.context;
  doc.setTitle('Quarterly report'); doc.setAuthor('Inkwell tests'); doc.setCreator('test/e2e/fixtures.mjs');
  const std = async (name, key) => { const f = await doc.embedFont(name); return { key, ref: f.ref, width: t => f.widthOfTextAtSize(t, 1000) / 1000, code: t => f.encodeText(t).toString().slice(1, -1) }; };
  const hex = t => [...t].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  // an embedded TrueType font (a simple font with WinAnsi codes for ASCII), whole or with a cut-down character map
  const ttf = (file, base, key, only) => {
    const raw = readFileSync(file), f = sfnt(new Uint8Array(raw)), program = only ? f.subset(only + ' ') : raw;
    const widths = Array.from({ length: 95 }, (_, i) => f.width(32 + i));
    const fd = ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: PDFName.of(base), Flags: 32, FontBBox: [-600, -300, 2000, 1000], ItalicAngle: 0, Ascent: 891, Descent: -216, CapHeight: 662, StemV: 80, FontFile2: ctx.register(ctx.flateStream(program, { Length1: program.length })) }));
    const ref = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: PDFName.of(base), FirstChar: 32, LastChar: 126, Widths: widths, Encoding: 'WinAnsiEncoding', FontDescriptor: fd }));
    return { key, ref, width: t => [...t].reduce((s, c) => s + widths[c.charCodeAt(0) - 32] / 1000, 0), code: hex };
  };
  const serifFile = fontFile('LiberationSerif-Regular.ttf'), boldFile = fontFile('LiberationSans-Bold.ttf');
  const body = serifFile ? ttf(serifFile, 'LiberationSerif', 'F1') : await std(StandardFonts.TimesRoman, 'F1');
  const head = boldFile ? ttf(boldFile, 'ABCDEF+LiberationSans-Bold', 'F2', REPORT.heading) : await std(StandardFonts.HelveticaBold, 'F2');
  const bold = await std(StandardFonts.TimesRomanBold, 'F3'), italic = await std(StandardFonts.TimesRomanItalic, 'F4');
  const sans = await std(StandardFonts.Helvetica, 'F5'), sansBold = await std(StandardFonts.HelveticaBold, 'F6');
  const fonts = [body, head, bold, italic, sans, sansBold];
  let cs = '';
  const rgbOf = c => `${(parseInt(c.slice(1, 3), 16) / 255).toFixed(3)} ${(parseInt(c.slice(3, 5), 16) / 255).toFixed(3)} ${(parseInt(c.slice(5, 7), 16) / 255).toFixed(3)}`;
  const show = (f, size, x, y, t, color = '#1b1f2a') => { cs += `BT /${f.key} ${size} Tf ${rgbOf(color)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm <${f.code(t)}> Tj ET
`; return f.width(t) * size; };
  // a paragraph of runs [[font, text]], wrapped at `width` (a run may change mid-line), one Tj per run piece
  const para = (runs, size, x, y, width, pitch) => {
    const words = runs.flatMap(([f, t]) => t.split(/(?<= )/).map(w => [f, w]));
    let line = [], w = 0;
    const flush = () => { let cx = x; for (const [f, t] of line) cx += show(f, size, cx, y, t); y -= pitch; line = []; w = 0; };
    for (const [f, t] of words) { const tw = f.width(t.trimEnd()) * size; if (w + tw > width && line.length) flush(); line.push([f, t]); w += f.width(t) * size; }
    if (line.length) flush();
    return y;
  };
  // header and footer
  show(sans, 9, 72, 760, 'Northwind Trading', '#666666');
  show(sans, 9, 540 - sans.width('Quarterly report') * 9, 760, 'Quarterly report', '#666666');
  const foot = 'Confidential. For internal use only.';
  show(sans, 8, 306 - sans.width(foot) * 4, 40, foot, '#666666');
  // the heading, in colour, and the opening paragraph with a bold and an italic phrase
  show(head, 22, 72, 712, REPORT.heading, '#1f3a93');
  para([[body, 'Our sales grew in every region this quarter, and the '], [bold, 'new online store '], [body, 'brought in more customers than we expected. Costs stayed '],
    [italic, 'close to the plan, '], [body, 'so the company ends the period with a healthy margin and enough cash for the next investments.']], 11, 72, 684, 468, 14);
  // left column: a subheading, a paragraph, the table
  show(sansBold, 12, 72, 622, 'Regional results');
  para([[body, 'North America remained our largest market. Europe recovered after a slow start, while Asia Pacific grew the fastest thanks to two new partners in Japan and Australia. We expect this trend to continue next year.']], 10.5, 72, 604, 222, 13.5);
  const T = REPORT.table;
  cs += `0.902 0.914 0.941 rg ${T.x0} ${T.top - T.row} ${T.x1 - T.x0} ${T.row} re f
0.35 0.38 0.45 RG 0.6 w
`;
  T.rows.forEach((row, r) => {
    const top = T.top - r * T.row;
    row.forEach((cell, c) => { cs += `${T.cols[c]} ${top - T.row} ${T.cols[c + 1] - T.cols[c]} ${T.row} re S
`; show(r ? sans : sansBold, 9.5, T.cols[c] + 4, top - T.row + 5.5, cell); });
  });
  // right column: the picture, its caption, a subheading, a paragraph and a list
  const I = REPORT.image, [W, H] = I.px, px = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 3, bar = x % 75 < 50 && H - y < [120, 90, 140, 70][Math.floor(x / 75)]; px[i] = bar ? 31 : 236; px[i + 1] = bar ? 58 : 240; px[i + 2] = bar ? 147 : 247; }
  const img = ctx.register(ctx.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  cs += `q ${I.x1 - I.x0} 0 0 ${I.y1 - I.y0} ${I.x0} ${I.y0} cm /Im1 Do Q
`;
  show(italic, 9, 318, 506, 'Figure 1. Sales by region, in millions of dollars.', '#555555');
  show(sansBold, 12, 318, 476, 'Next steps');
  const after = para([[body, 'We will open a second warehouse in the spring and hire twelve people for customer service. The board will review the budget in March.']], 10.5, 318, 458, 222, 13.5);
  show(body, 10.5, 318, after - 8, '- Open the new warehouse');
  show(body, 10.5, 318, after - 21.5, '- Train the support team');
  const pg = doc.addPage(REPORT.size);
  pg.node.set(PDFName.of('Resources'), ctx.obj({ Font: Object.fromEntries(fonts.map(f => [f.key, f.ref])), XObject: { Im1: img } }));
  pg.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(cs)));
  // two bookmarks
  const root = ctx.nextRef(), b1 = ctx.nextRef(), b2 = ctx.nextRef(), dest = ctx.obj([pg.ref, PDFName.of('XYZ'), null, null, null]);
  ctx.assign(b1, ctx.obj({ Title: PDFHexString.fromText('Overview'), Parent: root, Next: b2, Dest: dest }));
  ctx.assign(b2, ctx.obj({ Title: PDFHexString.fromText('Regional results'), Parent: root, Prev: b1, Dest: dest }));
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: b1, Last: b2, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), root);
  return await doc.save({ useObjectStreams: false });
}

