import { afterEach, describe, expect, it, vi } from 'vitest';
import * as PDFLib from 'pdf-lib';
import { PageEdit } from '../../core/models';
import { build } from './processing-build';
import { pdfSource } from './prepare-testing';

async function book(count: number) {
  const pdf = await PDFLib.PDFDocument.create();
  // Like an embedded font, this large indirect resource is shared by every page.
  const resource = pdf.context.register(pdf.context.stream(new Uint8Array(300_000)));
  const pages: PageEdit[] = [];
  for (let i = 0; i < count; i++) {
    const p = pdf.addPage([500 + i, 700]);
    p.drawText(String(i + 1));
    p.node.Resources()!.set(PDFLib.PDFName.of('Shared'), resource);
    pages.push({ id: String(i), sourceId: pdfSource.id, page: i });
  }
  const original = await pdf.save();
  vi.stubGlobal('PDFLib', PDFLib);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => original.buffer })),
  );
  const assemble = (pages: PageEdit[]) =>
    build('test', [{ ...pdfSource, pageCount: count }], { version: 1, pages });
  return { pages, original, assemble };
}

describe('long PDF assembly', () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([10, 11, 14, 60, 200])('passes through all %i pages unchanged', async (count) => {
    const { pages, original, assemble } = await book(count);
    expect(await assemble(pages)).toBe(original.buffer);
  });
  it('copies 200 pages with shared resources, preserving repeated pages and independent turns', async () => {
    const { pages, original, assemble } = await book(200);
    pages[0] = { ...pages[10], id: 'another', rotation: 90 };
    pages[10].rotation = 180;
    const bytes = await assemble(pages);
    expect(bytes.byteLength).toBeLessThan(original.byteLength * 2);
    const result = await PDFLib.PDFDocument.load(bytes);
    expect(result.getPageCount()).toBe(200);
    expect(result.getPage(0).getWidth()).toBe(510);
    expect(result.getPage(0).getRotation().angle).toBe(90);
    expect(result.getPage(10).getRotation().angle).toBe(180);
    expect(result.getPage(199).getWidth()).toBe(699);
  });
  it('removes, turns and straightens pages in one 60-page score without multiplying shared resources', async () => {
    const { pages, original, assemble } = await book(60);
    pages.splice(1, 1);
    pages[2].rotation = 270;
    Object.assign(pages[3], { angle: 1, fitEdges: true });
    const bytes = await assemble(pages);
    expect(bytes.byteLength).toBeLessThan(original.byteLength * 3);
    const result = await PDFLib.PDFDocument.load(bytes);
    expect(result.getPageCount()).toBe(59);
    expect(result.getPage(1).getWidth()).toBe(502);
    expect(result.getPage(2).getRotation().angle).toBe(270);
    expect(result.getPage(3).getWidth()).toBeGreaterThan(504);
    expect(result.getPage(58).getWidth()).toBe(559);
  });
});
