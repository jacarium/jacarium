import ImportJsonModal from '../../common/ImportJsonModal';
import { describeImport, readImportText } from '../../../utils/sheets/csvImport.js';

/**
 * "Import CSV" for Sheets - the app's one import dialog (ImportJsonModal: paste or upload, Dry Run, Import) with
 * CSV as its text. The same dialog in both libraries and from both places:
 *   - a sheet's toolbar: the CSV becomes a NEW TAB of the open sheet;
 *   - the Documents and Files menus ("Import Sheet"): the CSV becomes a NEW SHEET there (`allowSheet`: a .jsheet
 *     file - a sheet exported in a ZIP, or one from a Files folder - is taken too, as it is).
 * Nothing is written until Import. A field is never read as a formula ("=1+1" arrives as that text) unless
 * "Keep formulas" is ticked - the importer's own decision, for a CSV they trust.
 *
 * onImport({ kind: 'csv', rows, cols, delimiter, formulas, fileName } | { kind: 'sheet', sheet, fileName })
 */
const EXAMPLE = 'Cluster,Nodes,Owner\nalpha,12,Team A\nbeta,8,Team B\n';

export default function SheetCsvImportModal({ isOpen, onClose, onImport, allowSheet = false, target = 'a new tab' }) {
  return (
    <ImportJsonModal
      isOpen={isOpen}
      onClose={onClose}
      noun="CSV"
      title={allowSheet ? 'Import Sheet' : 'Import CSV'}
      description={`Upload a CSV file${allowSheet ? ' (or a .jsheet file)' : ''} or paste CSV text: it becomes ${target}. Comma, semicolon and tab separated files are recognised. Dry Run shows what would be imported without writing anything.`}
      placeholder="Paste CSV text here..."
      exampleText={EXAMPLE}
      accept={`.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain${allowSheet ? ',.jsheet' : ''}`}
      importLabel={allowSheet ? 'Import Sheet' : 'Import CSV'}
      testId="sheet-csv-import"
      parse={(text) => readImportText(text, { allowSheet })}
      validateFn={(data) => (data.kind === 'sheet' || data.rows.length > 0 ? true : 'The CSV has no rows.')}
      mergeLabel="Keep formulas"
      mergeHint={(checked) => (checked ? 'Fields that start with "=" become formulas. Only for a file you trust.' : 'Fields that start with "=" are imported as text and never run as formulas.')}
      onDryRun={async (data, { mergeMode }) => ({ lines: describeImport(data, mergeMode), errors: [] })}
      onValidated={(data, { mergeMode, fileName }) => onImport({ ...data, formulas: mergeMode === true, fileName: fileName || null })}
    />
  );
}
