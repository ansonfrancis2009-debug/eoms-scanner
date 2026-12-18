import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';

const A4_W = 595.28;

/**
 * pages: [{ jpeg: Uint8Array, width, height }]           colour / grey page as JPEG
 *      or [{ bits: Uint8Array, width, height }]          black & white page, 1 bit per pixel
 *                                                         (rows padded to whole bytes, 1 = white)
 * The 1-bit form is ~7x smaller than JPEG for text pages and stays sharp.
 * Page number goes top-right, small and light grey, so the document stays readable.
 */
export async function buildPdf(pages, { numbers = true, title = 'EOMS Scan' } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer('EOMS Scanner');
  pdf.setCreator('EOMS Scanner');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const w = A4_W;
    const h = (A4_W * p.height) / p.width;
    const page = pdf.addPage([w, h]);
    if (p.bits) {
      const stream = pdf.context.flateStream(p.bits, {
        Type: 'XObject', Subtype: 'Image', Width: p.width, Height: p.height,
        ColorSpace: 'DeviceGray', BitsPerComponent: 1, Interpolate: true,
      });
      const name = page.node.newXObject('Im' + i, pdf.context.register(stream));
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, h, 0, 0), drawObject(name), popGraphicsState());
    } else {
      const img = await pdf.embedJpg(p.jpeg);
      page.drawImage(img, { x: 0, y: 0, width: w, height: h });
    }
    if (numbers) {
      const label = String(i + 1);
      const size = 11;
      const tw = font.widthOfTextAtSize(label, size);
      page.drawText(label, { x: w - tw - 16, y: h - 22, size, font, color: rgb(0.45, 0.45, 0.45) });
    }
  }
  return pdf.save({ useObjectStreams: true });
}
