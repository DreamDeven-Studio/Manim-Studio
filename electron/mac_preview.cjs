const MAX_FRAME = 2 * 1024 * 1024;

class FrameReader {
  constructor(onFrame) { this.pending = Buffer.alloc(0); this.onFrame = onFrame; }
  push(chunk) {
    this.pending = Buffer.concat([this.pending, chunk]);
    while (this.pending.length >= 4) {
      const length = this.pending.readUInt32BE(0);
      if (length < 4 || length > MAX_FRAME) throw new Error('Invalid Mac preview frame size');
      if (this.pending.length < length + 4) return;
      const jpeg = this.pending.subarray(4, length + 4);
      this.pending = this.pending.subarray(length + 4);
      if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('Invalid Mac preview image');
      this.onFrame(jpeg);
    }
  }
}

function normalizeInput(value) {
  if (!value || !['move', 'down', 'up', 'scroll', 'keyDown', 'keyUp', 'reset'].includes(value.type)) return null;
  const input = { type: value.type };
  if (value.type === 'reset') return input;
  input.modifiers = Number(value.modifiers) & 15;
  if (value.type.startsWith('key')) {
    if (typeof value.key !== 'string' || !/^(Key[A-Z]|Digit[0-9]|Arrow(Left|Right|Up|Down)|Escape|Enter|Delete|Backspace|Tab|Home|End|Space)$/.test(value.key)) return null;
    return { ...input, key: value.key };
  }
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;
  input.x = Math.max(0, Math.min(1, value.x));
  input.y = Math.max(0, Math.min(1, value.y));
  input.button = [1, 2, 4].includes(value.button) ? value.button : 1;
  input.buttons = Number(value.buttons) & 7;
  input.delta = Math.max(-4, Math.min(4, Number(value.delta) || 0));
  return input;
}

class MacPreview {
  constructor({ run, send, updateControl, active }) {
    this.run = run;
    this.send = send;
    this.updateControl = updateControl;
    this.active = active;
    this.inputs = [];
    this.sequence = 0;
    this.inputTimer = null;
    this.frameSequence = 0;
    this.waiting = null;
    this.deliver = jpeg => {
      if (!this.active()) return;
      // Keep the newest pending image so a paused final pose is never lost.
      if (this.waiting && Date.now() - this.waiting.at < 1000) { this.pendingFrame = jpeg; return; }
      this.pendingFrame = null;
      const sequence = ++this.frameSequence;
      this.waiting = { sequence, at: Date.now() };
      this.send({ runId: run.id, project: run.projectName, scene: run.sceneName, sequence, jpeg });
    };
    this.reader = new FrameReader(this.deliver);
  }
  acknowledgeFrame(runId, sequence) {
    if (runId !== this.run.id || sequence !== this.waiting?.sequence) return;
    this.waiting = null;
    if (this.pendingFrame) this.deliver(this.pendingFrame);
  }
  enqueue(value) {
    const input = normalizeInput(value);
    if (!input || !this.active()) return;
    if (input.type === 'move' && this.inputs.at(-1)?.type === 'move') this.inputs.pop();
    if (this.inputs.length >= 128) {
      // Release held keys/buttons if a stalled consumer exhausts the input queue.
      this.inputs = [{ type: 'reset', sequence: ++this.sequence }];
    }
    this.inputs.push({ ...input, sequence: ++this.sequence });
    if (input.type === 'move') {
      // High-rate trackpads can generate hundreds of moves per frame. Write
      // the latest position once per short batch; clicks/releases stay immediate.
      if (!this.inputTimer) this.inputTimer = setTimeout(() => this.flushInputs(), 8);
    } else this.flushInputs();
  }
  acknowledgeInputs(sequence) {
    if (!Number.isSafeInteger(sequence) || sequence > this.sequence) return;
    this.inputs = this.inputs.filter(input => input.sequence > sequence);
  }
  flushInputs() {
    clearTimeout(this.inputTimer);
    this.inputTimer = null;
    if (!this.active()) return;
    this.updateControl({ macInputs: { session: this.run.id, events: this.inputs } });
  }
}
module.exports = { FrameReader, MacPreview, normalizeInput, MAX_FRAME };
