const fs = require('fs');
const crypto = require('crypto');

// One host owns this channel. Keep accepted state in memory so an update
// arriving during a Windows sharing violation cannot overwrite pending values.
module.exports = function createControlChannel(onError, io = fs) {
  let state, file, temporary, timer, deadline;
  function discard() {
    clearTimeout(timer); timer = undefined;
    if (temporary) { try { io.unlinkSync(temporary); } catch {} }
    temporary = undefined;
  }
  function flush() {
    timer = undefined;
    try {
      io.writeFileSync(temporary, JSON.stringify(state), 'utf8');
      io.renameSync(temporary, file);
      temporary = undefined;
    } catch (error) {
      if (['EPERM', 'EACCES', 'EBUSY'].includes(error.code) && Date.now() < deadline) {
        timer = setTimeout(flush, 8);
        return;
      }
      discard(); onError(error);
    }
  }
  return {
    reset(nextFile, initial) {
      discard(); file = nextFile; state = { ...initial };
      // Reset happens before spawning the sole reader. No replacement of a
      // file held by the previous renderer is needed.
      io.writeFileSync(file, JSON.stringify(state), 'utf8');
    },
    update(nextFile, values) {
      if (nextFile !== file) throw new Error('播放控制通道尚未初始化');
      state = { ...state, ...values, updatedAt: Date.now() };
      if (!temporary) {
        temporary = `${file}.${crypto.randomUUID()}.tmp`;
        deadline = Date.now() + 1500;
      }
      if (!timer) flush();
      return true;
    },
    dispose: discard,
  };
};
