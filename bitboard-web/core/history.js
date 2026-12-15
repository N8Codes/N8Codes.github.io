// Linear undo and redo over immutable snapshots. A push after an undo discards the redo branch.
// Ported from BitBoard's core/keeper/History.kt.

export class History {
  constructor(present, past = [], future = []) {
    this.present = present;
    this.past = past;
    this.future = future;
    Object.freeze(this);
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  push(next) { return new History(next, [...this.past, this.present], []); }
  undo() { return this.canUndo ? new History(this.past.at(-1), this.past.slice(0, -1), [this.present, ...this.future]) : null; }
  redo() { return this.canRedo ? new History(this.future[0], [...this.past, this.present], this.future.slice(1)) : null; }
  /** Keeps only [limit] undo steps so a long session does not grow without bound. */
  trimmed(limit) { return this.past.length <= limit ? this : new History(this.present, limit > 0 ? this.past.slice(-limit) : [], this.future); }
}
