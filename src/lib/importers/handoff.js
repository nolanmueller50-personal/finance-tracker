// Passing a chosen file between the Import page and the spreadsheet-tracker page,
// in memory only (a page reload forgets it; the user just picks the file again).

let forImport = null;

/** The workbook being imported on the tracker page, and whether its transactions are done. */
export const tracker = { file: null, transactionsDone: false };

export function setTrackerFile(file) {
  tracker.file = file;
  tracker.transactionsDone = false;
}
export const getTrackerFile = () => tracker.file;

/** Ask the Import page to read this file as soon as it opens. */
export function sendToImport(file, fromTracker = false) {
  forImport = { file, fromTracker };
}
export function takeImportFile() {
  const x = forImport;
  forImport = null;
  return x;
}
