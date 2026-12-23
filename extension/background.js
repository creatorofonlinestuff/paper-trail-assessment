chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'papertrail-clip-selection',
    title: 'Save selection to Papertrail',
    contexts: ['selection'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'papertrail-clip-selection' || !info.selectionText) return;
  await chrome.storage.local.set({
    pendingClip: {
      selectedText: info.selectionText,
      sourceUrl: info.pageUrl || tab?.url || '',
      title: tab?.title || 'Web selection',
      capturedAt: Date.now(),
    },
  });
  try {
    await chrome.action.openPopup();
  } catch {
    // Older Chrome builds cannot open the popup programmatically; the clip is stored.
  }
});
