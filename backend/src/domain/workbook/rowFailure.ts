/**
 * A row the app's own rules refused while it was being saved (a lot sent with more bags than it holds, a truck already on
 * the road…). Those rules live in the services the upload calls, so they are met only when the row is written: the message
 * says which sheet and row, and the preview runs the same writes and rolls them back to show it before anything is saved.
 */
import { ValidationError } from "../validation.js";

export class RowFailure extends ValidationError {
  constructor(readonly sheet: string, readonly row: number, readonly reason: string) {
    super(`${sheet}, row ${row}: ${reason}`);
  }
}

/** Runs one row's writes; a refusal comes back naming the row. Anything else is not the row's fault and is rethrown. */
export async function forRow<T>(sheet: string, row: number, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    if (e instanceof RowFailure) throw e;
    if (e instanceof ValidationError) throw new RowFailure(sheet, row, e.message);
    throw e;
  }
}
