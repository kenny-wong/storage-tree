// Where the Windows 8.1 build starts. Its Electron 22 can't take an ES module
// as the main file, so this loads the ordinary one. No self-update: the builds
// `npm run dist` offers are for Windows 10 and later.
process.env.STORAGE_TREE_NO_UPDATES = '1';

import('./main.js').catch((err) => {
  const { app, dialog } = require('electron');
  dialog.showErrorBox('Storage Tree', `The app couldn’t start:\n${err.stack ?? err.message}`);
  app.exit(1);
});
