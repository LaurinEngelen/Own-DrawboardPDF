/** Undo/Redo über unveränderliche Snapshots; unveränderte Seiten/Striche werden strukturell geteilt. */
export class History {
  #undo = []; #redo = [];
  constructor(state, max = 200) { this.state = state; this.saved = state; this.max = max; }
  get dirty() { return this.state !== this.saved; }
  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }
  commit(next) {
    if (next === this.state) return;
    this.#undo.push(this.state); if (this.#undo.length > this.max) this.#undo.shift();
    this.#redo = []; this.state = next;
  }
  undo() { if (!this.canUndo) return false; this.#redo.push(this.state); this.state = this.#undo.pop(); return true; }
  redo() { if (!this.canRedo) return false; this.#undo.push(this.state); this.state = this.#redo.pop(); return true; }
  markSaved(state = this.state) { this.saved = state; }
}
