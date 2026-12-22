const { randomUUID } = require('node:crypto');

// Own close requests in the main process so Cmd-W, Cmd-Q and traffic lights agree.
function createWindowSession({ app, ipcMain, dialog, getWindow, createWindow }) {
  const states = new WeakMap();
  let quitting = false;

  function isMainFrame(event, window) {
    return window && !window.isDestroyed() && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
  }

  function show(command) {
    let window = getWindow();
    if (!window || window.isDestroyed()) {
      createWindow();
      window = getWindow();
      if (command) window.webContents.once('did-finish-load', () => {
        if (!window.isDestroyed()) window.webContents.send('studio:menu-command', command);
      });
      return window;
    } else if (command) {
      window.webContents.send('studio:menu-command', command);
    }
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return window;
  }

  ipcMain.on('studio:document-state', (event, incoming) => {
    const window = getWindow();
    if (!isMainFrame(event, window) || !incoming || typeof incoming !== 'object') return;
    const state = states.get(window);
    if (!state) return;
    state.dirty = incoming.dirty === true;
    state.busy = incoming.busy === true;
    state.name = String(incoming.name || '').slice(0, 160);
    window.setDocumentEdited(state.dirty);
    window.setTitle(state.name ? `${state.name} — Manim Studio` : 'Manim Studio');
  });

  ipcMain.on('studio:close-saved', (event, id, result) => {
    const window = getWindow();
    if (!isMainFrame(event, window)) return;
    const state = states.get(window);
    if (state?.pending?.id === id) state.pending.finish(result?.ok === true);
  });

  function saveBeforeClose(window, state) {
    return new Promise(resolve => {
      const id = randomUUID();
      const timer = setTimeout(() => state.pending?.finish(false), 15000);
      state.pending = {
        id,
        finish(ok) {
          clearTimeout(timer);
          state.pending = null;
          resolve(ok);
        },
      };
      window.webContents.send('studio:close-save', id);
    });
  }

  async function confirmClose(window, state) {
    try {
      if (state.busy) {
        await dialog.showMessageBox(window, {
          type: 'info', buttons: ['继续工作'],
          message: '当前任务正在进行',
          detail: '请先完成或取消导出、生成任务，再关闭窗口。',
        });
        quitting = false;
        return;
      }
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', buttons: ['保存', '取消', '不保存'], defaultId: 0, cancelId: 1,
        message: `保存对“${state.name || '当前场景'}”的更改？`,
        detail: '保存后关闭窗口。选择“不保存”将放弃本次尚未保存的编辑。',
      });
      if (window.isDestroyed()) return;
      if (response === 1) { quitting = false; return; }
      if (response === 0 && !(await saveBeforeClose(window, state))) {
        quitting = false;
        await dialog.showMessageBox(window, {
          type: 'error', buttons: ['返回编辑器'], message: '场景尚未保存',
          detail: '窗口已保留，请检查运行日志并再次保存。',
        });
        return;
      }
      state.approved = true;
      if (quitting) app.quit();
      else window.close();
    } catch (error) {
      quitting = false;
      console.error('Could not complete window close', error);
    } finally {
      state.confirming = false;
    }
  }

  function attach(window) {
    const state = { dirty: false, busy: false, name: '', confirming: false, approved: false, pending: null };
    states.set(window, state);
    window.on('close', event => {
      if (state.approved || (!state.dirty && !state.busy)) return;
      event.preventDefault();
      if (state.confirming) return;
      state.confirming = true;
      void confirmClose(window, state);
    });
    window.on('closed', () => state.pending?.finish(false));
  }

  app.on('before-quit', () => { quitting = true; });
  app.on('activate', () => show());
  return { attach, show };
}
module.exports = { createWindowSession };
