chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') }).catch(() => {
    console.error('Không mở được tab Roblox Signup Lab.');
  });
});
