/** Two ordinary Helvetica pages with an xref table. Exercises PDF.js without a file or a network request. */
export function testPdf(headings = ['Introduction', 'Methods'], lines = 28) {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(
    `<< /Type /Pages /Count ${headings.length} /Kids [${headings.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`,
  );
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (const [i, heading] of headings.entries()) {
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 820] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
    );
    const stream = [
      `BT /F1 14 Tf 45 720 Td (${heading}) Tj /F1 10 Tf 0 -20 Td`,
      ...Array.from(
        { length: lines },
        (_, n) => `(Observation ${n + 1} describes the observations reported in this study.) Tj 0 -13 Td`,
      ),
      'ET',
    ].join('\n');
    add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let file = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f '];
  for (const [i, obj] of objects.entries()) {
    offsets.push(`${String(file.length).padStart(10, '0')} 00000 n `);
    file += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  }
  const xref = file.length;
  file += `xref\n0 ${offsets.length}\n${offsets.join('\n')}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(file).buffer;
}
