/** The sidebar's Views row, and that of one view. */
export const VIEWS = "views";
const ROW = "view:";
export const viewRow = (id: string) => ROW + id;
/** The view a row or a selected group names; null for another row. */
export const viewOfRow = (row: string): string | null => (row.startsWith(ROW) ? row.slice(ROW.length) : null);
export const isViewsRow = (row: string) => row === VIEWS || viewOfRow(row) !== null;
