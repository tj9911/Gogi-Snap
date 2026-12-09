const pageWidth = 595.28;
const pageHeight = 841.89;
const margin = 24;

// The same raster used for PNG is sliced into contiguous rows for A4.
export async function makePdf(width, height, render, progress) {
  const printableWidth = pageWidth - 2 * margin;
  const scale = Math.min(0.75, printableWidth / width);
  const inkWidth = width * scale;
  const rows = Math.floor((pageHeight - 2 * margin) / scale);
  const pageCount = Math.ceil(height / rows);
  const chunks = [];
  const offsets = [0];
  const encoder = new TextEncoder();
  let position = 0;

  function write(data) {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    position += bytes.byteLength;
  }
  function object(id, body, stream) {
    offsets[id] = position;
    write(id + " 0 obj\n" + body);
    if (stream) {
      write("\nstream\n");
      write(stream);
      write("\nendstream");
    }
    write("\nendobj\n");
  }

  write("%PDF-1.4\n");
  write(new Uint8Array([37, 226, 227, 207, 211, 10]));
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  const kids = Array.from({length: pageCount}, (_, i) => (3 + i * 3) + " 0 R").join(" ");
  object(2, "<< /Type /Pages /Count " + pageCount + " /Kids [" + kids + "] >>");

  for (let i = 0; i < pageCount; i++) {
    progress(i + 1, pageCount);
    const top = i * rows;
    const sliceHeight = Math.min(rows, height - top);
    const canvas = render(top, sliceHeight);
    const rgba = canvas.getContext("2d").getImageData(0, 0, width, sliceHeight).data;
    canvas.width = canvas.height = 1;
    const rgb = new Uint8Array(width * sliceHeight * 3);
    for (let source = 0, destination = 0; source < rgba.length; source += 4) {
      rgb[destination++] = rgba[source];
      rgb[destination++] = rgba[source + 1];
      rgb[destination++] = rgba[source + 2];
    }
    const compressed = new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"));
    const image = new Uint8Array(await new Response(compressed).arrayBuffer());
    const page = 3 + i * 3;
    const inkHeight = sliceHeight * scale;
    const commands = encoder.encode("q\n" + inkWidth.toFixed(3) + " 0 0 " + inkHeight.toFixed(3) + " " +
      margin + " " + (pageHeight - margin - inkHeight).toFixed(3) + " cm\n/Im0 Do\nQ\n");
    object(page, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pageWidth + " " + pageHeight +
      "] /Resources << /XObject << /Im0 " + (page + 1) + " 0 R >> >> /Contents " + (page + 2) + " 0 R >>");
    object(page + 1, "<< /Type /XObject /Subtype /Image /Width " + width + " /Height " + sliceHeight +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length " + image.byteLength + " >>", image);
    object(page + 2, "<< /Length " + commands.byteLength + " >>", commands);
  }

  const xref = position;
  write("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10, "0") + " 00000 n \n");
  write("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
  return new Blob(chunks, {type: "application/pdf"});
}
