import { PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } from 'pdf-lib';

export async function clearFillable(buffer) {
  let doc;
  try { doc = await PDFDocument.load(buffer, { updateMetadata: false }); } catch { return { buffer, cleared: [] }; }
  const cleared = [];
  for (const f of doc.getForm().getFields()) {
    try {
      if (f instanceof PDFTextField && f.getText()) { cleared.push({ name: f.getName(), value: f.getText() }); f.setText(''); }
      else if (f instanceof PDFCheckBox && f.isChecked()) { cleared.push({ name: f.getName(), value: 'checked' }); f.uncheck(); }
      else if (f instanceof PDFRadioGroup && f.getSelected()) { cleared.push({ name: f.getName(), value: f.getSelected() }); f.clear(); }
      else if ((f instanceof PDFDropdown || f instanceof PDFOptionList) && f.getSelected().length) {
        cleared.push({ name: f.getName(), value: f.getSelected().join(', ') }); f.clear();
      }
    } catch { }
  }
  if (!cleared.length) return { buffer, cleared };
  return { buffer: Buffer.from(await doc.save()), cleared };
}
