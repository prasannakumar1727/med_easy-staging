import { buildSyntheticPrescriptionPdf } from '../database/demo-seed-data';
import { extractDemoPdfText } from '../modules/prescriptions/demo-pdf-extractor';

describe('demo synthetic PDF text extraction', () => {
  it('extracts only text present and reports missing medicine and dosage fields', () => {
    const extraction = extractDemoPdfText(buildSyntheticPrescriptionPdf(1));

    expect(extraction?.mode).toBe('DEMO_ONLY_TEXT_PARSE');
    expect(extraction?.text).toEqual([
      'DEMO SYNTHETIC DOCUMENT',
      'NOT A PRESCRIPTION - NOT FOR CLINICAL USE',
      'Fictional workflow sample 01',
      'Contains no real patient, medicine, dose, or treatment information.',
    ]);
    expect(extraction?.medicineDetails).toEqual([]);
    expect(extraction?.missingFields).toEqual([
      'Medicine names are not present in this sample.',
      'Dosage details are not present in this sample.',
    ]);
    expect(extraction?.notice).toMatch(/not OCR or clinical analysis/);
  });

  it('does not parse non-demo or unreadable PDFs', () => {
    expect(extractDemoPdfText(Buffer.from('%PDF-1.4\n(no synthetic marker)'))).toBeNull();
  });
});
