export interface DemoPdfExtraction {
  mode: 'DEMO_ONLY_TEXT_PARSE';
  text: string[];
  medicineDetails: { name: string; dosage: string | null }[];
  missingFields: string[];
  notice: string;
}

function decodeLiteral(source: string) {
  let decoded = '';
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character !== '\\') {
      decoded += character;
      continue;
    }

    const escaped = source[++index];
    if (escaped === undefined) break;
    if (escaped === '\r' || escaped === '\n') {
      if (escaped === '\r' && source[index + 1] === '\n') index += 1;
      continue;
    }
    const escapes: Record<string, string> = {
      b: '\b',
      f: '\f',
      n: '\n',
      r: '\r',
      t: '\t',
    };
    if (escapes[escaped]) {
      decoded += escapes[escaped];
      continue;
    }
    if (/[0-7]/.test(escaped)) {
      const octal = escaped + (source[index + 1] ?? '') + (source[index + 2] ?? '');
      const match = octal.match(/^[0-7]{1,3}/)?.[0];
      if (match) {
        decoded += String.fromCharCode(parseInt(match, 8));
        index += match.length - 1;
      }
      continue;
    }
    decoded += escaped;
  }
  return decoded;
}

export function extractDemoPdfText(data: Buffer): DemoPdfExtraction | null {
  const pdf = data.toString('latin1');
  if (
    !pdf.startsWith('%PDF-') ||
    !pdf.includes('DEMO SYNTHETIC DOCUMENT') ||
    !pdf.includes('NOT A PRESCRIPTION - NOT FOR CLINICAL USE')
  )
    return null;

  const streams = [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(
    (match) => match[1],
  );
  const text = streams.flatMap((stream) =>
    [...stream.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)].map((match) => decodeLiteral(match[1])),
  );
  if (text.length === 0) return null;

  const medicineDetails = text.flatMap((line, index) => {
    const name = line.match(/^Medicine\s*:\s*(.+)$/i)?.[1]?.trim();
    if (!name) return [];
    const dosage = text
      .slice(index + 1)
      .find((candidate) => /^Dosage\s*:/i.test(candidate))
      ?.match(/^Dosage\s*:\s*(.*)$/i)?.[1]
      ?.trim();
    return [{ name, dosage: dosage || null }];
  });
  const missingFields: string[] = [];
  if (medicineDetails.length === 0)
    missingFields.push('Medicine names are not present in this sample.');
  if (medicineDetails.length === 0 || medicineDetails.some((medicine) => !medicine.dosage))
    missingFields.push('Dosage details are not present in this sample.');

  return {
    mode: 'DEMO_ONLY_TEXT_PARSE',
    text,
    medicineDetails,
    missingFields,
    notice: 'Demo-only PDF text parsing; this is not OCR or clinical analysis.',
  };
}
