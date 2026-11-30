/** Save text as a CSV file. The byte-order mark makes Excel read Indian names and ₹ correctly. */
export const downloadCsv = (fileName: string, text: string): void => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/csv' }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
