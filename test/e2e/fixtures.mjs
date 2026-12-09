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
}
