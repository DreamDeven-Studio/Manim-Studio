// Run Squirrel's staging only after the editor has been locked and checked.
// Remove the quit listener on failure, so a late native event cannot interrupt
// resumed work after an unsuccessful install attempt.
function installMacUpdate(nativeUpdater) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      nativeUpdater.removeListener('update-downloaded', downloaded);
      nativeUpdater.removeListener('error', failed);
    };
    const failed = error => { cleanup(); reject(error); };
    const downloaded = () => {
      cleanup();
      try { nativeUpdater.quitAndInstall(); resolve(); }
      catch (error) { reject(error); }
    };
    nativeUpdater.once('update-downloaded', downloaded);
    nativeUpdater.once('error', failed);
    try { nativeUpdater.checkForUpdates(); }
    catch (error) { failed(error); }
  });
}
module.exports = { installMacUpdate };
